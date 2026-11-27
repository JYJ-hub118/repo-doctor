import { readdir, readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import * as tar from 'tar';
import { config } from './config';
import { ScanError, scanTimeoutError } from './errors';

/** 各阶段共享的扫描截止时间（毫秒时间戳），超过即中止 */
export function assertWithinDeadline(deadline?: number): void {
  if (deadline !== undefined && Date.now() > deadline) {
    throw scanTimeoutError();
  }
}

/** 这些目录放的是依赖/产物，扫描它们既慢又没有意义 */
const IGNORE_DIRS = new Set([
  '.git',
  'node_modules',
  'dist',
  'build',
  'out',
  'target',
  'vendor',
  '.next',
  '.nuxt',
  'coverage',
  '.idea',
  '.vscode',
  '__pycache__',
  '.venv',
  'venv',
  '.cache',
  '.tmp',
  'tmp',
  'bower_components',
  'Pods',
  'DerivedData',
  '.gradle',
  '.terraform',
]);

const SKIP_CONTENT_EXT = new Set([
  '.png', '.jpg', '.jpeg', '.gif', '.ico', '.webp', '.bmp', '.tiff',
  '.pdf', '.zip', '.gz', '.tgz', '.bz2', '.xz', '.7z', '.rar',
  '.jar', '.war', '.class', '.exe', '.dll', '.so', '.dylib', '.bin',
  '.woff', '.woff2', '.ttf', '.eot', '.otf',
  '.mp3', '.mp4', '.mov', '.avi', '.webm', '.wav',
  '.lock', '.map',
]);

const SKIP_CONTENT_NAMES = new Set([
  'package-lock.json',
  'yarn.lock',
  'pnpm-lock.yaml',
  'pom.xml', // 体积通常不大，但 XML 噪音高；保留文件存在性即可
  'Cargo.lock',
  'poetry.lock',
  'Pipfile.lock',
  'composer.lock',
  'Gemfile.lock',
  'go.sum',
]);

export interface FileEntry {
  /** 相对仓库根目录，统一 POSIX 分隔符 */
  path: string;
  size: number;
  ext: string;
  contentSkipped: boolean;
}

export interface WalkResult {
  files: FileEntry[];
  skipped: number;
  truncated: boolean;
}

/**
 * 解压 GitHub tarball。
 * node-tar 默认会规范化路径，这里再显式过滤一次 `..` 与绝对路径，防止 zip-slip。
 * 同时按解压总量熔断，避免压缩炸弹。
 */
export async function extractTarball(
  archivePath: string,
  destDir: string,
  deadline?: number,
): Promise<void> {
  let extracted = 0;
  let overflow = false;
  let timedOut = false;

  try {
    await tar.x({
      file: archivePath,
      cwd: destDir,
      strip: 1,
      filter: (entryPath: string) => {
        const normalized = entryPath.replace(/\\/g, '/');
        if (normalized.includes('..')) return false;
        if (path.isAbsolute(normalized) || /^[A-Za-z]:\//.test(normalized)) return false;
        return true;
      },
      onentry: (entry: { size?: number; abort?: () => void }) => {
        if (timedOut || overflow) return;
        // 解压是 CPU 密集阶段，按条目检查截止时间，超时立即 abort
        if (deadline !== undefined && Date.now() > deadline) {
          timedOut = true;
          entry.abort?.();
          return;
        }
        extracted += entry.size ?? 0;
        if (extracted > config.limits.maxExtractedBytes) {
          overflow = true;
          entry.abort?.();
        }
      },
    });
  } catch (error) {
    if (timedOut) throw scanTimeoutError();
    if (overflow) throw tooLargeError();
    throw error;
  }

  if (timedOut) throw scanTimeoutError();
  if (overflow) throw tooLargeError();

  function tooLargeError(): ScanError {
    return new ScanError(
      'REPO_TOO_LARGE',
      `仓库解压后超过 ${(config.limits.maxExtractedBytes / 1024 / 1024).toFixed(0)}MB，已中止扫描`,
      413,
    );
  }
}

function shouldSkipContent(name: string, size: number): boolean {
  if (size > config.limits.maxFileBytes) return true;
  if (SKIP_CONTENT_NAMES.has(name)) return true;
  const ext = path.extname(name).toLowerCase();
  if (SKIP_CONTENT_EXT.has(ext)) return true;
  if (/\.min\.(js|css)$/i.test(name)) return true;
  return false;
}

export async function walkRepo(root: string, deadline?: number): Promise<WalkResult> {
  const files: FileEntry[] = [];
  let skipped = 0;
  let truncated = false;

  async function walk(dir: string): Promise<void> {
    if (truncated) return;
    assertWithinDeadline(deadline);
    let entries;
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (truncated) return;
      assertWithinDeadline(deadline);
      const abs = path.join(dir, entry.name);
      if (entry.isSymbolicLink()) {
        skipped += 1;
        continue;
      }
      if (entry.isDirectory()) {
        if (IGNORE_DIRS.has(entry.name)) {
          skipped += 1;
          continue;
        }
        await walk(abs);
        continue;
      }
      if (!entry.isFile()) continue;

      if (files.length >= config.limits.maxFiles) {
        truncated = true;
        return;
      }
      let size = 0;
      try {
        size = (await stat(abs)).size;
      } catch {
        skipped += 1;
        continue;
      }
      const rel = path.relative(root, abs).split(path.sep).join('/');
      files.push({
        path: rel,
        size,
        ext: path.extname(entry.name).toLowerCase(),
        contentSkipped: shouldSkipContent(entry.name, size),
      });
    }
  }

  await walk(root);
  return { files, skipped, truncated };
}

/** 文件索引 + 内容懒加载缓存，避免同一文件被多条规则重复读取 */
const MAX_CACHE_BYTES = 64 * 1024 * 1024;

export class RepoFiles {
  private readonly byPath: Map<string, FileEntry>;
  private readonly cache = new Map<string, string | null>();
  private cacheBytes = 0;

  constructor(
    private readonly root: string,
    public readonly files: FileEntry[],
    /** 规则执行阶段会反复读文件，每次读取前检查扫描截止时间 */
    private readonly deadline?: number,
  ) {
    this.byPath = new Map(files.map((f) => [f.path, f]));
  }

  has(relPath: string): boolean {
    return this.byPath.has(relPath);
  }

  get(relPath: string): FileEntry | undefined {
    return this.byPath.get(relPath);
  }

  /** 根目录下按文件名（不区分大小写）查找 */
  findRoot(name: string): string | undefined {
    const lower = name.toLowerCase();
    return this.files.find((f) => !f.path.includes('/') && f.path.toLowerCase() === lower)?.path;
  }

  listByExt(ext: string): FileEntry[] {
    return this.files.filter((f) => f.ext === ext);
  }

  async read(relPath: string): Promise<string | null> {
    assertWithinDeadline(this.deadline);
    if (this.cache.has(relPath)) return this.cache.get(relPath) ?? null;
    const file = this.byPath.get(relPath);
    if (!file || file.contentSkipped) {
      this.cache.set(relPath, null);
      return null;
    }
    try {
      const buf = await readFile(path.join(this.root, relPath));
      // 含 NUL 字节视为二进制，跳过内容规则
      if (buf.subarray(0, 8192).includes(0)) {
        this.cache.set(relPath, null);
        return null;
      }
      const text = buf.toString('utf8');
      // 控制内容缓存上限：超大仓库不能让进程内存无限增长
      if (this.cacheBytes + buf.length <= MAX_CACHE_BYTES) {
        this.cache.set(relPath, text);
        this.cacheBytes += buf.length;
      }
      // 超出缓存上限时不记录，下次读取会重新读盘，但不会把文件误判为不可读
      return text;
    } catch {
      this.cache.set(relPath, null);
      return null;
    }
  }
}
