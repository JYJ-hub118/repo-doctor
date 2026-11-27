import { createWriteStream } from 'node:fs';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { config } from './config';
import { ScanError, scanTimeoutError } from './errors';
import type { RepoMeta } from '../shared/types';

const API = 'https://api.github.com';

export interface ParsedRepo {
  owner: string;
  repo: string;
  /** 用户链接里指定的分支/tag；未指定则用默认分支 */
  ref?: string;
}

const OWNER_RE = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/;
const REPO_RE = /^[A-Za-z0-9._-]{1,100}$/;

/**
 * 支持：
 *   https://github.com/owner/repo
 *   https://github.com/owner/repo.git
 *   https://github.com/owner/repo/tree/dev
 *   owner/repo
 * 只接受 github.com，避免被当成任意 URL 代理（SSRF 面）。
 */
export function parseRepoUrl(input: string): ParsedRepo {
  const raw = (input || '').trim();
  if (!raw) throw new ScanError('EMPTY_URL', '请输入 GitHub 仓库地址');
  if (raw.length > 300) throw new ScanError('INVALID_URL', '地址过长，请检查后重试');

  let owner = '';
  let repo = '';
  let ref: string | undefined;

  const shorthand = raw.match(/^([\w.-]+)\/([\w.-]+?)(?:\.git)?$/);
  if (shorthand && !raw.includes('://')) {
    owner = shorthand[1];
    repo = shorthand[2];
  } else {
    let url: URL;
    try {
      url = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`);
    } catch {
      throw new ScanError('INVALID_URL', '无法解析该地址，请粘贴完整的 GitHub 仓库链接');
    }
    if (!/^(www\.)?github\.com$/i.test(url.hostname)) {
      throw new ScanError('UNSUPPORTED_HOST', '目前仅支持 GitHub 公开仓库');
    }
    let parts: string[];
    try {
      parts = url.pathname.split('/').filter(Boolean).map((p) => decodeURIComponent(p));
    } catch {
      throw new ScanError('INVALID_URL', '链接编码异常，请重新复制仓库地址');
    }
    if (parts.length < 2) throw new ScanError('INVALID_URL', '链接中缺少 owner/repo');
    owner = parts[0];
    repo = parts[1].replace(/\.git$/i, '');
    const kind = parts[2];
    if ((kind === 'tree' || kind === 'blob') && parts.length > 3) {
      ref = parts.slice(3).join('/');
    }
  }

  if (!OWNER_RE.test(owner) || !REPO_RE.test(repo)) {
    throw new ScanError('INVALID_URL', '仓库地址格式不正确，应为 github.com/owner/repo');
  }
  return { owner, repo, ref };
}

function ghHeaders(): Record<string, string> {
  const headers: Record<string, string> = {
    'User-Agent': 'repo-doctor/1.0',
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
  };
  if (config.githubToken) headers.Authorization = `Bearer ${config.githubToken}`;
  return headers;
}

async function ghFetch(url: string, timeoutMs = 20_000): Promise<Response> {
  let res: Response;
  try {
    res = await fetch(url, {
      headers: ghHeaders(),
      redirect: 'follow',
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (error) {
    if (error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError')) {
      throw new ScanError('GITHUB_TIMEOUT', '访问 GitHub 超时，请稍后重试', 504);
    }
    throw new ScanError('GITHUB_UNREACHABLE', '无法连接 GitHub，请检查网络后重试', 502);
  }
  if (!res.ok) await throwGhError(res);
  return res;
}

async function throwGhError(res: Response): Promise<never> {
  if (res.status === 404) {
    throw new ScanError('REPO_NOT_FOUND', '仓库不存在，或为私有/已删除仓库（本工具仅支持公开仓库）', 404);
  }
  if (res.status === 401) {
    throw new ScanError('GITHUB_AUTH', 'GitHub Token 无效，请检查 GITHUB_TOKEN 配置', 502);
  }
  if (res.status === 403 || res.status === 429) {
    const remaining = res.headers.get('x-ratelimit-remaining');
    const resetAt = Number(res.headers.get('x-ratelimit-reset') || 0) * 1000;
    if (remaining === '0' || res.status === 429) {
      const minutes = resetAt > Date.now() ? Math.max(1, Math.ceil((resetAt - Date.now()) / 60_000)) : 60;
      throw new ScanError(
        'RATE_LIMITED',
        `GitHub API 触发限流，请约 ${minutes} 分钟后重试（配置 GITHUB_TOKEN 可提升到 5000 次/小时）`,
        429,
      );
    }
    throw new ScanError('GITHUB_FORBIDDEN', 'GitHub 拒绝了本次请求，请稍后重试', 502);
  }
  if (res.status >= 500) {
    throw new ScanError('GITHUB_UNAVAILABLE', 'GitHub 服务暂时不可用，请稍后重试', 502);
  }
  throw new ScanError('GITHUB_ERROR', `GitHub 接口返回异常（HTTP ${res.status}）`, 502);
}

interface GhRepo {
  name: string;
  full_name: string;
  html_url: string;
  description: string | null;
  default_branch: string;
  stargazers_count: number;
  language: string | null;
  license: { spdx_id?: string | null; name?: string | null } | null;
  size: number;
  private: boolean;
  archived: boolean;
  owner: { login: string };
}

interface GhCommit {
  sha: string;
  commit?: { author?: { date?: string }; committer?: { date?: string } };
}

export async function fetchRepoMeta(parsed: ParsedRepo): Promise<RepoMeta> {
  const repoRes = await ghFetch(`${API}/repos/${parsed.owner}/${parsed.repo}`);
  const info = (await repoRes.json()) as GhRepo;
  if (info.private) {
    throw new ScanError('PRIVATE_REPO', '该仓库为私有仓库，本工具仅支持公开仓库');
  }

  const ref = parsed.ref || info.default_branch;
  let commit: GhCommit;
  try {
    const commitRes = await ghFetch(
      `${API}/repos/${parsed.owner}/${parsed.repo}/commits/${encodeURIComponent(ref)}?per_page=1`,
    );
    commit = (await commitRes.json()) as GhCommit;
  } catch (error) {
    // 分支名含特殊字符时 encoded path 可能不被接受，退回 query 形式
    if (error instanceof ScanError && error.code === 'REPO_NOT_FOUND') {
      const commitRes = await ghFetch(
        `${API}/repos/${parsed.owner}/${parsed.repo}/commits?sha=${encodeURIComponent(ref)}&per_page=1`,
      );
      const list = (await commitRes.json()) as GhCommit[];
      if (!Array.isArray(list) || list.length === 0) {
        throw new ScanError('REF_NOT_FOUND', `分支 ${ref} 不存在或没有提交记录`);
      }
      commit = list[0];
    } else {
      throw error;
    }
  }

  return {
    owner: parsed.owner,
    name: info.name || parsed.repo,
    fullName: info.full_name || `${parsed.owner}/${parsed.repo}`,
    url: info.html_url || `https://github.com/${parsed.owner}/${parsed.repo}`,
    description: info.description,
    defaultBranch: info.default_branch,
    commitSha: commit.sha,
    commitDate: commit.commit?.committer?.date || commit.commit?.author?.date || null,
    stars: info.stargazers_count ?? 0,
    language: info.language,
    license: info.license?.spdx_id || info.license?.name || null,
    sizeKb: info.size ?? 0,
    archived: Boolean(info.archived),
  };
}

/**
 * 下载 tarball 到临时文件。
 * 用流式写入 + 字节上限，避免超大仓库把进程内存打满。
 */
export async function downloadTarball(
  meta: RepoMeta,
  destFile: string,
  deadline?: number,
): Promise<number> {
  const url = `${API}/repos/${meta.owner}/${meta.name}/tarball/${meta.commitSha}`;
  // 取「单次请求超时」与「剩余扫描时间」的较小值，保证不越过总截止时间
  const remaining = deadline === undefined ? config.limits.fetchTimeoutMs : deadline - Date.now();
  const timeoutMs = Math.max(1, Math.min(config.limits.fetchTimeoutMs, remaining));
  let res: Response;
  try {
    res = await fetch(url, {
      headers: ghHeaders(),
      redirect: 'follow',
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (error) {
    if (deadline !== undefined && Date.now() >= deadline) throw scanTimeoutError();
    if (error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError')) {
      throw new ScanError('DOWNLOAD_TIMEOUT', '下载仓库超时，仓库可能过大，请稍后重试', 504);
    }
    throw new ScanError('DOWNLOAD_FAILED', '下载仓库失败，请稍后重试', 502);
  }
  if (!res.ok) await throwGhError(res);

  const contentLength = Number(res.headers.get('content-length') || 0);
  if (contentLength > config.limits.maxTarballBytes) {
    throw new ScanError(
      'REPO_TOO_LARGE',
      `仓库快照约 ${(contentLength / 1024 / 1024).toFixed(1)}MB，超过 ${(config.limits.maxTarballBytes / 1024 / 1024).toFixed(0)}MB 上限`,
      413,
    );
  }
  if (!res.body) throw new ScanError('DOWNLOAD_FAILED', '仓库下载响应为空，请稍后重试', 502);

  let bytes = 0;
  let overflow = false;
  const limiter = new Transform({
    transform(chunk: Buffer, _encoding, callback) {
      bytes += chunk.length;
      if (bytes > config.limits.maxTarballBytes) {
        overflow = true;
        callback(new ScanError('REPO_TOO_LARGE', '仓库快照超过大小上限，已中止下载', 413));
        return;
      }
      callback(null, chunk);
    },
  });

  try {
    await pipeline(Readable.fromWeb(res.body as Parameters<typeof Readable.fromWeb>[0]), limiter, createWriteStream(destFile));
  } catch (error) {
    if (overflow) {
      throw new ScanError(
        'REPO_TOO_LARGE',
        `仓库快照超过 ${(config.limits.maxTarballBytes / 1024 / 1024).toFixed(0)}MB 上限，已中止扫描`,
        413,
      );
    }
    if (deadline !== undefined && Date.now() >= deadline) throw scanTimeoutError();
    if (error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError')) {
      throw new ScanError('DOWNLOAD_TIMEOUT', '下载仓库超时，仓库可能过大，请稍后重试', 504);
    }
    throw error;
  }
  return bytes;
}
