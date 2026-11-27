import type { ScanContext } from '../context';

interface Command {
  label: string;
  file: string;
}

const START_KEYS = /^(start|dev|serve|run|preview|watch)$/i;
const BUILD_KEYS = /^(build|compile|package|dist)$/i;
const START_MAKE_TARGETS = new Set(['start', 'dev', 'run', 'serve']);
const BUILD_MAKE_TARGETS = new Set(['build', 'compile', 'all', 'dist', 'package']);

// 出现这些依赖时，仓库通常是「应用」而非可复用库，缺少启动/构建命令才值得扣分
const APP_FRAMEWORKS = [
  'next',
  'nuxt',
  'express',
  'koa',
  'fastify',
  '@nestjs/core',
  'react-scripts',
  'umi',
  'vite',
  'webpack-dev-server',
  'electron',
  'astro',
  'gatsby',
  '@remix-run/node',
  '@sveltejs/kit',
];

const BUILD_TOOLS = ['typescript', 'vite', 'webpack', 'rollup', 'esbuild', 'tsup', 'babel', '@babel/core', 'parcel'];

interface PackageInfo {
  path: string;
  private: boolean;
  hasMain: boolean;
  hasBin: boolean;
  frameworks: string[];
  buildTools: string[];
}

function pushUnique(list: Command[], command: Command): void {
  if (!list.some((item) => item.label === command.label && item.file === command.file)) {
    list.push(command);
  }
}

async function parsePackageJson(
  ctx: ScanContext,
  start: Command[],
  build: Command[],
): Promise<PackageInfo | null> {
  const pkgPath = ctx.files.findRoot('package.json');
  if (!pkgPath) return null;
  const text = await ctx.read(pkgPath);
  if (!text) return null;
  try {
    const pkg = JSON.parse(text) as {
      private?: boolean;
      main?: string;
      module?: string;
      exports?: unknown;
      bin?: unknown;
      scripts?: Record<string, string>;
      dependencies?: Record<string, string>;
      devDependencies?: Record<string, string>;
    };
    for (const key of Object.keys(pkg.scripts ?? {})) {
      if (START_KEYS.test(key)) pushUnique(start, { label: `${key}`, file: pkgPath });
      if (BUILD_KEYS.test(key)) pushUnique(build, { label: `${key}`, file: pkgPath });
    }
    const deps = { ...(pkg.dependencies ?? {}), ...(pkg.devDependencies ?? {}) };
    return {
      path: pkgPath,
      private: pkg.private === true,
      hasMain: Boolean(pkg.main || pkg.module || pkg.exports),
      hasBin: Boolean(pkg.bin),
      frameworks: APP_FRAMEWORKS.filter((name) => name in deps),
      buildTools: BUILD_TOOLS.filter((name) => name in deps),
    };
  } catch {
    // 语法错误由 deps 规则报告，这里不重复
    return null;
  }
}

async function parseMakefile(ctx: ScanContext, start: Command[], build: Command[]): Promise<void> {
  const makePath = ctx.files.findRoot('Makefile') || ctx.files.findRoot('makefile');
  if (!makePath) return;
  const text = await ctx.read(makePath);
  if (!text) return;
  const targets = [...text.matchAll(/^([A-Za-z0-9_.-]+)\s*:(?!=)/gm)].map((m) => m[1]);
  for (const target of targets) {
    if (START_MAKE_TARGETS.has(target)) pushUnique(start, { label: `make ${target}`, file: makePath });
    if (BUILD_MAKE_TARGETS.has(target)) pushUnique(build, { label: `make ${target}`, file: makePath });
  }
}

interface EcosystemFlags {
  goLibrary: boolean;
  rustLibrary: boolean;
  pythonLibrary: boolean;
  javaLibrary: boolean;
}

/**
 * Go / Rust / Python 没有 package.json，补一层入口识别：
 * 有 main 入口就登记启动命令，没有 main 的大概率是库，避免把库误判成「无法启动」。
 */
