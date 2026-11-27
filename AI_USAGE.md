# AI 使用说明（AI_USAGE）

> 题目要求：说明使用了哪些 AI 工具、如何核验输出，并至少给出 1 条「AI 回答错误但被我发现」的记录。以下内容按实际开发过程记录，不美化。

## 1. 使用了哪些 AI 工具

| 工具 | 用途 | 使用范围 |
| --- | --- | --- |
| **Claude Code**（Anthropic 官方 CLI / VS Code 扩展） | 主力编码助手：脚手架、规则引擎、Fastify 接口、React 页面、测试、文档草稿 | 本项目约 90% 的代码由它生成，我负责定需求、选技术栈、验收与纠错 |
| **Claude Code 内置联网工具**（WebSearch / WebFetch） | 查证 GitHub REST API 行为（tarball、commit、rate limit、compare） | 只用于查文档，不用于生成结论性代码 |
| **当前会话底层模型** | 环境标注为 `deepseek-v4-flash`（通过 Claude Code 接口调用） | 同上 |

没有使用 Cursor / Copilot / ChatGPT 等其他工具；没有把仓库代码或密钥提交给任何外部服务做训练或分析。

---

## 2. 我是怎么用 AI 的（关键提示词）

开发按「先对齐、再实现、后核验」推进，典型提示词如下（节选，非逐字）：

1. **需求与约束**
   > 48 小时内完成「Git 仓库接入体检」：输入公开 GitHub 仓库，检查 README / 依赖 / 启动脚本、Windows 专用脚本、硬编码路径、密钥泄露；输出评分和主要风险；必须能讲清更新追踪设计；交付 GitHub 仓库 + AI_USAGE.md。
   >
   > 约束：从零开始；Node + TypeScript 单体；项目放在 `D:\trae\repo-doctor`，不要写进其他项目目录。

2. **架构决策**
   > 不要用 GitHub contents API 逐文件拉取（匿名 60 次/小时会直接打爆），改用按 commit 的 tarball 下载；解压必须防 zip-slip 和解压炸弹。

3. **可解释性要求**
   > 每一分扣分都必须来自一条 finding，报告里能定位到文件和行号；证据必须脱敏，密钥原文不能出现在接口响应里。

4. **AI 的边界**
   > AI 只生成建议文案，不参与检测和评分；未配置 Key 或调用失败时必须回退到确定性模板。

5. **纠错型提示**（在看到真实扫描结果后）
   > gin 的 `testdata/certificate/key.pem` 被报成「严重」，这是测试证书，属于误报，测试目录要降级。
   >
   > express 是库，不是应用，不能因为缺 `start` 脚本扣 8 分。

---

## 3. 如何核验 AI 的输出

### 3.1 静态检查

- `npm run typecheck`（`tsc --noEmit`，strict）每轮改动后必须通过；
- `npm test`：19 个 Vitest 用例，覆盖 URL 解析、脱敏、占位符过滤、`.gitignore` 匹配、密钥 / 路径 / Windows 脚本检测、库项目误报、维度封顶与总分公式；
- `npm run build`：Vite + esbuild 产物构建通过，并检查 chunk 体积。

### 3.2 动态验证（不看代码，看行为）

- 用 `curl` 走完整 API：`POST /api/scan` → 轮询 `GET /api/scan/:id` → `GET /api/report/:id`；
- 真实扫描 3 个公开仓库：

| 仓库 | 预期 | 实际 |
| --- | --- | --- |
| `octocat/Hello-World` | 几乎空仓库，低分 | 60 分（可运行性 0 / 跨平台 20 / 安全 40 / 规范 0），11 条问题 |
| `expressjs/express` | 成熟库，高分且不应因「缺 start」重扣 | 90 分，`no-start` 降为中 4 分，报告注明「若是库可忽略」 |
| `gin-gonic/gin` | 成熟 Go 库，测试证书不应是「严重」 | 86 分，测试私钥降为高 6 分且只显示文件头 |

- 用无头 Chrome 截图核对首页、进度页、报告页的真实渲染（`docs/screenshots/`）；
- 手工验算评分：Hello-World 的 60 = 0 + 20 + 40 + 0，与维度明细一致；
- 抽查报告 JSON：确认 `evidence` 字段没有密钥原文，只有 `sk-p******yz` 形态或「内容不展示」提示。

### 3.3 安全核验

- 通读 `src/server/ai.ts`，确认发给 AI 的 payload 只含摘要字段（标题 / 类别 / 级别 / 扣分 / 建议方向），不含 evidence、文件内容；
- 解压逻辑单测外，人工检查 `archive.ts` 对 `..`、绝对路径的过滤与总量上限；
- 确认扫描过程没有 `child_process`、`eval`、动态 `require`，仓库代码从未被执行。

