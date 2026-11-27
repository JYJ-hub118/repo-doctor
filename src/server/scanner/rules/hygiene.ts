import type { ScanContext } from '../context';

const CI_FILE_RE =
  /^(\.github\/workflows\/.+\.ya?ml|\.gitlab-ci\.yml|\.travis\.yml|azure-pipelines\.yml|Jenkinsfile|\.circleci\/config\.yml|bitbucket-pipelines\.yml)$/i;

export async function analyzeHygiene(ctx: ScanContext): Promise<void> {
  const rootFiles = ctx.files.files.filter((f) => !f.path.includes('/'));

  const gitignore = rootFiles.find((f) => f.path.toLowerCase() === '.gitignore');
  const license = rootFiles.find((f) => /^(license|licence|copying)(\.(md|txt))?$/i.test(f.path));
  const ciFiles = ctx.files.files.filter((f) => CI_FILE_RE.test(f.path)).map((f) => f.path);
  const dockerFiles = rootFiles
    .filter((f) => /^(dockerfile|docker-compose.*\.ya?ml|compose\.ya?ml)$/i.test(f.path))
    .map((f) => f.path);

  ctx.facts.hasLicense = Boolean(license);
  ctx.facts.ciFiles = ciFiles;
  ctx.facts.dockerFiles = dockerFiles;

  if (!gitignore) {
    ctx.add({
      ruleId: 'hygiene-gitignore',
      category: 'hygiene',
      severity: 'medium',
      title: '缺少 .gitignore',
      message: '没有 .gitignore，依赖目录、构建产物、本地配置容易被误提交。',
      suggestion: '按技术栈添加 .gitignore（可用 github/gitignore 模板），至少忽略 node_modules、dist、.env。',
      penalty: 3,
    });
  }
  if (!license) {
    ctx.add({
      ruleId: 'hygiene-license',
      category: 'hygiene',
      severity: 'low',
      title: '缺少 LICENSE',
      message: '未声明开源许可证，接入方无法确认使用与分发权限。',
      suggestion: '添加 LICENSE 文件（如 MIT / Apache-2.0），并在 README 中注明。',
      penalty: 3,
    });
  }
  if (ciFiles.length === 0) {
    ctx.add({
      ruleId: 'hygiene-ci',
      category: 'hygiene',
      severity: 'low',
      title: '缺少持续集成配置',
      message: '未发现 GitHub Actions / GitLab CI 等配置，无法自动验证构建与测试。',
      suggestion: '添加最小 CI：安装依赖 + 构建 + 单元测试，在 PR 上自动运行。',
      penalty: 2,
    });
  }
  if (dockerFiles.length === 0) {
    ctx.add({
      ruleId: 'hygiene-docker',
      category: 'hygiene',
      severity: 'low',
      title: '缺少容器化配置',
      message: '未发现 Dockerfile / docker-compose，环境复现依赖手工步骤。',
      suggestion: '可选：提供 Dockerfile 与一条 docker compose up 的启动方式。',
      penalty: 2,
    });
  }
}
