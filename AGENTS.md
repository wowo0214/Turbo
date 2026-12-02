# Turbo

Node.js (pnpm) + Turbo monorepo. `apps/admin` (Next.js, Better Auth, Postgres) is the main app; lint/format/staged configs live in the root `vite.config.ts` (Vite+: `lint`, `fmt`, `staged` blocks).

## Development stage

- 开发阶段不做兼容：数据结构不兼容时直接删除旧数据（用户/账号数据除外），不写回填或兼容代码，上线前再处理。
- 涉及数据库变更（生成/应用迁移、写入种子数据）先向用户确认。

## Working principles

- 先读后改：改动前先阅读现有相关代码和逻辑，不凭印象改。
- 编码前先思考：说出你的假设；不确定就问，绝不猜测。
- 目标驱动：写第一行代码前，把模糊的指令转成可验证的成功标准，再朝它做。
- 简单优先：用最少的代码解决问题，不添加没人要求的抽象。
- 手术式修改：做最小的改动，完全解决问题；不碰与请求无关的代码，每一行改动都必须能追溯到请求的内容。
- 验证后再宣布完成：永远不要仅仅因为写了代码就假设它能正常工作。运行它、测试它，确认修复有效后才说完成；没验证到的部分要如实说明。
- 使用库或运行时官方文档的标准写法，不自创绕路；不确定标准写法是否可行时，先试再下结论。
- 需求涉及三方库时，先查库本身有没有现成实现（文档、类型定义、小脚本实测），能直接用就不要自行封装；封装只用于内部约定和业务代码。例：Redis 发布订阅，node-redis 已按频道管理多个回调，不需要自建订阅表。

## Code review standards

以下标准来自 `lib/chat/stream.ts` 的一轮 review（最终通过），写代码时先对照，再交给用户看。

- **入口一眼看懂：** 接口处理函数（`route.ts` 的 `GET`/`POST`）里只放"鉴权 → 校验 → 调用 → 返回"；出问题时第一个读的就是它，所以复杂逻辑用有名字的函数外提（闭包可以），不要塞在处理函数里。
- **封装不能比业务多：** 如果辅助变量、标志位、状态管理的代码比真正的业务还多，说明过度设计，推倒重写成最短形态。
- **命名要说出语义：** 动词和行为一致（整份重读并替换叫 `sync`，不叫 `send`；增量才叫推送）；不要 `done`、`end`、`stale`、`refreshing` 这类看不出含义的名字。
- **不留冗余：** 每个判断、参数、监听器都要能回答"不写会出什么问题"；答不出来就删。同一个判断散落多处（如到处 `if (closed)`）要收拢成一个来源，不要重复造状态（如已有 `role`，就不再加 `guest: boolean`）。
- **不过度防御：** 开发阶段不为每个边缘情况都加保护；已有机制能兜住的不重复做（如权限变更靠撤销会话，不在每次推送时复查）；明确接受的限制记入 `plans/TODO.md`，不写进代码。
- **用最直白的写法：** 能顺着读的 `await` 就不要用存 Promise 再 `.then` 的绕法；同步语句之间不会被打断，只有 `await` 处才需要检查状态。
- **注释一行，说"做什么"：** 不写长段落解释背景和理由，理由放对话或 PR 里。
- **对运行时行为有疑问，实测再定：** 例如"断开时触发哪个回调"，加临时日志（标记 `TEMP-LOG`）让用户测，测完立刻删掉，再据结果删冗余代码。
- **重构只跑 lint：** 行为不变的整理（改名、删冗余、改注释）不做页面测试，并说明行为未重新测试；修 bug、做新功能才实测。

## Commits and PRs

- 提交信息：`type(scope): Subject`（subject 首字母大写、不加句号），空行后写正文；改动较多时正文按主题分段（小标题 + `- ` 列表），说明做了什么和为什么；末尾加系统给出的 Co-Authored-By 行。
- 只有用户明确提出时才创建 PR；PR 标题与提交 subject 一致，目标分支 main。
- PR 描述先中文后英文，中间用 `---` 分隔，两段内容对应：
  - `## 标题`（取自 subject）→ 背景和问题（为什么要改）；
  - 「本 PR 的改进点如下：」编号列表（英文为 "This PR includes the following changes:"）；
  - 「注意：」（英文 "Notes:"）写部署、数据库迁移、遗留限制等需要读者知道的事项。
- 已合并分支不要继续使用，新工作从 main 开新分支。

## Database access

