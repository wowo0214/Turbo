# Link 消费端集成测试

路由相关测试、测试页面和运行器都由本仓库维护。Link 不包含这些文件，也不需要 Playwright。

在本仓库执行：

```powershell
pnpm install --frozen-lockfile
$env:LINK_PROJECT_ROOT = 'C:/Users/wowo0/Desktop/antvX6'
npm run test:all
```

`LINK_PROJECT_ROOT` 指向待验证的 Link 工作区（须先安装其业务依赖）；省略时默认使用本仓库旁边的 `antvX6`。
测试不复制业务实现，通过别名读取指定 Link 的真实代码及其安装的 libavoid 包。
这一依赖仅用于测试消费端集成，不影响库的原生测试、打包或 Link 的安装构建。

- `npm test`：原生 WASM 测试，不依赖 Link。
- `npm run test:link`：路由调度、路径几何、vertices 工具单测。
- `npm run test:link:browser`：实际 X6 浏览器拖动、触控、撤销、分支、插入等用例。
- `npm run test:all`：依次执行以上三组。

Windows 使用已安装的 Microsoft Edge；其他系统先运行 `pnpm exec playwright install chromium`。
浏览器测试自动启动并关闭隔离 Vite 服务，不需要启动 Link 开发服务器。
