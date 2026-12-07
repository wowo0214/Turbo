---
description: 探索 Link 流程或 PR 变更，独立复验并交付缺陷证据
---

探索目标：$ARGUMENTS

从 Turbo 仓库根目录运行：
- 指定目标探索：`pnpm --filter @repo/link test:e2e:explore "<探索目标>"`（默认最多 3 步，不传目标则探索全局；需要有头窗口时加 `--headed`）
- 仅探索当前分支相对 `origin/main` 的变更：`pnpm --filter @repo/link test:e2e:explore:pr`（默认最多 2 步）

读取 `apps/link/.e2e/explore/report.json`（或 `explore-pr/report.json`）中的 `run.explore`、运行步数与 `findings`；模型、登录或环境失败单列为环境问题。

对每条需要复验的候选问题，在 `apps/link/.e2e/explore/repro-<编号>.e2e.ts` 编写带确定性断言的独立复现用例，仅在该复验子进程设置 `LINK_E2E_REPRO=1` 运行：
`pnpm exec e2e run apps/link/.e2e/explore/repro-<编号>.e2e.ts --target link --trace on --video on --output apps/link/.e2e/explore/repro-<编号>-result`

仅当同一业务断言因同一问题失败时报告“已复现”；否则标为“待复验”并保留原因，最后交付复现步骤、断言结果与 Trace/录屏路径。