- 数据库访问使用 Prisma 8（`@/app/prisma/db` 的 `db.orm`），能用 ORM 就不要写原生 SQL；当前开发者经验有限，ORM 的类型检查更容易发现问题。
- 只有 ORM 确实表达不了时（例如多表 CTE、`SELECT ... FOR SHARE`、单语句原子写入）才用原生 SQL，并在旁边注明原因。
- 现有 `lib/chat/server.ts` 和 `lib/auth/auth.ts` 的 `pg` 连接池属于历史写法，改动到相关代码时再评估迁移到 ORM。

## HTTP responses

- 新写的接口响应统一用 `@repo/contract-http` 的 `R`（`R.ok` / `R.created` / `R.noContent` / `R.error` 等），不要直接 `new Response(null, { status })` 或 `Response.json`。参考 `app/api/users/[userId]/route.ts`。
- 流式响应（如 SSE）需要原生 `Response` 承载 `ReadableStream`，`R` 覆盖不了，这种情况才直接用 `Response`。
- 已有接口（如 `api/chat/route.ts`、`chatResponse`）还在用 `Response.json`，改到相关代码时再迁移，不要为此单独大改。

## Verify (apps/admin)

- `pnpm run lint`：`vp lint`（已开启 `typeAware` + `typeCheck`，规则和 TS 类型错误一起检查，不要再单独跑 `tsc`）；格式化直接 `pnpm run fmt`，不单独做格式检查。
- 配置在根目录 `vite.config.ts` 的 `lint` / `fmt` / `staged` 块，各项目脚本直接 `vp lint` / `vp fmt`（从当前目录向上找最近的 `vite.config.ts`），不在项目里放配置文件。需要覆盖时用根配置里的 `overrides`（Vite+ 不建议包级配置块）。
- `ignorePatterns` 相对配置文件所在目录解析，所以 base 必须放在仓库根目录，不能放进 packages。
- 全仓库统一用 Vite+ 内置的 Oxc（`vp lint` = Oxlint + 类型检查，`vp fmt` = Oxfmt），不使用 ESLint / Prettier，也不再单独安装 oxlint / oxfmt。pre-commit 钩子在 `.vite-hooks/pre-commit`（`vp staged`），保存即格式化的 Zed 配置在根目录 `.zed/settings.json`（已纳入 git）。

## Testing

- 开发服务由用户启动；浏览器调试使用用户本地已启动的服务和端口，不自行启动或重启 dev 服务。
- 浏览器调试统一使用 Google Chrome，不使用内置浏览器或其他浏览器。
- 调试结束后保留浏览器及调试标签页，方便继续调试；整个任务结束后由用户自行关闭。
- 不要把测试作为长期文件留在仓库里（e2e、vitest 等），除非用户明确要求。
- 需要验证时优先用浏览器临时测试，或写临时测试文件（放在 scratchpad，不放进仓库）。
- 只在修 bug 或做新功能时做页面级测试；纯代码风格调整、重命名、删除冗余代码只跑 lint，并说明行为没有重新测试。
- 一轮工作结束时，若产生了值得保留的测试，列出来问用户是否保留；用户没有选择保留的一律清理。

## Permissions (database-backed)

- 来源：`apps/admin/lib/permissions/catalog.ts`（权限码 + 角色默认授权）；`pnpm run permissions:sync`（在 apps/admin 下）把它同步到 `permission` / `role_permission`。
- 运行时只读库：`lib/permissions/server.ts` 的 `principalFor` / `requirePermission` / `requirePagePermission`。查不到即拒绝，admin 无绕过通道。
- 判断顺序：Better Auth Session → role_permission → 资源归属（如 conversation_member）。角色权限不能替代归属检查。
- 每个用户只有一个角色，在 `user.role`（text）；角色是包含关系（admin ⊃ user ⊃ guest），不支持多角色，也不做并集：注册为 `user`，匿名登录为 `guest`，`admin` 只由管理员授予。
- 新增页面、菜单或接口时：先在 catalog 加权限码和授权，菜单与页面/接口使用同一个码。

## Migrations

- 契约在 `apps/admin/app/prisma/contract.prisma`，迁移在 `app/prisma/migrations/app/`。新迁移必须以上一个迁移的终点快照为起点，避免分叉。

## Local development commands

- admin: `pnpm --filter admin dev` (port 3000).

## Repository skills

- Shared skills are in `.agents/skills/`; each skill retains its `SKILL.md` and supporting resources.
- 浏览器自动化使用项目依赖 `npx agent-browser`；先运行 `npx agent-browser skills get core` 读取用法，再按“读取快照 → 按 ref 操作 → 重新读取验证”的流程执行。演示使用 `--headed`，每项任务使用独立 `--session`，结束后保留浏览器。
