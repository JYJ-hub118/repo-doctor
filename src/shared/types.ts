/**
 * 前后端共享的领域类型。
 * 原则：报告中的每个结论都能追溯到「规则 + 文件 + 行号」，避免黑盒评分。
 */

export type Severity = 'critical' | 'high' | 'medium' | 'low' | 'info';

export type Category = 'docs' | 'deps' | 'scripts' | 'windows' | 'paths' | 'secrets' | 'hygiene';

export type DimensionKey = 'readiness' | 'portability' | 'security' | 'hygiene';

export interface Finding {
  id: string;
  ruleId: string;
  category: Category;
  severity: Severity;
  title: string;
  message: string;
  /** 仓库内相对路径（POSIX 风格） */
  file?: string;
  line?: number;
  /** 已脱敏的证据片段，后端不会返回密钥原文 */
  evidence?: string;
  suggestion: string;
  /** 该问题造成的扣分（正数）；合并同类项时为累计值 */
  penalty: number;
  /** 合并的同类问题数量 */
  count?: number;
}

export interface DimensionItem {
  label: string;
  earned: number;
  max: number;
  note?: string;
}

export interface DimensionDetail {
  key: DimensionKey;
  name: string;
  /** 0-100 的归一化分，用于雷达图 */
  score: number;
  /** 该维度的满分（总分权重） */
  weight: number;
  earned: number;
  items: DimensionItem[];
}

export interface RepoMeta {
  owner: string;
  name: string;
  fullName: string;
  url: string;
  description: string | null;
  defaultBranch: string;
  commitSha: string;
  commitDate: string | null;
  stars: number;
  language: string | null;
  license: string | null;
  sizeKb: number;
  archived: boolean;
}

export interface WindowsScript {
  path: string;
  type: 'bat' | 'cmd' | 'ps1' | 'vbs';
}

export interface ScanStats {
  filesScanned: number;
  filesSkipped: number;
  bytesScanned: number;
  truncated: boolean;
  durationMs: number;
  windowsScripts: WindowsScript[];
  /** 检测到的依赖清单（根目录） */
  manifests: string[];
  lockfiles: string[];
  /** 检测到的启动命令，形如 `dev（package.json）` */
  startCommands: string[];
}

export type AdviceSource = 'ai' | 'template';

export interface Advice {
  summary: string;
  verdict: string;
  actions: string[];
  source: AdviceSource;
}

export interface Report {
  id: string;
  createdAt: string;
  repo: RepoMeta;
  /** 0-100 总分 */
  score: number;
  grade: 'excellent' | 'good' | 'fair' | 'poor';
  gradeLabel: string;
  dimensions: DimensionDetail[];
  findings: Finding[];
  stats: ScanStats;
  advice: Advice;
  ai: {
    enabled: boolean;
    model?: string;
    error?: string;
  };
  version: string;
}

export type ScanPhase =
  | 'queued'
  | 'resolving'
  | 'fetching'
  | 'extracting'
  | 'scanning'
  | 'scoring'
  | 'advising'
  | 'done'
  | 'error';

export interface ScanJobView {
  id: string;
  status: 'queued' | 'running' | 'done' | 'error';
  phase: ScanPhase;
  /** 0-100 */
  progress: number;
  message: string;
  repo?: string;
  reportId?: string;
  error?: string;
  errorCode?: string;
}

export interface ApiError {
  code: string;
  message: string;
}