---

## 4. AI 答错但被发现的记录

### 记录 1：把「维度分」当成「维度内某一项的分」（被单元测试抓到）

- **AI 的错误结论**：在写「密钥扣分封顶」测试时，AI 断言 8 条严重密钥会让 `security.earned === 0`。
- **实际情况**：安全维度 = 密钥与令牌 32 分 + 环境变量治理 8 分。密钥项扣满只让第一项归零，环境变量项仍有 8 分，所以 `security.earned === 8`、`security.score === 20`。
- **怎么发现**：跑 `npm test`，断言失败，实际值 8。
- **怎么修**：把断言改为检查 `security.items[0].earned === 0` 且 `security.earned === 8`；**代码行为是正确的，改的是测试**。
- **防回归**：测试里保留注释说明两段分值来源，避免下次再凭直觉写断言。

### 记录 2：把「库」当「应用」扣分（被真实仓库扫描抓到）

- **AI 的错误设计**：第一版 `scripts.ts` 只要 `package.json` 没有 `start` 就扣 8 分、没有 `build` 就扣 3 分。
- **为什么错**：GitHub 上大量仓库是可复用库 / CLI。`expressjs/express` 没有 `start` 是正常的，按应用扣分属于误报；同理没有 `main`/`exports` 的库也不该被强行要求 build。
- **怎么发现**：真实扫描 express，报告给出「未发现启动脚本」高危 −8 和「缺少构建脚本」−3，与常识不符。
- **怎么修**：
  - 识别 `private` / 应用框架依赖（next、express、vite 等）/ `main`、`exports`、`bin`；
  - Go / Rust / Java / Python 增加入口探测（`main.go`、`cmd/*/main.go`、`src/main.rs`、Spring Boot 插件、`main.py`）；
  - 确认是库 → 只给 0 分提示；疑似库但无入口 → 降为中 4 分并写明「可忽略」。
- **防回归**：新增测试「可复用库缺少 start / build 不会被扣分」。

### 记录 3：测试证书被当成真实泄露（被真实仓库扫描抓到）

- **AI 的错误规则**：密钥降级目录只写了 `docs|examples|fixtures|tests|spec`，漏了 `testdata`。
- **结果**：`gin-gonic/gin` 的 `testdata/certificate/key.pem` 被判「严重私钥泄露」−15，整仓分数被压低。
- **怎么发现**：扫描 gin 后逐条看 findings，发现命中的是测试证书。
- **怎么修**：把 `testdata` / `test-data` / `test_data` 加入容忍目录；测试证书降为「高」−6，仍然保留提示（需要人工确认是否仅为测试用途），证据只显示文件头。
- **防回归**：在密钥规则中固定「文档 / 测试目录降级」的行为，并由端到端用例覆盖。

### 记录 4：Vite 分包配置写错（被构建输出抓到）

- **AI 的错误写法**：用对象形式的 `manualChunks` 同时声明 react / antd / echarts，结果生成 0 字节的 `react` chunk，echarts 仍是 1MB 整包。
- **怎么发现**：`npm run build` 输出里出现 `Generated an empty chunk: "react"`，且 charts 体积 1053KB。
- **怎么修**：改为函数式 `manualChunks` 按 `node_modules` 路径归类；雷达图改为 `echarts/core` + 按需注册 `RadarChart` / `TooltipComponent` / `SVGRenderer`。最终 charts 465KB，react 145KB，构建无警告。

---

## 5. 哪些是 AI 做的，哪些是我做的

| 环节 | 负责方 |
| --- | --- |
| 技术栈与范围决策（Node/TS 单体、tarball 方案、AI 只做建议） | 我 |
| 需求拆解、验收标准、评分维度权重 | 我定框架，AI 提实现方案 |
| 代码实现、规则细节、页面样式、测试与文档草稿 | AI（Claude Code） |
| 真实仓库试跑、判断「这是不是误报」、要求修正 | 我 |
| 最终交付前的构建、截图、部署与仓库提交 | 我与 AI 共同完成 |

---

## 6. 可复现的核验命令

```bash
npm install
npm run typecheck
npm test
npm run build
npm start
# 另开终端
curl -X POST http://localhost:8787/api/scan -H 'Content-Type: application/json' \
  -d '{"url":"https://github.com/gin-gonic/gin"}'
# 用返回的 id 轮询 /api/scan/:id，完成后查看 /api/report/:id
```
