# Repo Doctor · Git 仓库接入体检

> 粘贴一个公开 GitHub 仓库地址，30 秒内拿到一份**可解释的接入就绪度评分**、**主要风险清单**和**可直接执行的修复建议**。
>
> 48 小时实战题 · 本地运行方式见第 3 节；如需公网 Demo，可按第 10 节一键部署。

![首页](docs/screenshots/home.png)

![体检报告](docs/screenshots/report.png)

---

## 1. 它解决什么问题

把一个开源仓库接进自己的项目之前，真正会卡住人的通常不是业务逻辑，而是这些细节：

- README 写了三行，不知道依赖怎么装、服务怎么起；
- 脚本是 `start.bat`，换到 Linux 直接失效；
- 配置里写死 `C:\Users\xxx\project`，CI 上找不到路径；
- 代码里躺着一个 `sk-` 开头的 Key，或者 `.env` 被一起提交了。

Repo Doctor 在**不执行仓库代码**的前提下，按 commit 拉取仓库快照，逐文件做静态检查，把结果映射成 100 分制的评分和按严重度排序的风险清单。每一条扣分都能在报告里追溯到具体文件与行号。

---

## 2. 功能

| 能力 | 说明 |
| --- | --- |
| 仓库解析 | 支持完整链接、`.git` 后缀、`tree/<branch>` 链接，也支持 `owner/repo` 简写 |
| 快照获取 | 通过 GitHub tarball API **按 commit** 下载，报告与 commit SHA 一一对应 |
| 文档检查 | README 是否存在、有效长度、安装 / 启动 / 配置章节、是否含可复制命令 |
| 依赖检查 | 识别 package.json、pom.xml、build.gradle、requirements.txt、pyproject.toml、go.mod、Cargo.toml 等；检查锁文件与语法 |
| 启动脚本 | 识别 npm scripts、Makefile、Dockerfile、compose、Procfile、Spring Boot、Go / Rust / Python 入口 |
| 跨平台 | 统计 `.bat` / `.cmd` / `.ps1` / `.vbs`；识别 Windows 盘符、`/Users/`、`/home/`、服务器绝对路径 |
| 密钥扫描 | `sk-`、`AKID`、`AKIA`、`ghp_`、Stripe live key、私钥、Bearer、JWT、数据库连接串、`.env` 入库 |
| 工程规范 | `.gitignore`、LICENSE、CI、容器化配置 |
| 可视化 | 四维雷达图、评分环、严重度分布、可筛选 / 可展开的风险表格 |
| 接入建议 | 可选 AI 生成（OpenAI 兼容接口），未配置时使用确定性模板，功能不降级 |
| 分享 | 报告基于固定链接可回看，报告页标注所基于的 commit |

**设计原则：检测与评分完全确定性，AI 只负责措辞。** 关掉 AI 或 AI 调用失败时，报告仍可完整复现。

---

## 3. 快速开始

要求：Node.js ≥ 20（推荐 22/24）。

```bash
git clone https://github.com/JYJ-hub118/repo-doctor.git
cd repo-doctor
npm install
npm run dev          # 同时启动 Fastify (8787) 与 Vite (5173)
```

打开 http://localhost:5173 。前端开发服务器把 `/api` 代理到 `http://localhost:8787`。

生产模式（单进程，Fastify 直接托管 `dist/web`）：

```bash
npm run build
npm start            # http://localhost:8787
```

常用命令：

```bash
npm run typecheck    # tsc --noEmit
npm test             # Vitest，19 个用例
npm run build        # 构建前端 + 服务端
```

### 环境变量

复制 `.env.example` 为 `.env`：

| 变量 | 必填 | 默认值 | 说明 |
| --- | --- | --- | --- |
| `PORT` | 否 | `8787` | 服务端口 |
| `HOST` | 否 | `0.0.0.0` | 监听地址 |
| `GITHUB_TOKEN` | 否 | 空 | 配置后 GitHub API 限额从 60 次/小时提升到 5000 次/小时（只读公开仓库即可，无需任何 scope） |
| `AI_API_KEY` | 否 | 空 | OpenAI 兼容接口的 Key（如 DeepSeek）。不配置则使用规则模板 |
| `AI_BASE_URL` | 否 | `https://api.deepseek.com/v1` | OpenAI 兼容接口地址 |
| `AI_MODEL` | 否 | `deepseek-chat` | 模型名 |
| `DATA_DIR` | 否 | `./data` | 报告持久化目录（JSON） |

> 部署到公网时**务必配置 `GITHUB_TOKEN`**：匿名 60 次/小时，演示时很容易被限流。

---

## 4. 扫描流程

