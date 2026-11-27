import { existsSync } from 'node:fs';
import path from 'node:path';
import fastifyStatic from '@fastify/static';
import Fastify from 'fastify';
import { config } from './config';
import { parseRepoUrl } from './github';
import { createScan, getJob } from './jobs';
import { store } from './store';
import { toUserError } from './errors';

const app = Fastify({
  logger: { level: process.env.LOG_LEVEL || 'info' },
  trustProxy: true,
  bodyLimit: 16 * 1024,
});

/** 简单的单实例限流：每 IP 每小时最多 10 次体检，防止被当成免费 GitHub 代理 */
const RATE_WINDOW_MS = 60 * 60 * 1000;
const RATE_MAX = 10;
const rateBuckets = new Map<string, number[]>();

function allowRequest(ip: string): boolean {
  const now = Date.now();
  const recent = (rateBuckets.get(ip) ?? []).filter((ts) => now - ts < RATE_WINDOW_MS);
  if (recent.length >= RATE_MAX) {
    rateBuckets.set(ip, recent);
    return false;
  }
  recent.push(now);
  rateBuckets.set(ip, recent);
  if (rateBuckets.size > 10_000) {
    for (const [key, timestamps] of rateBuckets) {
      if (timestamps.every((ts) => now - ts >= RATE_WINDOW_MS)) rateBuckets.delete(key);
    }
  }
  return true;
}

app.get('/api/health', async () => ({
  ok: true,
  version: config.version,
  aiConfigured: Boolean(config.ai.apiKey),
  githubTokenConfigured: Boolean(config.githubToken),
}));

app.post('/api/scan', async (request, reply) => {
  const body = request.body as { url?: unknown } | undefined;
  const url = typeof body?.url === 'string' ? body.url.trim() : '';
  if (!url) {
    return reply.code(400).send({ code: 'EMPTY_URL', message: '请输入 GitHub 仓库地址' });
  }

  // 先同步校验地址，明显不合法的请求不占用扫描队列
  try {
    parseRepoUrl(url);
  } catch (error) {
    const userError = toUserError(error);
    return reply.code(userError.statusCode).send({ code: userError.code, message: userError.message });
  }

  if (!allowRequest(request.ip)) {
    return reply.code(429).send({
      code: 'CLIENT_RATE_LIMIT',
      message: '请求过于频繁，每个 IP 每小时最多体检 10 次，请稍后再试',
    });
  }

  const job = createScan(url);
  return reply.code(202).send(job);
});

app.get('/api/scan/:id', async (request, reply) => {
  const { id } = request.params as { id: string };
  const job = getJob(id);
  if (!job) {
    return reply.code(404).send({ code: 'JOB_NOT_FOUND', message: '扫描任务不存在或已过期，请重新发起' });
  }
  return job;
});

app.get('/api/report/:id', async (request, reply) => {
  const { id } = request.params as { id: string };
  const report = await store.get(id);
  if (!report) {
    return reply.code(404).send({ code: 'REPORT_NOT_FOUND', message: '报告不存在或已被清理' });
  }
  return report;
});

app.get('/api/reports/recent', async (request) => {
  const query = request.query as { limit?: string };
  const limit = Math.min(20, Math.max(1, Number(query.limit) || 8));
  return { items: await store.recent(limit) };
});

app.setErrorHandler((error, request, reply) => {
  const statusCode = (error as { statusCode?: number }).statusCode ?? 500;
  if (statusCode < 500) {
    return reply.code(statusCode).send({ code: 'BAD_REQUEST', message: '请求格式不正确' });
  }
  request.log.error(error);
  return reply.code(500).send({ code: 'INTERNAL', message: '服务异常，请稍后重试' });
});

// 生产环境由同一个 Fastify 进程托管前端构建产物，部署只需一个服务
const webRoot = path.resolve('dist/web');
if (existsSync(path.join(webRoot, 'index.html'))) {
  await app.register(fastifyStatic, { root: webRoot, prefix: '/' });
  app.setNotFoundHandler((request, reply) => {
    if (request.url.startsWith('/api/')) {
      return reply.code(404).send({ code: 'NOT_FOUND', message: '接口不存在' });
    }
    return reply.sendFile('index.html');
  });
} else {
  app.get('/', async () => ({
    name: 'Repo Doctor API',
    hint: '开发模式请访问 Vite 地址 http://localhost:5173',
  }));
}

async function start(): Promise<void> {
  try {
    await app.listen({ port: config.port, host: config.host });
    app.log.info(`Repo Doctor 已启动: http://localhost:${config.port}`);
  } catch (error) {
    app.log.error(error);
    process.exit(1);
  }
}

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, async () => {
    app.log.info(`收到 ${signal}，正在关闭服务`);
    await app.close();
    process.exit(0);
  });
}

void start();
