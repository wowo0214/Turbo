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

## WebMCP

Link 在模型目录和编辑器中向浏览器注册当前页面可用的工具。Agent 可以在当前登录会话内读取模型、建图、修改连线和添加批注。[WebMCP 接口与验收示例](../../docs/content/docs/link/webmcp.mdx)

## 服务连接

组件库和模型通过同源的 `/api` 读写 Link PostgreSQL。把 `LINK_CATALOG_DATABASE_URL` 配置为 Link 数据库连接。编译与求解连接各自的 WebSocket 服务。

模型请求沿用 NCSLab 上下文提供的 `userId`。Next.js 对写入请求检查浏览器来源，用户身份校验仍依赖现有集成。

作为 iframe 嵌入 NCSLab 时，把可信父页面的 origin 配置到 `NEXT_PUBLIC_NCSLAB_PARENT_ORIGINS`，多个值用逗号分隔。如果反向代理传给 Link 的主机或协议与浏览器访问的地址不同，把浏览器使用的公开 origin 配置到 `LINK_WEB_URL`。配置示例见 [.env.example](.env.example)。

## 布线库依赖

Link 通过 `workspace:*` 引用 `packages/libavoid`。业务监听调用 `libavoid-js/x6`，由包内入口读取 X6 图层、计算路径并写回锚点和折点。浏览器与 Node 的 WASM 入口分别由包加载。

修改 WASM 绑定或 C++ 补丁时，按布线库 README 重建产物，并运行 `pnpm --filter libavoid-js run check` 校验。[布线库 README](../../packages/libavoid/README.md)
