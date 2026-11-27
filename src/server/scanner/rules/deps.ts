import type { ScanContext } from '../context';

const MANIFEST_NAMES = new Set([
  'package.json',
  'pom.xml',
  'build.gradle',
  'build.gradle.kts',
  'settings.gradle',
  'settings.gradle.kts',
  'requirements.txt',
  'pyproject.toml',
  'pipfile',
  'go.mod',
  'cargo.toml',
  'composer.json',
  'gemfile',
  'pubspec.yaml',
  'package.swift',
  'cmakelists.txt',
  'mix.exs',
]);

const LOCKFILE_NAMES = new Set([
  'package-lock.json',
  'yarn.lock',
  'pnpm-lock.yaml',
  'bun.lockb',
  'go.sum',
  'cargo.lock',
  'poetry.lock',
  'pipfile.lock',
  'composer.lock',
  'gemfile.lock',
  'pubspec.lock',
  'packages.lock.json',
]);

/** 这些生态默认需要锁文件，缺失才提示 */
const NEEDS_LOCK = new Set([
  'package.json',
  'requirements.txt',
  'pyproject.toml',
  'pipfile',
  'go.mod',
  'cargo.toml',
  'composer.json',
  'gemfile',
]);

export async function analyzeDeps(ctx: ScanContext): Promise<void> {
  const manifests = ctx.files.files
    .filter((f) => !f.path.includes('/'))
    .filter((f) => MANIFEST_NAMES.has(f.path.toLowerCase()) || /\.(csproj|fsproj|vbproj|sln)$/i.test(f.path))
    .map((f) => f.path);
  const lockfiles = ctx.files.files
    .filter((f) => !f.path.includes('/') && LOCKFILE_NAMES.has(f.path.toLowerCase()))
    .map((f) => f.path);

  ctx.facts.manifests = manifests;
  ctx.facts.lockfiles = lockfiles;

  if (manifests.length === 0) {
    ctx.add({
      ruleId: 'deps-no-manifest',
      category: 'deps',
      severity: 'high',
      title: '未发现依赖清单',
      message: '根目录没有 package.json / requirements.txt / pom.xml 等依赖声明文件，接入方无法自动还原依赖。',
      suggestion: '提交标准依赖清单（并附锁文件），在 README 中注明安装命令。',
      penalty: 10,
    });
    return;
  }

  // package.json 额外解析，能发现语法错误与空依赖
  const pkgPath = manifests.find((p) => p.toLowerCase() === 'package.json');
  if (pkgPath) {
    const text = await ctx.read(pkgPath);
    if (text === null) {
      ctx.add({
        ruleId: 'deps-pkg-unreadable',
        category: 'deps',
        severity: 'low',
        title: 'package.json 无法读取',
        message: '文件存在但无法解析内容。',
        file: pkgPath,
        suggestion: '确认 package.json 为有效 UTF-8 / JSON 文本。',
        penalty: 2,
      });
    } else {
      try {
        const pkg = JSON.parse(text) as {
          dependencies?: Record<string, string>;
          devDependencies?: Record<string, string>;
          peerDependencies?: Record<string, string>;
        };
        const count =
          Object.keys(pkg.dependencies ?? {}).length +
          Object.keys(pkg.devDependencies ?? {}).length +
          Object.keys(pkg.peerDependencies ?? {}).length;
        if (count === 0) {
          ctx.add({
            ruleId: 'deps-empty',
            category: 'deps',
            severity: 'low',
            title: 'package.json 未声明依赖',
            message: '依赖列表为空，若项目实际需要第三方包，接入时会缺少安装依据。',
            file: pkgPath,
            suggestion: '确认依赖已写入 dependencies / devDependencies。',
            penalty: 2,
          });
        }
      } catch {
        ctx.add({
          ruleId: 'deps-pkg-invalid',
          category: 'deps',
          severity: 'medium',
          title: 'package.json 格式错误',
          message: '文件不是合法 JSON，npm install 会直接失败。',
          file: pkgPath,
          suggestion: '修复 JSON 语法（常见为多余逗号、注释）。',
          penalty: 5,
        });
      }
    }
  }

  const needsLock = manifests.some((m) => NEEDS_LOCK.has(m.toLowerCase()));
  if (needsLock && lockfiles.length === 0) {
    ctx.add({
      ruleId: 'deps-no-lock',
      category: 'deps',
      severity: 'low',
      title: '缺少依赖锁文件',
      message: '依赖版本未锁定，不同时间安装可能得到不同版本，导致构建漂移。',
      suggestion: '提交 package-lock.json / pnpm-lock.yaml / go.sum 等锁文件。',
      penalty: 2,
    });
  }
}
