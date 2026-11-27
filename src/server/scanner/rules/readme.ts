import type { ScanContext } from '../context';

const README_CANDIDATES = ['README.md', 'README.mdx', 'README.rst', 'README.txt', 'README.adoc', 'README'];

const INSTALL_RE = /(^|\n)#{1,4}[^\n]*(install|installation|安装|部署|setup|getting started|quick ?start|快速开始|开始使用)/i;
const RUN_RE = /(^|\n)#{1,4}[^\n]*(run|running|start|启动|运行|使用|usage|develop|development|开发)/i;
const ENV_RE = /(^|\n)#{1,4}[^\n]*(env|environment|config|配置|环境变量|\.env)/i;
const COMMAND_RE =
  /```[\s\S]*?\b(npm|pnpm|yarn|bun|pip|python|go|mvn|gradle|docker|java|cargo|composer|make|uv|poetry|dotnet)\b[\s\S]*?```|(^|\n)\s{2,}(npm|pnpm|yarn|pip|python|go|docker|make)\s/i;

export async function analyzeReadme(ctx: ScanContext): Promise<void> {
  const path = README_CANDIDATES.map((name) => ctx.files.findRoot(name)).find(Boolean);
  if (!path) {
    ctx.add({
      ruleId: 'readme-missing',
      category: 'docs',
      severity: 'high',
      title: '缺少 README 文档',
      message: '仓库根目录没有 README，接入方无法了解项目用途、依赖与启动方式。',
      suggestion: '新增 README.md，至少包含：项目简介、环境要求、安装、启动命令、环境变量说明。',
      penalty: 15,
    });
    return;
  }

  const content = await ctx.read(path);
  if (content === null) {
    ctx.add({
      ruleId: 'readme-unreadable',
      category: 'docs',
      severity: 'medium',
      title: 'README 无法读取',
      message: 'README 文件存在但无法解析，可能是超大文件或编码问题。',
      file: path,
      suggestion: '确认 README 为 UTF-8 文本且小于 1MB。',
      penalty: 8,
    });
    return;
  }

  const length = content.replace(/\s+/g, '').length;
  const sections = {
    install: INSTALL_RE.test(content),
    run: RUN_RE.test(content),
    env: ENV_RE.test(content),
  };
  const hasCommands = COMMAND_RE.test(content);

  ctx.facts.readme = { path, length, sections, hasCommands };

  if (length < 300) {
    ctx.add({
      ruleId: 'readme-short',
      category: 'docs',
      severity: 'medium',
      title: 'README 内容过短',
      message: `README 有效内容约 ${length} 字，通常不足以覆盖接入所需信息。`,
      file: path,
      suggestion: '补充项目定位、技术栈、目录结构、配置项与常见问题。',
      penalty: 4,
    });
  }
  if (!sections.install) {
    ctx.add({
      ruleId: 'readme-no-install',
      category: 'docs',
      severity: 'medium',
      title: 'README 缺少安装步骤',
      message: '未识别到「安装 / Installation / 快速开始」章节。',
      file: path,
      suggestion: '增加安装章节，明确运行时版本与依赖安装命令。',
      penalty: 3,
    });
  }
  if (!sections.run) {
    ctx.add({
      ruleId: 'readme-no-run',
      category: 'docs',
      severity: 'high',
      title: 'README 缺少启动说明',
      message: '未识别到「运行 / 启动 / Usage」章节，接入方难以验证项目可运行。',
      file: path,
      suggestion: '增加启动章节，给出从零到服务可访问的完整命令。',
      penalty: 4,
    });
  }
  if (!sections.env) {
    ctx.add({
      ruleId: 'readme-no-env',
      category: 'docs',
      severity: 'low',
      title: 'README 缺少环境变量说明',
      message: '未识别到配置 / 环境变量章节。',
      file: path,
      suggestion: '列出必需与可选环境变量，并提供 .env.example。',
      penalty: 2,
    });
  }
  if (!hasCommands) {
    ctx.add({
      ruleId: 'readme-no-commands',
      category: 'docs',
      severity: 'medium',
      title: 'README 缺少可直接复制的命令',
      message: '未在代码块中发现安装或启动命令，文档可执行性不足。',
      file: path,
      suggestion: '用代码块给出完整命令，并注明执行目录。',
      penalty: 3,
    });
  }
}