```
解析 URL → 读取仓库元数据与最新 commit → 按 commit 下载 tarball（流式、限 80MB）
        → 安全解压（拒绝 .. / 绝对路径，解压总量限 300MB）
        → 遍历文件（最多 4000 个，单文件 1MB，跳过 node_modules/dist/二进制）
        → 依次执行 docs / deps / scripts / windows / paths / secrets / hygiene 规则
        → 汇总扣分 → 四维评分 → 生成建议（AI 或模板）→ 持久化报告
```

- 扫描任务进入内存队列，最多 2 个并发，其余排队；前端轮询进度。
- 单次扫描总时长上限 120 秒：下载、解压、遍历与规则读文件各阶段都会检查截止时间，超时返回 `SCAN_TIMEOUT` 并清理临时目录；单次 GitHub 请求超时 60 秒。
- 仓库代码**从不执行**，只做文本读取与正则匹配。

---

## 5. 评分模型

总分 100，四个维度；每个维度 = 满分 − 命中 finding 的 penalty 之和，维度内有封顶。

| 维度 | 满分 | 组成 |
| --- | --- | --- |
| 可运行性 | 30 | README 15 · 依赖清单 9 · 启动 / 构建脚本 6 |
| 跨平台 | 20 | Windows 专用脚本 10 · 硬编码绝对路径 10 |
| 安全合规 | 40 | 密钥与令牌 32 · 环境变量治理 8 |
| 工程规范 | 10 | .gitignore 3 · LICENSE 3 · CI 2 · 容器化 2 |

等级：**≥85 接入就绪 · 70–84 小修可接 · 50–69 需要整改 · <50 暂不建议接入**。

设计取舍：

- **可解释**：每个 penalty 都来自一条 finding，报告里能点开看到文件、行号、脱敏证据与建议。
- **封顶**：某个维度扣满即止，避免 10 个同类问题把整张评分表打成 0，失去区分度。
- **降噪**：文档 / 测试 / fixtures / testdata 目录中的密钥降级并降低扣分；占位符（`your_api_key`、`${VAR}`、`process.env.X`）不计入。
- **避免误伤库项目**：有入口文件且无应用框架的 JS 库、无 main 入口的 Go/Rust/Java/Python 库，不因「缺少 start」扣分，只给提示。

---

## 6. 检测规则一览

| 类别 | 规则 | 级别 / 扣分（未降级时） |
| --- | --- | --- |
| 文档 | README 缺失 / 无法读取 / 过短 | 高 15 / 中 8 / 中 4 |
| 文档 | 缺安装、启动、配置章节，缺可复制命令 | 中 3 / 高 4 / 低 2 / 中 3 |
| 依赖 | 无依赖清单 | 高 10 |
| 依赖 | package.json 语法错误 / 空依赖 | 中 5 / 低 2 |
| 依赖 | 缺少锁文件 | 低 2 |
| 启动 | 未发现启动命令（应用） | 高 8；疑似库 中 4；确认库 提示 0 |
| 启动 | 应用使用了框架 / TS 但没有 build | 中 3 |
| Windows | `.bat` / `.cmd` / `.ps1` / `.vbs` | 中 3 / 中 3 / 低 1 / 中 2 |
| 路径 | Windows 盘符、`/Users/`、`/home/` | 源码/配置高 2，文档/测试低 1 |
| 路径 | `/opt`、`/var`、`/srv`、`/data`、`/root` 等服务器路径 | 高 2 / 低 1 |
| 密钥 | 私钥文件头 | 严重 15（测试目录高 6，内容不展示） |
| 密钥 | OpenAI/Anthropic、AWS、腾讯云、GitHub、Stripe | 严重 12（合并去重） |
| 密钥 | 数据库连接串、Slack、Google API、Bearer、通用口令 | 高 8 / 6 / 6 / 6 / 6 |
| 密钥 | JWT | 中 2 |
| 密钥 | `.env` 已提交 | 高 12 |
| 规范 | 缺 .gitignore / LICENSE / CI / 容器化 | 3 / 3 / 2 / 2 |

同类命中会合并为一个 finding 并标记 `count`；单类最多展开 30 条，避免报告被刷屏。

---

## 7. 安全设计（为什么可以放心扫）

1. **不执行代码**：只读取文本，没有任何 `eval`、子进程或包安装。
2. **密钥不回传原文**：证据只保留首 4 位 + 末 2 位（如 `sk-p******yz`），私钥只显示文件头提示；用户名在路径证据中替换为 `***`。
3. **AI 请求做最小化**：发给 AI 的只有问题标题、类别、级别、扣分与建议方向的摘要，**不包含证据、文件内容、密钥片段**。
4. **路径穿越防护**：解压时拒绝 `..`、绝对路径、符号链接，限制解压总量与单文件大小，防止 zip-slip / 解压炸弹。
5. **限额与限流**：单 IP 每小时 10 次扫描请求；仓库 80MB / 解压 300MB / 4000 文件 / 单文件 1MB 上限；任务队列最多 2 并发。
6. **临时文件清理**：扫描结束（无论成功失败）删除临时目录；报告只保存脱敏结果。

