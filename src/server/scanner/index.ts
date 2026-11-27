import type { DimensionDetail, Finding, Report, ScanStats, Severity } from '../../shared/types';
import { assertWithinDeadline, type RepoFiles, type WalkResult } from '../archive';
import { ScanContext } from './context';
import { analyzeDeps } from './rules/deps';
import { analyzeHygiene } from './rules/hygiene';
import { scanPaths } from './rules/paths';
import { analyzeReadme } from './rules/readme';
import { analyzeScripts } from './rules/scripts';
import { scanSecrets } from './rules/secrets';
import { scanWindowsScripts } from './rules/windows';
import { computeDimensions, gradeOf } from './scoring';

const SEVERITY_RANK: Record<Severity, number> = {
  critical: 0,
  high: 1,
  medium: 2,
  low: 3,
  info: 4,
};

export interface AnalysisResult {
  findings: Finding[];
  dimensions: DimensionDetail[];
  score: number;
  grade: Report['grade'];
  gradeLabel: string;
  stats: ScanStats;
}

export async function analyzeRepository(
  files: RepoFiles,
  walk: WalkResult,
  durationMs: number,
  deadline?: number,
): Promise<AnalysisResult> {
  const ctx = new ScanContext(files);

  // 顺序执行：规则之间存在事实依赖（如 secrets 依赖 .gitignore），
  // 同时保证报告内容与顺序稳定，便于快照测试。
  await analyzeReadme(ctx);
  assertWithinDeadline(deadline);
  await analyzeDeps(ctx);
  assertWithinDeadline(deadline);
  await analyzeScripts(ctx);
  assertWithinDeadline(deadline);
  await scanWindowsScripts(ctx);
  assertWithinDeadline(deadline);
  await scanPaths(ctx);
  assertWithinDeadline(deadline);
  await scanSecrets(ctx);
  assertWithinDeadline(deadline);
  await analyzeHygiene(ctx);
  assertWithinDeadline(deadline);

  const dimensions = computeDimensions(ctx.findings);
  const score = dimensions.reduce((sum, dim) => sum + dim.earned, 0);
  const { grade, gradeLabel } = gradeOf(score);

  const findings = [...ctx.findings].sort(
    (a, b) =>
      SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity] ||
      b.penalty - a.penalty ||
      (a.file ?? '').localeCompare(b.file ?? ''),
  );

  const stats: ScanStats = {
    filesScanned: files.files.length,
    filesSkipped: walk.skipped,
    bytesScanned: ctx.bytesScanned,
    truncated: walk.truncated,
    durationMs,
    windowsScripts: ctx.facts.windowsScripts,
    manifests: ctx.facts.manifests,
    lockfiles: ctx.facts.lockfiles,
    startCommands: ctx.facts.startCommands.map((c) => `${c.label}（${c.file}）`),
  };

  return { findings, dimensions, score, grade, gradeLabel, stats };
}
