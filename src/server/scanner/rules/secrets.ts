import path from 'node:path';
import type { Severity } from '../../../shared/types';
import { isAllowedValue, maskSecret } from '../../mask';
import type { ScanContext } from '../context';

interface SecretRule {
  id: string;
  label: string;
  re: RegExp;
  severity: Severity;
  penalty: number;
  /** 需要取捕获组而不是整个匹配 */
  group?: number;
  suggestion: string;
}

/**
 * 密钥规则刻意覆盖「有固定前缀」的凭证（误报率低），
 * 再加一条带引号的通用赋值规则兜底。
 * 高熵随机串检测暂未启用：误报率高，见 README「已知限制」。
 */
export const SECRET_RULES: SecretRule[] = [
  {
    id: 'private-key',
    label: '私钥文件',
    re: /-----BEGIN (?:RSA |EC |DSA |OPENSSH |PGP |ENCRYPTED )?PRIVATE KEY-----/,
    severity: 'critical',
    penalty: 15,
    suggestion: '删除私钥并作废对应密钥；私钥从未进入版本库才安全，必要时清理 git 历史。',
  },
  {
    id: 'openai-key',
    label: 'OpenAI / Anthropic API Key',
    re: /\bsk-(?:ant-|proj-)?[A-Za-z0-9_-]{20,}\b/,
    severity: 'critical',
    penalty: 12,
    suggestion: '立即在控制台吊销该 Key，改用环境变量注入，并清理提交历史。',
  },
  {
    id: 'aws-access-key',
    label: 'AWS Access Key',
    re: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/,
    severity: 'critical',
    penalty: 12,
    suggestion: '立即禁用该 Access Key，改用 IAM Role 或环境变量。',
  },
  {
    id: 'tencent-secret-id',
    label: '腾讯云 SecretId',
    re: /\bAKID[A-Za-z0-9]{13,}\b/,
    severity: 'critical',
    penalty: 12,
    suggestion: '在腾讯云访问管理中禁用该密钥，改用 CAM 子账号或密钥托管。',
  },
  {
    id: 'github-token',
    label: 'GitHub Token',
    re: /\bgh[pousr]_[A-Za-z0-9]{30,}\b/,
    severity: 'critical',
    penalty: 12,
    suggestion: '在 GitHub Settings 中撤销 Token，改用 Actions Secrets / 环境变量。',
  },
  {
    id: 'stripe-live-key',
    label: 'Stripe Live Key',
    re: /\b(?:sk|rk)_live_[0-9a-zA-Z]{16,}\b/,
    severity: 'critical',
    penalty: 12,
    suggestion: '在 Stripe Dashboard 中滚动（roll）该密钥，并检查是否有异常扣款。',
  },
  {
    id: 'db-credential',
    label: '数据库连接串密码',
    re: /\b(?:mongodb(?:\+srv)?|mysql|postgres(?:ql)?|redis):\/\/[^\s:@/]+:([^\s@/]{6,})@/i,
    severity: 'high',
    penalty: 8,
    group: 1,
    suggestion: '将连接串拆为独立环境变量，修改数据库密码并限制来源 IP。',
  },
  {
    id: 'slack-token',
    label: 'Slack Token',
    re: /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/,
    severity: 'high',
    penalty: 6,
    suggestion: '在 Slack App 中撤销并重新签发 Token，改用 Secret 管理。',
  },
  {
    id: 'google-api-key',
    label: 'Google API Key',
    re: /\bAIza[0-9A-Za-z_-]{35}\b/,
    severity: 'high',
    penalty: 6,
    suggestion: '在 Google Cloud Console 中限制或删除该 Key，并配置 API 白名单。',
  },
  {
    id: 'bearer-token',
    label: 'Bearer Token',
    re: /\bBearer\s+([A-Za-z0-9\-._~+/]{20,}={0,2})/i,
    severity: 'high',
    penalty: 6,
    group: 1,
    suggestion: 'Token 不应硬编码；改为运行时读取环境变量，并轮换已暴露的 Token。',
  },
  {
    id: 'jwt',
    label: 'JWT Token',
    re: /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/,
    severity: 'medium',
    penalty: 2,
    suggestion: '确认该 JWT 是否仍有效；如为真实令牌，请作废并改为动态获取。',
  },
  {
    id: 'generic-secret',
    label: '硬编码口令 / 密钥',
    re: /(?:api[_-]?key|apikey|access[_-]?key|secret[_-]?key|client[_-]?secret|token|password|passwd|pwd)\s*[:=]\s*['"]([^'"\r\n]{10,})['"]/i,
    severity: 'high',
    penalty: 6,
    group: 1,
    suggestion: '改为从环境变量读取；确认该值是否真实可用，必要时轮换。',
  },
];

