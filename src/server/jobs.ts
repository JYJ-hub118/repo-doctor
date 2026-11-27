import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { Report, ScanJobView, ScanPhase } from '../shared/types';
import { RepoFiles, assertWithinDeadline, extractTarball, walkRepo } from './archive';
import { generateAdvice } from './ai';
import { config } from './config';
import { ScanError, toUserError } from './errors';
import { downloadTarball, fetchRepoMeta, parseRepoUrl } from './github';
import { analyzeRepository } from './scanner';
import { store } from './store';

interface Job extends ScanJobView {
  url: string;
  createdAt: number;
}

const jobs = new Map<string, Job>();
const MAX_JOBS = 200;

/** 单实例最多并发 2 个扫描，避免两个大仓库把 CPU/网络打满 */
const MAX_CONCURRENT = 2;
let active = 0;
const pending: Array<() => Promise<void>> = [];

function pump(): void {
  while (active < MAX_CONCURRENT && pending.length > 0) {
    const run = pending.shift()!;
    active += 1;
    run().finally(() => {
      active -= 1;
      pump();
    });
  }
}

function enqueue(task: () => Promise<void>): void {
  pending.push(task);
  pump();
}

function toView(job: Job): ScanJobView {
  const { url: _url, createdAt: _createdAt, ...view } = job;
  return { ...view };
}

export function getJob(id: string): ScanJobView | null {
  const job = jobs.get(id);
  return job ? toView(job) : null;
}

export function createScan(url: string): ScanJobView {
  const id = randomUUID().replace(/-/g, '').slice(0, 12);
  const job: Job = {
    id,
    url,
    createdAt: Date.now(),
    status: 'queued',
    phase: 'queued',
    progress: 0,
    message: '排队中',
  };
  jobs.set(id, job);
  pruneJobs();
  enqueue(() => runScan(job));
  return toView(job);
}

function pruneJobs(): void {
  if (jobs.size <= MAX_JOBS) return;
  const finished = [...jobs.values()]
    .filter((job) => job.status === 'done' || job.status === 'error')
    .sort((a, b) => a.createdAt - b.createdAt);
  while (jobs.size > MAX_JOBS && finished.length > 0) {
    const oldest = finished.shift()!;
    jobs.delete(oldest.id);
  }
}

async function runScan(job: Job): Promise<void> {
  const started = Date.now();
  // 单次体检的总时长上限：下载 / 解压 / 遍历 / 规则读取各阶段协作式检查
  const deadline = started + config.limits.scanTimeoutMs;
  let tmpDir: string | null = null;

  const update = (phase: ScanPhase, progress: number, message: string): void => {
    job.status = 'running';
    job.phase = phase;
    job.progress = progress;
    job.message = message;
  };

  try {
    update('resolving', 4, '解析仓库地址');
    const parsed = parseRepoUrl(job.url);
    job.repo = `${parsed.owner}/${parsed.repo}`;

    update('resolving', 9, '读取仓库元数据');
    const meta = await fetchRepoMeta(parsed);
    job.repo = meta.fullName;
    assertWithinDeadline(deadline);

    update('fetching', 20, '下载仓库快照');
    tmpDir = await mkdtemp(path.join(os.tmpdir(), 'repo-doctor-'));
    const archivePath = path.join(tmpDir, 'repo.tar.gz');
    const bytes = await downloadTarball(meta, archivePath, deadline);

    update('extracting', 38, `解压仓库（${(bytes / 1024 / 1024).toFixed(1)}MB）`);
    const extractDir = path.join(tmpDir, 'repo');
    await mkdir(extractDir, { recursive: true });
    await extractTarball(archivePath, extractDir, deadline);

    update('scanning', 54, '遍历文件');
    const walk = await walkRepo(extractDir, deadline);
    const files = new RepoFiles(extractDir, walk.files, deadline);

    update('scanning', 72, `执行规则检测（${walk.files.length} 个文件）`);
    const analysis = await analyzeRepository(files, walk, Date.now() - started, deadline);

    update('scoring', 88, '计算接入就绪度');
    assertWithinDeadline(deadline);
    const report: Report = {
      id: job.id,
      createdAt: new Date().toISOString(),
      repo: meta,
      score: analysis.score,
      grade: analysis.grade,
      gradeLabel: analysis.gradeLabel,
      dimensions: analysis.dimensions,
      findings: analysis.findings,
      stats: analysis.stats,
      advice: { summary: '', verdict: '', actions: [], source: 'template' },
      ai: { enabled: false },
      version: config.version,
    };

    update('advising', 94, '生成接入建议');
    const { advice, ai } = await generateAdvice(report);
    assertWithinDeadline(deadline);
    report.advice = advice;
    report.ai = ai;
    await store.save(report);

    job.reportId = report.id;
    job.status = 'done';
    job.phase = 'done';
    job.progress = 100;
    job.message = '体检完成';

    const critical = analysis.findings.filter((f) => f.severity === 'critical').length;
    console.info(
      `[scan] done repo=${meta.fullName} commit=${meta.commitSha.slice(0, 7)} score=${analysis.score} ` +
        `critical=${critical} files=${walk.files.length} ms=${Date.now() - started}`,
    );
  } catch (error) {
    const userError = toUserError(error);
    if (error instanceof ScanError) {
      console.warn(`[scan] failed code=${error.code} repo=${job.repo ?? job.url}: ${error.message}`);
    } else {
      console.error('[scan] unexpected failure', error);
    }
    job.status = 'error';
    job.phase = 'error';
    job.progress = 100;
    job.message = '扫描失败';
    job.error = userError.message;
    job.errorCode = userError.code;
  } finally {
    if (tmpDir) {
      await rm(tmpDir, { recursive: true, force: true }).catch(() => {
        console.warn(`[scan] 临时目录清理失败: ${tmpDir}`);
      });
    }
  }
}
