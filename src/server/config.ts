import 'dotenv/config';
import path from 'node:path';

function intEnv(name: string, fallback: number): number {
  const n = Number(process.env[name]);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : fallback;
}

/**
 * 运行配置。
 * 所有上限都刻意写成常量：公开仓库可能非常大，扫描器必须有硬边界，
 * 否则一次体检会拖垮单实例服务。
 */
export const config = {
  port: intEnv('PORT', 8787),
  host: process.env.HOST || '0.0.0.0',
  githubToken: (process.env.GITHUB_TOKEN || '').trim(),
  ai: {
    apiKey: (process.env.AI_API_KEY || '').trim(),
    baseUrl: (process.env.AI_BASE_URL || 'https://api.deepseek.com/v1').replace(/\/+$/, ''),
    model: (process.env.AI_MODEL || 'deepseek-chat').trim(),
    timeoutMs: 25_000,
  },
  limits: {
    maxTarballBytes: 80 * 1024 * 1024,
    maxExtractedBytes: 300 * 1024 * 1024,
    maxFiles: 4000,
    maxFileBytes: 1024 * 1024,
    fetchTimeoutMs: 60_000,
    scanTimeoutMs: 120_000,
  },
  dataDir: process.env.DATA_DIR || path.resolve('data'),
  version: '1.0.0',
  isProd: process.env.NODE_ENV === 'production',
};