const ENV_VALUE_RE =
  /^\s*(?:export\s+)?([A-Za-z0-9_]*(?:KEY|SECRET|TOKEN|PASSWORD|PASSWD|PWD|CREDENTIAL)[A-Za-z0-9_]*)\s*=\s*['"]?([^'"\s#]{12,})['"]?\s*$/;

const DOC_EXT = new Set(['.md', '.mdx', '.rst', '.txt', '.adoc']);
const TOLERANT_DIR =
  /(^|\/)(docs?|examples?|samples?|fixtures?|testdata|test-data|test_data|tests?|__tests__|spec)\//i;

const DOWNGRADE: Record<Severity, Severity> = {
  critical: 'high',
  high: 'medium',
  medium: 'low',
  low: 'info',
  info: 'info',
};

const SOFTEN_PENALTY: Record<Severity, number> = {
  critical: 6,
  high: 2,
  medium: 1,
  low: 0,
  info: 0,
};

const SEVERITY_RANK: Record<Severity, number> = {
  critical: 5,
  high: 4,
  medium: 3,
  low: 2,
  info: 1,
};

function isTolerantFile(filePath: string): boolean {
  return DOC_EXT.has(path.posix.extname(filePath).toLowerCase()) || TOLERANT_DIR.test(filePath);
}

/** .env / .env.local / .env.production，但排除示例文件 */
export function isEnvFile(filePath: string): boolean {
  const base = path.posix.basename(filePath);
  if (!/^\.env(\.[A-Za-z0-9_-]+)?$/.test(base)) return false;
  return !/\.(example|sample|template|dist)$/i.test(base);
}

/** 极简 .gitignore 匹配：支持 *、**、?、!、根路径与 basename 匹配 */
export function isGitIgnored(relPath: string, gitignore: string | null): boolean {
  if (!gitignore) return false;
  let ignored = false;
  for (const raw of gitignore.split(/\r?\n/)) {
    let pattern = raw.trim();
    if (!pattern || pattern.startsWith('#')) continue;
    let negate = false;
    if (pattern.startsWith('!')) {
      negate = true;
      pattern = pattern.slice(1);
    }
    if (pattern.startsWith('/')) pattern = pattern.slice(1);
    if (pattern.endsWith('/')) continue;
    const target = pattern.includes('/') ? relPath : path.posix.basename(relPath);
    if (globToRegex(pattern).test(target)) ignored = !negate;
  }
  return ignored;
}

function globToRegex(glob: string): RegExp {
  let out = '';
  for (let i = 0; i < glob.length; i += 1) {
    const char = glob[i];
    if (char === '*') {
      if (glob[i + 1] === '*') {
        out += '.*';
        i += 1;
      } else {
        out += '[^/]*';
      }
    } else if (char === '?') {
      out += '[^/]';
    } else {
      out += char.replace(/[.+^${}()|[\]\\]/g, '\\$&');
    }
  }
  return new RegExp(`^${out}$`);
}

interface Hit {
  rule: SecretRule;
  value: string;
  masked: string;
  file: string;
  line: number;
  severity: Severity;
  penalty: number;
  count: number;
  suggestion: string;
}