---

## 8. 更新追踪设计（本题要求的「只做设计」部分）

> 当前实现是**每次扫描全量分析**。对 80MB 以内、4000 文件以内的仓库，全量扫描约 3–10 秒，成本可接受。下面是把 Repo Doctor 做成「持续监测」产品时的增量方案，尚未编码实现。

### 8.1 如何发现仓库更新

| 方式 | 做法 | 适用 |
| --- | --- | --- |
| 轮询（默认） | `GET /repos/{owner}/{repo}/commits?per_page=1` 取最新 commit SHA，与报告的 `commitSha` 比较；首次查询结果缓存 10 分钟 | 所有公开仓库，无需授权 |
| 条件请求 | 保存响应 `ETag`，下次带 `If-None-Match`；304 不消耗 GitHub 主限额 | 降低轮询成本 |
| Webhook（可选） | 对登记过的仓库配置 `push` 事件，校验 `X-Hub-Signature-256`，用 `X-GitHub-Delivery` 去重 | 高频更新、需要分钟级新鲜度 |
| 补偿对账 | 每 6 小时跑一次轮询，修复 webhook 丢失或重投 | 最终一致 |

报告页增加「检查更新」按钮：点一下只查最新 SHA（不触发扫描），显示「已落后 N 个提交」。

### 8.2 如何避免全量重算

核心是**以 Git blob SHA 为缓存键**：

1. 扫描时用 `GET /repos/{o}/{r}/git/trees/{sha}?recursive=1` 拿到整棵树的 `path + blob sha`。
2. 规则引擎的输入是「单个文件的内容 + 仓库级事实（根目录清单、README 是否存在等）」，因此可以把**单个文件的 findings 按 blob SHA 缓存**：`blobSha → Finding[]`。内容不变，结果必然不变。
3. 发现新 commit 后，用 `GET /repos/{o}/{r}/compare/{oldSha}...{newSha}` 得到变更文件列表：
   - `modified` / `added`：只对新 blob 跑规则；
   - `removed`：丢弃对应 findings；
   - `renamed`：blob SHA 不变则直接复用缓存（GitHub 的 compare 会给出 `previous_filename`）。
4. 仓库级事实（README、依赖清单、根目录脚本、`.gitignore`）在根目录树变化时重新计算；否则复用上次结果。
5. 评分不是缓存项，而是每次由 findings 现算——几毫秒，且保证与规则版本一致。
6. 缓存加 `engineVersion` 前缀；规则改动后自然失效，不担心旧结果污染。

对于「只有 3 个文件变化」的场景，工作量从 O(仓库) 降到 O(变更文件)。

### 8.3 报告如何标注 commit

每份报告持久化以下字段：

```json
{
  "repo": { "fullName": "expressjs/express", "commitSha": "43fca52...", "commitDate": "..." },
  "createdAt": "2026-11-27T...",
  "engineVersion": "1.0.0",
  "scanMode": "full"
}
```

- 报告页固定展示「报告基于 commit `7fd1a60`」，commit 可一键复制；
- 再次体检同一仓库时，首页历史记录展示「最新 / 落后 N 个提交」；
- 增量报告额外记录 `baseCommitSha`、`changedFiles`，并区分「新增问题 / 已修复 / 仍未修复」；
- 报告 URL 永久指向某一次扫描，不会被后续扫描覆盖。

### 8.4 失败与限流

| 场景 | 处理 |
| --- | --- |
| GitHub 403 / 429 限流 | 读取 `X-RateLimit-Reset`，前端显示「限流将于 xx:xx 恢复」；任务标记为可重试，不扣用户扫描次数 |
| 5xx / 网络超时 | 指数退避重试 2 次（1s、4s），仍失败则返回明确错误码 |
| 仓库过大 / 超时 | 返回 `REPO_TOO_LARGE` / `SCAN_TIMEOUT`，并提示可配置 token 或缩小范围 |
| 更新检查失败 | **保留上一次成功报告**，页面展示「数据可能不是最新，上次成功扫描于 …」的 stale 提示，而不是清空报告 |
| Webhook 丢失 | 6 小时补偿轮询兜底；投递按 delivery id 去重 |
| 服务重启 | 报告已落盘，可继续读取；队列任务丢失，前端提示重新发起 |

演进到多实例时，队列换 Redis + BullMQ、报告换 Postgres / 对象存储、缓存按 `repoId + blobSha` 分片即可，规则引擎无需改动。

---

## 9. API

