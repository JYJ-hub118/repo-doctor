import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { Report } from '../shared/types';
import { config } from './config';

const MAX_REPORTS = 50;

export interface ReportSummary {
  id: string;
  createdAt: string;
  repo: Pick<Report['repo'], 'fullName' | 'url' | 'description' | 'language'>;
  score: number;
  grade: Report['grade'];
  gradeLabel: string;
}

/**
 * 报告存储：内存 Map + 单个 JSON 文件。
 * 48 小时项目不引入数据库；写入串行化并采用 tmp + rename，避免并发写坏文件。
 */
class ReportStore {
  private readonly reports = new Map<string, Report>();
  private loaded = false;
  private writeChain: Promise<void> = Promise.resolve();

  private get filePath(): string {
    return path.join(config.dataDir, 'reports.json');
  }

  async load(): Promise<void> {
    if (this.loaded) return;
    this.loaded = true;
    try {
      const raw = await readFile(this.filePath, 'utf8');
      const list = JSON.parse(raw) as Report[];
      if (Array.isArray(list)) {
        for (const report of list) {
          if (report?.id) this.reports.set(report.id, report);
        }
      }
    } catch {
      // 首次启动没有文件，忽略
    }
  }

  async save(report: Report): Promise<void> {
    await this.load();
    this.reports.set(report.id, report);
    this.prune();
    await this.persist();
  }

  async get(id: string): Promise<Report | null> {
    await this.load();
    return this.reports.get(id) ?? null;
  }

  async recent(limit = 8): Promise<ReportSummary[]> {
    await this.load();
    // 同一仓库只展示最新一次，避免反复调试把首页历史刷成同一条
    const seen = new Set<string>();
    return [...this.reports.values()]
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .filter((report) => {
        if (seen.has(report.repo.fullName)) return false;
        seen.add(report.repo.fullName);
        return true;
      })
      .slice(0, limit)
      .map((report) => ({
        id: report.id,
        createdAt: report.createdAt,
        repo: {
          fullName: report.repo.fullName,
          url: report.repo.url,
          description: report.repo.description,
          language: report.repo.language,
        },
        score: report.score,
        grade: report.grade,
        gradeLabel: report.gradeLabel,
      }));
  }

  private prune(): void {
    if (this.reports.size <= MAX_REPORTS) return;
    const sorted = [...this.reports.values()].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    for (const report of sorted.slice(MAX_REPORTS)) {
      this.reports.delete(report.id);
    }
  }

  private persist(): Promise<void> {
    this.writeChain = this.writeChain.then(async () => {
      const list = [...this.reports.values()].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      await mkdir(config.dataDir, { recursive: true });
      const tmp = `${this.filePath}.tmp`;
      await writeFile(tmp, JSON.stringify(list), 'utf8');
      await rename(tmp, this.filePath);
    });
    return this.writeChain.catch((error) => {
      console.error('[store] 报告持久化失败', error);
    });
  }
}

export const store = new ReportStore();