async function detectEcosystems(
  ctx: ScanContext,
  start: Command[],
  build: Command[],
): Promise<EcosystemFlags> {
  let goLibrary = false;
  let rustLibrary = false;
  let pythonLibrary = false;
  let javaLibrary = false;

  const pomPath = ctx.files.findRoot('pom.xml');
  if (pomPath) {
    const pom = await ctx.read(pomPath);
    const runnable = pom ? /spring-boot-maven-plugin|exec-maven-plugin|<packaging>\s*war\s*<\/packaging>/i.test(pom) : true;
    javaLibrary = !runnable;
  }

  if (ctx.files.has('go.mod')) {
    const hasMain = ctx.files.files.some(
      (file) => file.path === 'main.go' || /^cmd\/.+\/main\.go$/.test(file.path),
    );
    if (hasMain) {
      pushUnique(start, { label: 'go run .', file: 'go.mod' });
      pushUnique(build, { label: 'go build ./...', file: 'go.mod' });
    } else {
      goLibrary = true;
    }
  }

  if (ctx.files.has('Cargo.toml')) {
    const hasMain =
      ctx.files.has('src/main.rs') || ctx.files.files.some((file) => /^src\/bin\/.+\.rs$/.test(file.path));
    if (hasMain) {
      pushUnique(start, { label: 'cargo run', file: 'Cargo.toml' });
      pushUnique(build, { label: 'cargo build --release', file: 'Cargo.toml' });
    } else {
      rustLibrary = true;
    }
  }

  const pythonEntry = ['main.py', 'app.py', 'run.py'].find((name) => ctx.files.has(name));
  if (pythonEntry) {
    pushUnique(start, { label: `python ${pythonEntry}`, file: pythonEntry });
  } else if (ctx.files.has('pyproject.toml') || ctx.files.has('setup.py')) {
    pythonLibrary = true;
  }

  return { goLibrary, rustLibrary, pythonLibrary, javaLibrary };
}

async function inspectRootScripts(ctx: ScanContext, start: Command[], build: Command[]): Promise<void> {
  for (const file of ctx.files.files) {
    if (file.path.includes('/')) continue;
    const lower = file.path.toLowerCase();

    if (/^docker-compose\.(ya?ml)$|^compose\.(ya?ml)$/.test(lower)) {
      const text = await ctx.read(file.path);
      if (text && /^services\s*:/m.test(text)) {
        pushUnique(start, { label: 'docker compose up', file: file.path });
      }
    }
    if (lower === 'dockerfile') {
      const text = await ctx.read(file.path);
      if (text && /^\s*(CMD|ENTRYPOINT)\s+/im.test(text)) {
        pushUnique(start, { label: 'Dockerfile CMD', file: file.path });
      }
      pushUnique(build, { label: 'docker build', file: file.path });
    }
    if (lower === 'procfile') {
      const text = await ctx.read(file.path);
      if (text && /^web\s*:/m.test(text)) {
        pushUnique(start, { label: 'Procfile web', file: file.path });
      }
    }
    if (lower === 'manage.py') {
      pushUnique(start, { label: 'python manage.py runserver', file: file.path });
    }
    if (lower === 'pom.xml') {
      pushUnique(build, { label: 'mvn package', file: file.path });
      const text = await ctx.read(file.path);
      // 只有 Spring Boot 应用才用 spring-boot:run 作为启动命令，普通 Java 库不猜
      if (text && /spring-boot-maven-plugin/.test(text)) {
        pushUnique(start, {
          label: ctx.files.has('mvnw') ? './mvnw spring-boot:run' : 'mvn spring-boot:run',
          file: file.path,
        });
      }
    }
    if (lower === 'build.gradle' || lower === 'build.gradle.kts') {
      pushUnique(build, { label: './gradlew build', file: file.path });
      if (ctx.files.has('gradlew')) pushUnique(start, { label: './gradlew bootRun', file: file.path });
    }
  }
}

