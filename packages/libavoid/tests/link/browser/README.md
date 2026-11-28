# Routing browser regression

Run from the m2p-libavoid repository:

```powershell
pnpm install --frozen-lockfile
$env:LINK_PROJECT_ROOT = 'C:/Users/wowo0/Desktop/antvX6'
npm run test:link:browser
```

See [../README.md](../README.md) for setup and all test commands.

The browser runner starts an isolated Vite server on a free loopback port and
closes it afterward. On Windows it uses installed Microsoft Edge in headless
mode. On Linux/macOS first install Chromium with `pnpm exec playwright install chromium`.
To test an already running dev server, set `ROUTING_TEST_URL` to its origin.

`routing-fixture.ts` uses the actual X6 model, History/Selection/Transform/Clipboard,
production pointer tools, routing event listeners and browser WASM. It does not
mock routing. Mouse drags, CDP touch events and zoomed drags test coordinate
conversion. Service tests cover preview cancellation/commit, copy/reload,
multi-level branches, batch connection, subsystem merge and explicit formatting.
Undo assertions wait for the asynchronous routing queue to drain.

The fixture is served only when directly requested in development; the normal
application entry and production build do not import it.
