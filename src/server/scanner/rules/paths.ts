import path from 'node:path';
import type { Severity } from '../../../shared/types';
import { maskPath } from '../../mask';
import type { PathHit, ScanContext } from '../context';

interface PathPattern {
  kind: PathHit['kind'];
  label: string;
  re: RegExp;
  message: string;
}

const PATTERNS: PathPattern[] = [
  {
    kind: 'windows',
    label: 'Windows 盘符路径',
    re: /\b([A-Za-z]:\\[^\s"'`<>|?*\r\n]*)/g,
    message: '盘符绝对路径在 Linux / macOS / CI 中不存在，换环境会直接失效。',
  },
  {
    kind: 'user',
    label: 'macOS 用户目录',
    re: /(?<![\w:./])(\/Users\/[A-Za-z0-9._-]+\/[^\s"'`)]*)/g,
    message: '包含开发者本机用户目录，换机器或容器后路径不存在。',
  },
  {
    kind: 'home',
    label: 'Linux 用户目录',
    re: /(?<![\w:./])(\/home\/[A-Za-z0-9._-]+\/[^\s"'`)]*)/g,
    message: '包含开发者本机用户目录，换机器或容器后路径不存在。',
  },
  {
    kind: 'wsl',
    label: 'WSL 挂载路径',
    re: /(?<![\w:./])(\/mnt\/[a-z]\/[^\s"'`)]*)/g,
    message: 'WSL 的 /mnt/<盘符> 路径只在这台 Windows 开发机上有效。',
  },
  {
    kind: 'posix',
    label: '服务器绝对路径',
    re: /(?<![\w:./])(\/(?:opt|var|srv|data|root)\/[A-Za-z0-9._-]+\/[^\s"'`)]*)/g,
    message: '硬编码的服务器绝对路径，部署到其他环境会失效。',
  },
];

const SOURCE_EXT = new Set([
  '.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.py', '.java', '.kt', '.kts',
  '.go', '.rs', '.c', '.cpp', '.cc', '.h', '.hpp', '.cs', '.php', '.rb',
  '.sh', '.bash', '.zsh', '.ps1', '.bat', '.cmd', '.sql', '.swift', '.scala',
  '.lua', '.dart', '.vue', '.svelte',
]);
const CONFIG_EXT = new Set([
  '.yml', '.yaml', '.json', '.toml', '.ini', '.properties', '.conf', '.xml',
  '.env', '.gradle', '.cfg',
]);
const DOC_EXT = new Set(['.md', '.mdx', '.rst', '.txt', '.adoc']);
const TOLERANT_DIR = /(^|\/)(docs?|examples?|samples?|fixtures?|tests?|__tests__|spec)\//i;

function severityFor(filePath: string): Severity {
  if (DOC_EXT.has(path.extname(filePath).toLowerCase()) || TOLERANT_DIR.test(filePath)) {
    return 'low';
  }
  if (SOURCE_EXT.has(path.extname(filePath).toLowerCase())) return 'high';
  if (CONFIG_EXT.has(path.extname(filePath).toLowerCase())) return 'high';
  return 'medium';
}

function penaltyFor(severity: Severity): number {
  if (severity === 'high') return 2;
  if (severity === 'low') return 1;
  return 1;
}

/**
 * 逐行扫描硬编码路径。
 * 按「文件 + 类型 + 路径值」去重，同一路径在多个文件出现仍分别提示，
 * 因为修复动作是按文件进行的。
 */
export async function scanPaths(ctx: ScanContext): Promise<void> {
  const unique = new Map<string, PathHit>();
  const fileOrder = new Map<string, string>([[ctx.facts.readme?.path ?? '', '0']]);

  for (const file of ctx.files.files) {
    const content = await ctx.read(file.path);
    if (content === null) continue;
    const severity = severityFor(file.path);
    const lines = content.split(/\r?\n/);

    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i].slice(0, 2000);
      for (const pattern of PATTERNS) {
        pattern.re.lastIndex = 0;
        let match: RegExpExecArray | null;
        let perLine = 0;
        while ((match = pattern.re.exec(line)) !== null && perLine < 5) {
          const value = match[1];
          if (!value || value.length < 3) continue;
          const key = `${file.path}|${pattern.kind}|${value}`;
          if (unique.has(key)) continue;
          unique.set(key, {
            file: file.path,
            line: i + 1,
            value,
            kind: pattern.kind,
            severity,
          });
          perLine += 1;
        }
      }
    }
  }

  const hits = [...unique.values()].sort((a, b) => {
    const rank = { critical: 5, high: 4, medium: 3, low: 2, info: 1 };
    return rank[b.severity] - rank[a.severity] || a.file.localeCompare(b.file) || a.line - b.line;
  });
  ctx.facts.pathHits = hits;

  for (const hit of hits.slice(0, 25)) {
    const pattern = PATTERNS.find((p) => p.kind === hit.kind)!;
    const displayValue = hit.value.replace(/\\\\/g, '\\');
    ctx.add({
      ruleId: `path-${hit.kind}`,
      category: 'paths',
      severity: hit.severity,
      title: `硬编码路径：${pattern.label}`,
      message: pattern.message,
      file: hit.file,
      line: hit.line,
      evidence: maskPath(displayValue),
      suggestion:
        hit.severity === 'low'
          ? '若为文档示例可保留，但建议注明仅适用于特定系统。'
          : '改为基于项目根目录的相对路径，或通过环境变量注入，并在 .env.example 中说明。',
      penalty: penaltyFor(hit.severity),
    });
  }

  if (hits.length > 25) {
    ctx.add({
      ruleId: 'path-more',
      category: 'paths',
      severity: 'info',
      title: `还有 ${hits.length - 25} 处硬编码路径未展开`,
      message: '同类问题过多，仅展示前 25 处。',
      suggestion: '用 grep 搜索盘符与 /Users/ 等前缀，集中替换为相对路径。',
      penalty: 0,
    });
  }
}
