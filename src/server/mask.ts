/**
 * 脱敏工具。
 * 体检报告本身可能被分享出去，所以密钥原文、用户名等信息一律不进响应。
 */

export function maskSecret(value: string): string {
  const v = value.trim();
  if (v.length <= 6) return '******';
  const head = v.slice(0, 4);
  const tail = v.slice(-2);
  return `${head}${'*'.repeat(Math.min(10, Math.max(4, v.length - 6)))}${tail}`;
}

/** 隐藏本机用户名，避免路径泄露开发者身份 */
export function maskPath(value: string): string {
  return value
    .replace(/([A-Za-z]:\\Users\\)([^\\\s]+)/gi, '$1***')
    .replace(/(\/Users\/)([^/\\\s]+)/g, '$1***')
    .replace(/(\/home\/)([^/\\\s]+)/g, '$1***')
    .slice(0, 100);
}

const ALLOW_HINTS = [
  'example',
  'sample',
  'placeholder',
  'dummy',
  'fake',
  'mock',
  'redacted',
  'your_',
  'your-',
  'changeme',
  'not-real',
  'process.env',
  'os.environ',
  'getenv(',
  '${',
];

/**
 * 过滤示例值 / 占位符。
 * 没有这层过滤，`.env.example` 和文档示例会让报告充满噪音，评分也会失真。
 */
export function isAllowedValue(value: string): boolean {
  const v = value.trim();
  if (v.length < 8) return true;
  const low = v.toLowerCase();
  if (ALLOW_HINTS.some((hint) => low.includes(hint))) return true;
  if (/^[x*<.\-_ ]+$/i.test(v)) return true;
  if (/^(true|false|null|undefined|password|secret|token|test|demo)$/i.test(v)) return true;
  if (/\b(test|fake|dummy|demo|example)\b/i.test(v)) return true;
  return false;
}
