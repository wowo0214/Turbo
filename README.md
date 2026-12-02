# Turbo

| 目录 | 用途 | 本地端口 |
| --- | --- | --- |
| `apps/admin` | 管理平台、认证和 Agent 会话接口 | 3000 |
| `apps/link` | 图形化建模编辑器 | 3005 |
| `apps/collection` | 数据采集应用的 Go 模块 | 尚无服务入口 |
| `docs` | 项目文档和博客 | 3002 |

Node.js 工作区使用 pnpm 和 Turborepo。在根目录运行 `pnpm install --frozen-lockfile` 安装依赖，运行 `pnpm build` 构建应用及其共享包。

各应用的启动方式见 [Admin](apps/admin/README.md)、[Link](apps/link/README.md) 和 [Docs](docs/README.md)。Collection 的模块信息见 [Collection 文档](docs/content/docs/collection/index.mdx)。