export async function analyzeScripts(ctx: ScanContext): Promise<void> {
  const start: Command[] = [];
  const build: Command[] = [];

  const pkg = await parsePackageJson(ctx, start, build);
  const ecosystems = await detectEcosystems(ctx, start, build);
  await parseMakefile(ctx, start, build);
  await inspectRootScripts(ctx, start, build);

  ctx.facts.startCommands = start;
  ctx.facts.buildCommands = build;

  // 可复用库没有 start 是正常的：JS 有入口文件且无应用框架，或 Go/Rust/Python 无 main 入口
  const jsLibrary = Boolean(pkg && !pkg.private && (pkg.hasMain || pkg.hasBin) && pkg.frameworks.length === 0);
  const looksLikeLibrary =
    jsLibrary ||
    ecosystems.goLibrary ||
    ecosystems.rustLibrary ||
    ecosystems.pythonLibrary ||
    ecosystems.javaLibrary;

  if (start.length === 0) {
    // 公开仓库里大量是库 / CLI，盲目按应用扣分会制造误报：
    // 有入口文件且无应用框架 → 不扣分；无入口文件但同样不像应用 → 降为中等并注明可忽略
    const weakApplication = Boolean(pkg && !pkg.private && pkg.frameworks.length === 0);
    if (looksLikeLibrary) {
      ctx.add({
        ruleId: 'scripts-no-start-library',
        category: 'scripts',
        severity: 'info',
        title: '未提供启动命令（库项目）',
        message: '该项目以库 / 框架形式发布，未声明可运行入口，通常作为依赖被引用，不需要单独启动。',
        file:
          pkg?.path ??
          (ecosystems.goLibrary
            ? 'go.mod'
            : ecosystems.rustLibrary
              ? 'Cargo.toml'
              : ecosystems.pythonLibrary
                ? 'pyproject.toml'
                : ecosystems.javaLibrary
                  ? 'pom.xml'
                  : undefined),
        suggestion: '如果是可运行示例，可在 README 说明如何引用；如果实际是应用，请补充启动命令。',
        penalty: 0,
      });
    } else if (weakApplication) {
      ctx.add({
        ruleId: 'scripts-no-start-maybe-lib',
        category: 'scripts',
        severity: 'medium',
        title: '未发现启动脚本或启动命令',
        message: 'package.json 中没有 start / dev，也未声明应用框架或私有包标记。若这是可复用库可忽略；如果是应用，接入方无法直接启动。',
        file: pkg?.path,
        suggestion: '若项目是应用，补充统一的启动命令（如 npm run dev）并写入 README。',
        penalty: 4,
      });
    } else {
      ctx.add({
        ruleId: 'scripts-no-start',
        category: 'scripts',
        severity: 'high',
        title: '未发现启动脚本或启动命令',
        message: '没有在 package.json scripts、Makefile、docker-compose、Procfile 等位置找到可启动项目的入口。',
        suggestion: '提供统一的启动命令（如 npm run dev / make run），并写入 README。',
        penalty: 8,
      });
    }
  }

  // 纯 JS 库 / 无构建工具的项目不需要 build 脚本，避免对通用库误扣分
  const needsBuild = Boolean(
    pkg && (pkg.private || pkg.frameworks.length > 0 || pkg.buildTools.length > 0 || ctx.files.has('tsconfig.json')),
  );
  if (build.length === 0 && needsBuild) {
    ctx.add({
      ruleId: 'scripts-no-build',
      category: 'scripts',
      severity: 'medium',
      title: 'package.json 缺少构建脚本',
      message: '项目使用了框架/构建工具或 TypeScript，但 scripts 中没有可产出部署产物的 build 命令。',
      file: pkg?.path,
      suggestion: '在 scripts 中补充 build 命令，并在 README 说明产物目录。',
      penalty: 3,
    });
  }
}
