import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { RepoFiles, assertWithinDeadline, walkRepo } from '../archive';
import { parseRepoUrl } from '../github';
import { isAllowedValue, maskPath, maskSecret } from '../mask';
import { analyzeRepository } from '../scanner';
import { isEnvFile, isGitIgnored } from '../scanner/rules/secrets';
import { computeDimensions } from '../scanner/scoring';
import type { Finding } from '../../shared/types';

const tempDirs: string[] = [];

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

async function makeRepo(files: Record<string, string>): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'repo-doctor-test-'));
  tempDirs.push(dir);
  for (const [relPath, content] of Object.entries(files)) {
    const abs = path.join(dir, relPath);
    await mkdir(path.dirname(abs), { recursive: true });
    await writeFile(abs, content, 'utf8');
  }
  return dir;
}

async function scan(files: Record<string, string>) {
  const dir = await makeRepo(files);
  const walk = await walkRepo(dir);
  const repoFiles = new RepoFiles(dir, walk.files);
  return analyzeRepository(repoFiles, walk, 12);
}

function finding(overrides: Partial<Finding>): Finding {
  return {
    id: 'f-test',
    ruleId: 'test',
    category: 'secrets',
    severity: 'critical',
    title: 't',
    message: 'm',
    suggestion: 's',
    penalty: 0,
    ...overrides,
  };
}

describe('parseRepoUrl', () => {
  it('接受常见 GitHub 链接与简写', () => {
    expect(parseRepoUrl('https://github.com/octocat/Hello-World')).toEqual({
      owner: 'octocat',
      repo: 'Hello-World',
      ref: undefined,
    });
    expect(parseRepoUrl('github.com/octocat/Hello-World.git').repo).toBe('Hello-World');
    expect(parseRepoUrl('octocat/Hello-World')).toEqual({ owner: 'octocat', repo: 'Hello-World', ref: undefined });
  });

  it('从 tree 链接中提取分支，支持带斜杠的分支名', () => {
    const parsed = parseRepoUrl('https://github.com/owner/repo/tree/feature/login');
    expect(parsed.ref).toBe('feature/login');
  });

  it('拒绝非 GitHub 主机', () => {
    expect(() => parseRepoUrl('https://gitlab.com/owner/repo')).toThrow(/仅支持 GitHub/);
  });

  it('拒绝空地址', () => {
    expect(() => parseRepoUrl('   ')).toThrow(/请输入/);
  });
});

describe('脱敏与占位符过滤', () => {
  it('密钥只保留首尾字符', () => {
    const masked = maskSecret('sk-proj-abcdefghijklmnopqrstuvwxyz');
    expect(masked).not.toContain('abcdefghij');
    expect(masked.startsWith('sk-p')).toBe(true);
  });

  it('路径中的用户名被隐藏', () => {
    expect(maskPath('C:\\Users\\alice\\project')).toBe('C:\\Users\\***\\project');
    expect(maskPath('/Users/bob/code/app')).toBe('/Users/***/code/app');
  });

  it('识别常见占位符', () => {
    expect(isAllowedValue('your_api_key_here_123')).toBe(true);
    expect(isAllowedValue('${DB_PASSWORD}')).toBe(true);
    expect(isAllowedValue('process.env.API_KEY')).toBe(true);
    expect(isAllowedValue('sk-proj-abcdefghijklmnopqrstuvwxyz')).toBe(false);
  });
});

describe('.gitignore 匹配', () => {
  it('支持通配符、否定与 basename 匹配', () => {
    const gitignore = ['node_modules/', '.env*', '!/.env.example', 'config/*.local'].join('\n');
    expect(isGitIgnored('.env', gitignore)).toBe(true);
    expect(isGitIgnored('.env.production', gitignore)).toBe(true);
    expect(isGitIgnored('.env.example', gitignore)).toBe(false);
    expect(isGitIgnored('config/app.local', gitignore)).toBe(true);
    expect(isGitIgnored('src/index.ts', gitignore)).toBe(false);
  });

  it('只把真实 .env 视为环境变量文件', () => {
    expect(isEnvFile('.env')).toBe(true);
    expect(isEnvFile('server/.env.local')).toBe(true);
    expect(isEnvFile('.env.example')).toBe(false);
    expect(isEnvFile('.env.sample')).toBe(false);
  });
});

describe('密钥扫描', () => {
  it('命中真实形态的 Key，过滤示例占位符', async () => {
    const report = await scan({
      'src/config.ts': [
        'const key = "sk-proj-abcdefghijklmnopqrstuvwxyz123456";',
        'const placeholder = "sk-proj-your_api_key_here_1234567890";',
      ].join('\n'),
    });
    const hits = report.findings.filter((f) => f.ruleId === 'secret-openai-key');
    expect(hits).toHaveLength(1);
    expect(hits[0].evidence).not.toContain('abcdefghijklmnop');
    expect(report.findings.some((f) => f.severity === 'critical')).toBe(true);
  });

  it('文档中的示例密钥会降级，但仍被列出', async () => {
    const report = await scan({
      'README.md': '# Demo\n\nUse `sk-proj-abcdefghijklmnopqrstuvwxyz123456` for local testing.\n',
    });
    const hit = report.findings.find((f) => f.ruleId === 'secret-openai-key');
    expect(hit?.severity).toBe('high');
  });
});