export async function scanSecrets(ctx: ScanContext): Promise<void> {
  const hits = new Map<string, Hit>();
  const envFiles = new Set<string>();

  for (const file of ctx.files.files) {
    if (isEnvFile(file.path)) envFiles.add(file.path);

    const content = await ctx.read(file.path);
    if (content === null) continue;

    const tolerant = isTolerantFile(file.path);
    const lines = content.split(/\r?\n/);

    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i].slice(0, 2000);
      if (!line.trim()) continue;

      for (const rule of SECRET_RULES) {
        const match = line.match(rule.re);
        if (!match) continue;
        const value = match[rule.group ?? 0];
        if (!value || isAllowedValue(value)) continue;

        const severity = tolerant ? DOWNGRADE[rule.severity] : rule.severity;
        const penalty = tolerant ? SOFTEN_PENALTY[rule.severity] : rule.penalty;
        const masked = rule.id === 'private-key' ? 'BEGIN PRIVATE KEY' : maskSecret(value);
        const key = `${rule.id}|${masked}`;
        const existing = hits.get(key);
        if (existing) {
          existing.count += 1;
          continue;
        }
        hits.set(key, {
          rule,
          value,
          masked,
          file: file.path,
          line: i + 1,
          severity,
          penalty,
          count: 1,
          suggestion: rule.suggestion,
        });
      }

      // .env 里通常是不带引号的 KEY=VALUE，通用规则匹配不到，单独处理
      if (isEnvFile(file.path)) {
        const envMatch = line.match(ENV_VALUE_RE);
        if (envMatch && !isAllowedValue(envMatch[2])) {
          const masked = maskSecret(envMatch[2]);
          const key = `env-value|${masked}`;
          const existing = hits.get(key);
          if (existing) {
            existing.count += 1;
          } else {
            hits.set(key, {
              rule: {
                id: 'env-value',
                label: '环境变量中的密钥',
                re: ENV_VALUE_RE,
                severity: 'high',
                penalty: 6,
                suggestion: '该变量值已随仓库提交，请轮换并改用部署平台的 Secret 管理。',
              },
              value: envMatch[2],
              masked,
              file: file.path,
              line: i + 1,
              severity: 'high',
              penalty: 6,
              count: 1,
              suggestion: '该变量值已随仓库提交，请轮换并改用部署平台的 Secret 管理。',
            });
          }
        }
      }
    }
  }

  const gitignorePath = ctx.files.findRoot('.gitignore');
  const gitignore = gitignorePath ? await ctx.read(gitignorePath) : null;
  ctx.facts.gitignore = gitignore;

  const envList = [...envFiles];
  const envIgnored = envList.length > 0 && envList.every((p) => isGitIgnored(p, gitignore));
  ctx.facts.envFiles = envList;
  ctx.facts.envIgnored = envIgnored;
  ctx.facts.hasEnvExample = ctx.files.files.some((f) => /(^|\/)\.env\.(example|sample|template)$/i.test(f.path));
  ctx.facts.secretHits = hits.size;

  const sortedHits = [...hits.values()].sort(
    (a, b) => SEVERITY_RANK[b.severity] - SEVERITY_RANK[a.severity] || b.penalty - a.penalty,
  );

  for (const hit of sortedHits.slice(0, 30)) {
    ctx.add({
      ruleId: `secret-${hit.rule.id}`,
      category: 'secrets',
      severity: hit.severity,
      title: `疑似泄露：${hit.rule.label}`,
      message:
        hit.count > 1
          ? `在 ${hit.count} 处发现相同凭证，已合并展示。`
          : '文件内容命中密钥特征，凭证可能已随仓库公开。',
      file: hit.file,
      line: hit.line,
      evidence: hit.rule.id === 'private-key' ? '检测到私钥文件头（内容不展示）' : hit.masked,
      suggestion: hit.suggestion,
      penalty: hit.penalty,
      count: hit.count,
    });
  }
  if (sortedHits.length > 30) {
    ctx.add({
      ruleId: 'secret-more',
      category: 'secrets',
      severity: 'info',
      title: `还有 ${sortedHits.length - 30} 个凭证未展开`,
      message: '风险过多，仅展示严重度最高的 30 个。',
      suggestion: '建议先整体轮换密钥，再使用专业扫描工具（如 gitleaks）做全量清理。',
      penalty: 0,
    });
  }

  if (envList.length > 0) {
    const display = envList.slice(0, 3).join('、') + (envList.length > 3 ? ` 等 ${envList.length} 个` : '');
    ctx.add({
      ruleId: 'env-committed',
      category: 'secrets',
      severity: 'high',
      title: envIgnored ? '.env 文件曾被提交，历史中仍可读取' : '.env 文件已提交且未被 .gitignore 忽略',
      message: envIgnored
        ? `检测到 ${display}。虽然当前已被忽略，但历史提交仍包含这些配置。`
        : `检测到 ${display}，其中的配置会随仓库公开，且后续修改仍会被提交。`,
      file: envList[0],
      suggestion: '立即轮换 .env 中的所有密钥，加入 .gitignore；用 git filter-repo / BFG 清理历史，并提供 .env.example。',
      penalty: 12,
      count: envList.length,
    });
  }
}