成功响应直接返回资源对象；失败时返回 HTTP 4xx/5xx + `{ "code": "ERROR_CODE", "message": "可直接展示给用户的中文说明" }`。扫描发起类接口每个 IP 每小时最多 10 次，超限返回 429。

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/api/health` | 健康检查，返回版本、是否配置 AI / GitHub Token |
| POST | `/api/scan` | 入参 `{ "url": "https://github.com/owner/repo" }`，返回 202 + 任务 id |
| GET | `/api/scan/:id` | 轮询任务：`status` / `phase` / `progress` / `reportId` / `error` |
| GET | `/api/report/:id` | 获取完整报告（含 findings、维度、统计、建议） |
| GET | `/api/reports/recent?limit=12` | 最近报告摘要，用于首页 |

错误码：URL 解析 `INVALID_URL` / `EMPTY_URL` / `UNSUPPORTED_HOST`；仓库 `REPO_NOT_FOUND` / `PRIVATE_REPO` / `REF_NOT_FOUND` / `REPO_TOO_LARGE`；下载 `DOWNLOAD_TIMEOUT` / `DOWNLOAD_FAILED`；GitHub 限流与鉴权 `GITHUB_FORBIDDEN` / `GITHUB_AUTH` / `GITHUB_TIMEOUT` / `GITHUB_UNAVAILABLE` / `GITHUB_UNREACHABLE` / `GITHUB_ERROR`；扫描 `SCAN_TIMEOUT` / `TIMEOUT`；其他 `INTERNAL`。

```bash
curl -X POST http://localhost:8787/api/scan \
  -H 'Content-Type: application/json' \
  -d '{"url":"https://github.com/expressjs/express"}'
```

---

## 10. 部署

### Docker

```bash
docker build -t repo-doctor .
docker run -p 8787:8787 -e GITHUB_TOKEN=ghp_xxx repo-doctor
```

### Render（可选，免费层够用）

[![Deploy to Render](https://render.com/images/deploy-to-render-button.svg)](https://render.com/deploy?repo=https://github.com/JYJ-hub118/repo-doctor)

1. 新建 **Web Service**，选择本仓库，Runtime 选 **Docker**；
2. 环境变量：`GITHUB_TOKEN`（必填）、`AI_API_KEY`（可选）、`AI_BASE_URL`、`AI_MODEL`；
3. Health Check Path 填 `/api/health`；
4. 免费实例空闲后会休眠，首次访问需等待 30–60 秒冷启动。

仓库内提供了 `render.yaml`，可直接 Blueprint 部署。Railway / Fly.io 同理，暴露 `PORT` 即可。

> 报告持久化在容器本地 `data/`，免费平台重启会丢失历史报告（不影响单次体检与分享链接在实例存活期内使用）。生产化应换 Postgres / 对象存储，见第 8 节。

---

## 11. 已知限制

- **只支持 GitHub 公开仓库**（题目最低要求）；GitLab / Gitee 未接入。
- 匿名 GitHub API 限流 60 次/小时；未配置 `GITHUB_TOKEN` 时演示可能触发限流。
- 只扫描**当前快照**，不扫 Git 历史；历史中已删除的密钥只能通过 `.env` 的提示间接发现（专业场景建议接 gitleaks）。
- 规则以正则与文件特征为主：不做 AST / 调用链分析；高熵随机串检测未启用（误报率高）。
- 测试目录中的私钥 / 证书会**降级但保留**，因为仍需提醒确认是否为测试专用。
- 单实例内存队列与 JSON 存储，不适合水平扩容后的共享状态（演进方案见第 8 节）。
- 文件数超过 4000、单文件超过 1MB 会跳过，报告中有明确提示。

---

## 12. 目录结构

```
src/
  server/
    index.ts            # Fastify 入口、路由、限流、静态托管
    github.ts           # URL 解析、GitHub API、tarball 下载
    archive.ts          # 安全解压、文件遍历、内容缓存
    jobs.ts             # 扫描任务与并发队列
    ai.ts               # AI 建议（可降级为模板）
    store.ts            # 报告持久化
    scanner/
      index.ts          # 规则编排与评分入口
      context.ts        # 扫描上下文、finding 收集
      scoring.ts        # 四维评分
      rules/            # docs / deps / scripts / windows / paths / secrets / hygiene
    __tests__/          # 19 个单元 / 端到端测试
  web/
    pages/              # Home / ScanProgress / Report
    components/         # 评分环、雷达图、风险表、顶栏
    api.ts, router.ts   # 接口封装与 hash 路由
  shared/types.ts       # 前后端共享类型
docs/screenshots/       # 演示截图
Dockerfile, render.yaml
AI_USAGE.md             # AI 使用与核验记录（题目要求）
```

---

## 13. 关于 AI

本项目使用了 AI 编码助手，完整的工具、提示词、核验方式以及「AI 答错被纠正」的记录见 [AI_USAGE.md](AI_USAGE.md)。

## License

MIT
