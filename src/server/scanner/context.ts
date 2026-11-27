import type { Finding, Severity, WindowsScript } from '../../shared/types';
import type { RepoFiles } from '../archive';

export interface ReadmeFacts {
  path: string;
  /** 去掉空白后的字符数 */
  length: number;
  sections: { install: boolean; run: boolean; env: boolean };
  hasCommands: boolean;
}

export interface PathHit {
  file: string;
  line: number;
  value: string;
  kind: 'windows' | 'user' | 'home' | 'wsl' | 'posix';
  severity: Severity;
}

export interface Facts {
  readme: ReadmeFacts | null;
  manifests: string[];
  lockfiles: string[];
  startCommands: { label: string; file: string }[];
  buildCommands: { label: string; file: string }[];
  windowsScripts: WindowsScript[];
  pathHits: PathHit[];
  secretHits: number;
  envFiles: string[];
  envIgnored: boolean;
  gitignore: string | null;
  hasLicense: boolean;
  ciFiles: string[];
  dockerFiles: string[];
  hasEnvExample: boolean;
}

function emptyFacts(): Facts {
  return {
    readme: null,
    manifests: [],
    lockfiles: [],
    startCommands: [],
    buildCommands: [],
    windowsScripts: [],
    pathHits: [],
    secretHits: 0,
    envFiles: [],
    envIgnored: false,
    gitignore: null,
    hasLicense: false,
    ciFiles: [],
    dockerFiles: [],
    hasEnvExample: false,
  };
}

/**
 * 一次扫描的上下文：规则共享文件索引与事实集合，避免重复读盘；
 * findings 统一编号，便于前端稳定 key 与定位。
 */
export class ScanContext {
  readonly findings: Finding[] = [];
  readonly facts: Facts = emptyFacts();
  private seq = 0;
  private countedPaths = new Set<string>();
  private bytes = 0;

  constructor(public readonly files: RepoFiles) {}

  get bytesScanned(): number {
    return this.bytes;
  }

  async read(relPath: string): Promise<string | null> {
    const text = await this.files.read(relPath);
    if (text !== null && !this.countedPaths.has(relPath)) {
      this.countedPaths.add(relPath);
      this.bytes += Buffer.byteLength(text);
    }
    return text;
  }

  add(input: Omit<Finding, 'id'>): Finding {
    const finding: Finding = { ...input, id: `f-${(++this.seq).toString().padStart(3, '0')}` };
    this.findings.push(finding);
    return finding;
  }
}