describe('硬编码路径与 Windows 脚本', () => {
  it('识别盘符与用户目录，并在证据中脱敏用户名', async () => {
    const report = await scan({
      'src/app.ts': 'const win = "C:\\\\Users\\\\alice\\\\project";\nconst mac = "/Users/bob/code/app";\n',
    });
    const win = report.findings.find((f) => f.ruleId === 'path-windows');
    const mac = report.findings.find((f) => f.ruleId === 'path-user');
    expect(win?.file).toBe('src/app.ts');
    expect(win?.evidence).toContain('***');
    expect(win?.evidence).not.toContain('alice');
    expect(mac?.severity).toBe('high');
  });

  it('统计 Windows 专用脚本', async () => {
    const report = await scan({
      'scripts/start.bat': '@echo off\nnode index.js\n',
      'scripts/deploy.ps1': 'Write-Host "deploy"\n',
    });
    expect(report.stats.windowsScripts.map((s) => s.type).sort()).toEqual(['bat', 'ps1']);
    expect(report.findings.some((f) => f.ruleId === 'windows-bat')).toBe(true);
  });
});

describe('端到端评分', () => {
  it('健康仓库与问题仓库得分有明显区分', async () => {
    const healthy = await scan({
      'README.md': [
        '# Demo Service',
        '',
        'A small service used to verify the scanner output end to end. '.repeat(6),
        '',
        '## Installation',
        '```bash',
        'npm install',
        '```',
        '',
        '## Usage',
        '```bash',
        'npm run dev',
        '```',
        '',
        '## Environment',
        'Copy `.env.example` to `.env` and fill in values.',
      ].join('\n'),
      'package.json': JSON.stringify({ scripts: { dev: 'vite', build: 'vite build' }, dependencies: { react: '^18.0.0' } }),
      'package-lock.json': '{}',
      '.gitignore': 'node_modules\ndist\n.env\n',
      '.env.example': 'API_KEY=your_api_key_here\n',
      'LICENSE': 'MIT',
      'Dockerfile': 'FROM node:20\nCMD ["npm","run","dev"]\n',
      '.github/workflows/ci.yml': 'name: ci\non: push\njobs: {}\n',
      'src/index.ts': 'export const hello = "world";\n',
    });

    const risky = await scan({
      'README.md': '# x',
      'src/app.ts': 'const p = "C:\\\\Users\\\\alice\\\\project";\nconst k = "sk-proj-abcdefghijklmnopqrstuvwxyz123456";\n',
      '.env': 'API_KEY=sk-proj-abcdefghijklmnopqrstuvwxyz123456\n',
      'scripts/run.bat': 'node app.js\n',
    });

    expect(healthy.score).toBeGreaterThan(risky.score);
    expect(healthy.score).toBeGreaterThanOrEqual(70);
    expect(risky.score).toBeLessThan(50);
    expect(healthy.findings.some((f) => f.severity === 'critical')).toBe(false);
    expect(risky.findings.some((f) => f.severity === 'critical')).toBe(true);
  });

  it('可复用库缺少 start / build 不会被扣分', async () => {
    const report = await scan({
      'README.md': '# tiny-lib\n\nA tiny reusable library. '.repeat(10),
      'package.json': JSON.stringify({ name: 'tiny-lib', main: 'index.js', scripts: { test: 'vitest' } }),
    });
    const startFinding = report.findings.find((f) => f.ruleId.startsWith('scripts-no-start'));
    expect(startFinding?.ruleId).toBe('scripts-no-start-library');
    expect(startFinding?.penalty).toBe(0);
    expect(report.findings.some((f) => f.ruleId === 'scripts-no-build')).toBe(false);
  });

  it('Go 库不因缺少启动入口扣分，Go 应用能识别 go run', async () => {
    const library = await scan({
      'go.mod': 'module example.com/gin\n\ngo 1.22\n',
      'gin.go': 'package gin\n',
    });
    const libraryFinding = library.findings.find((f) => f.ruleId === 'scripts-no-start-library');
    expect(libraryFinding?.penalty).toBe(0);

    const app = await scan({
      'go.mod': 'module example.com/app\n\ngo 1.22\n',
      'main.go': 'package main\n\nfunc main() {}\n',
    });
    expect(app.stats.startCommands.some((command) => command.startsWith('go run .'))).toBe(true);
    expect(app.findings.some((f) => f.ruleId.startsWith('scripts-no-start'))).toBe(false);
  });

  it('维度扣分有封顶，不会出现负分', () => {
    const findings = Array.from({ length: 8 }, (_, i) =>
      finding({ id: `s-${i}`, category: 'secrets', ruleId: `secret-x-${i}`, penalty: 12 }),
    );
    const dimensions = computeDimensions(findings);
    const security = dimensions.find((d) => d.key === 'security')!;
    // 安全维度 = 密钥 32 + 环境变量治理 8；密钥项扣满后，环境变量项仍保留 8 分
    expect(security.items[0].earned).toBe(0);
    expect(security.earned).toBe(8);
    expect(security.score).toBe(20);
    expect(dimensions.every((d) => d.earned >= 0)).toBe(true);
  });

  it('单个严重密钥扣 12 分，总分符合公式', () => {
    const dimensions = computeDimensions([finding({ penalty: 12 })]);
    const total = dimensions.reduce((sum, d) => sum + d.earned, 0);
    expect(total).toBe(88);
  });
});

describe('扫描总时长上限', () => {
  it('超过截止时间后停止遍历与文件读取', async () => {
    const dir = await makeRepo({ 'README.md': '# hi' });
    const expired = Date.now() - 1;

    await expect(walkRepo(dir, expired)).rejects.toMatchObject({ code: 'SCAN_TIMEOUT' });

    const files = new RepoFiles(
      dir,
      [{ path: 'README.md', size: 4, ext: '.md', contentSkipped: false }],
      expired,
    );
    await expect(files.read('README.md')).rejects.toMatchObject({ code: 'SCAN_TIMEOUT' });

    // 未设置截止时间时不应误报
    expect(() => assertWithinDeadline()).not.toThrow();
  });
});
