# Link

Link 是 M2PLab 的模型目录与图编辑器。页面和 HTTP 接口由同一个 Next.js 应用提供，UI 使用 Link 自己的 Ant Design 依赖。

- `app/exchange/page.tsx` 是 Link 页面入口。同级 `_components` 放模型目录、画布、组件库、面板和求解器，组件样式就近存放。
- `app/api/**/route.ts` 放 HTTP 接口。`lib/client` 放浏览器端请求代码。
- 图编辑器逻辑直接放在 `lib/graph`（图数据与布线）、`lib/interaction`（编辑交互）和 `lib/stencil`（组件库）。共享状态从根目录 `store` 进入。
- `lib/schemas` 定义模型、组件库和求解器的数据校验，并推导 TypeScript 类型。

## 本地运行

在 monorepo 根目录执行以下命令。

```powershell
pnpm install
pnpm --filter @repo/contract-http build
pnpm --filter @repo/link dev
```

入口为 [http://localhost:3005/exchange](http://localhost:3005/exchange)。在模型目录打开模型后，页面在同一个地址切换到编辑器。

```powershell
pnpm --filter @repo/link build
pnpm --filter @repo/link start
```

## 测试

Link 的测试用例统一放在 `__test__/`。Vitest 单测放在 `__test__/unit/`，TesterArmy 浏览器用例放在 `__test__/e2e/`。

先启动 Link 开发服务。下列命令在仓库根目录运行。首次使用框架自带的浏览器时，运行 `pnpm exec e2e-web install chromium`。

在 Zed 中点击用例标题左边的运行图标，选择「运行测试」即可用可见浏览器运行该条 E2E。自动布图用例通过 Link WebMCP 创建模板模块；若配置了外部 Chrome CDP 地址，启动该 Chrome 时需启用 `--enable-features=WebMCP`。

| 命令 | 用途 |
| --- | --- |
| `pnpm --filter @repo/link test` | 依次执行 Vitest 单测和不调用大模型的浏览器回归 |
| `pnpm --filter @repo/link test:unit` | 只跑单测 |
| `pnpm --filter @repo/link test:e2e` | 只跑浏览器回归 |
| `pnpm --filter @repo/link test:e2e:agent --agent nemotron,flint,beam` | 用三个模型分别执行同一条真实 AI 操作用例，关闭回放缓存。也可以只指定一个名称 |

复制根目录的 `.env.example` 到 `.env.local`，填写 `AI_GATEWAY_API_KEY`。默认 Agent 和 `vercel` 使用 `E2E_VERCEL_MODEL`，默认值为 `nvidia/nemotron-3.5-lightning-free`。指定 `nemotron`、`flint` 或 `beam` 可分别使用该模型、`recursive/flint-v1.1` 或 `reflection/beam-contributor`。建图评测可用 `LINK_EVAL_MODELS` 指定逗号分隔的模型完整 ID，未设置时沿用 `E2E_VERCEL_MODEL`。

AI 对比用例向每个模型提供相同的空模型目录，让它在真实 Link 表单填写含空格的名称，由测试代码检查字段值和校验提示。该用例使用表单语义信息；这三个模型支持文本和工具，需要识别画布截图时请改用同时支持图片输入和工具调用的模型。

浏览器回归的报告在 `apps/link/.e2e/report.json`，AI 对比报告在 `apps/link/.e2e/agents/report.json`。每类运行会更新自己的报告。失败时，终端列出的 `results/<用例>/trace.md` 包含异常步骤及断言信息。用 `pnpm --filter @repo/link test:e2e --last-failed` 重跑上次失败的回归用例。

### 失败回放与界面自动标红

在 Windows 上启动 Link 的 3005 服务，再从仓库根目录执行。用例从模型目录打开只读测试模型，在真实 X6 画布上对比 Gain 三角形。模型和组件库请求使用固定数据，无需数据库、仿真凭证或 AI 密钥。截图基线按操作系统分别保存，当前提供 Windows 基线。

1. 运行正常对比，终端应显示 `1 passed`。

   ```powershell
   pnpm --filter @repo/link test:e2e:visual
   ```

2. 将测试模型的三角形填充改为蓝色，使用独立目录保存这次故意失败的证据。

   ```powershell
   $env:LINK_E2E_VISUAL_DEMO = '1'
   try {
     pnpm exec e2e run apps/link/__test__/e2e/canvas-visual.e2e.ts --target link --output apps/link/.e2e/visual-demo
   } finally {
     Remove-Item Env:LINK_E2E_VISUAL_DEMO
   }
   ```

3. 在终端列出的 `trace.md` 查看失败步骤、录像时间、页面元素和浏览器日志。同目录的 `attempt-1/video/video.webm` 回放打开模型的过程。`attempt-1/screenshots/` 下的 `gain-expected.png`、`gain-actual.png`、`gain-diff.png` 分别显示基线、本次截图和红色差异，`001-failure.png` 显示失败时的完整页面。
4. 再运行第 1 步，确认恢复通过。只有确认设计改动要作为新基线时，才在正常模式下给第 1 步追加 `--update-snapshots`，一起审查生成的 PNG。

GitHub Actions 的 **Link visual regression** 在涉及 Link、共享包或测试配置的 PR 上运行该画布检查。同仓库可写 PR 会收到测试汇总评论，失败时可从评论进入该次运行下载 `link-visual` 产物。手动运行工作流并勾选 `demo` 可查看一次有意失败的产物，保留期为 7 天。

### LinkAgent 的 Explore 和 Docs

在 Turbo 根目录运行 `pnpm run opencode` 启动项目会话。Windows 默认使用已安装的 OpenCode 桌面版自带的 CLI，其他安装方式使用 PATH 中的 `opencode`。模型和登录信息由用户现有的 OpenCode 配置提供。

在 OpenCode 输入 `/link-explore 检查创建模型弹窗的标题和取消行为`，由 OpenCode 执行探索、读取报告、编写独立复验并区分已复现现象与待确认发现。仅运行探索可用以下命令，每次证据写入独立目录。模型默认沿用 E2E 配置，可设置 `LINK_EXPLORE_AGENT=vercel` 选择已配置的网关。

```powershell
pnpm --filter @repo/link test:e2e:explore --headed "检查打开创建模型弹窗后的标题和取消行为"
```

Docs 服务使用 3002 端口，可用 `pnpm --filter docs dev` 启动。打开 Turbo 根目录的 OpenCode，运行 `opencode mcp list` 可查看 `link_docs` 连接。向 Agent 提问“查 Link 文档，从 Simulink 导出的模型怎么打开？请引用章节。” 工具 `search_link_docs` 返回原文片段、页面标题和章节链接，默认取前三个不同章节；无命中返回空数组。远程 Docs 地址可在根目录 `opencode.json` 中修改。

## WebMCP

Link 在模型目录和编辑器中向浏览器注册当前页面可用的工具。Agent 可以在当前登录会话内读取模型、建图、修改连线和添加批注。[WebMCP 接口与验收示例](../../docs/content/docs/link/webmcp.mdx)

## 服务连接

组件库和模型通过同源的 `/api` 读写 Link PostgreSQL。把 `LINK_CATALOG_DATABASE_URL` 配置为 Link 数据库连接。编译与求解连接各自的 WebSocket 服务。

模型请求沿用 NCSLab 上下文提供的 `userId`。Next.js 对写入请求检查浏览器来源，用户身份校验仍依赖现有集成。

作为 iframe 嵌入 NCSLab 时，把可信父页面的 origin 配置到 `NEXT_PUBLIC_NCSLAB_PARENT_ORIGINS`，多个值用逗号分隔。如果反向代理传给 Link 的主机或协议与浏览器访问的地址不同，把浏览器使用的公开 origin 配置到 `LINK_WEB_URL`。配置示例见 [.env.example](.env.example)。

## 布线库依赖

Link 通过 `workspace:*` 引用 `packages/libavoid`。业务监听调用 `libavoid-js/x6`，由包内入口读取 X6 图层、计算路径并写回锚点和折点。浏览器与 Node 的 WASM 入口分别由包加载。

修改 WASM 绑定或 C++ 补丁时，按布线库 README 重建产物，并运行 `pnpm --filter libavoid-js run check` 校验。[布线库 README](../../packages/libavoid/README.md)
