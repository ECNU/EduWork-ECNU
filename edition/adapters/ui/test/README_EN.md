# Headless acceptance for the school UI adapters

[中文](README.md)

This check loads the generated `ecnu-ui-layout` and `ecnu-ui-workspace` client artifacts in an isolated headless browser. It uses the official DSH 0.3.0-rc.5 SlotRegistry, React renderer, sidebar and relevant UI primitives. It opens no visible window and reads no user sign-in or browser profile. Host services, workspaces, sessions and school slot content are synthetic.

## Run

Generate the adapters according to the [parent guide](../README_EN.md) first. This test neither rebuilds nor changes those artifacts and does not install dependencies into the selected Runtime.

Run from the school repository root. Point `EDUWORK_TEST_RUNTIME` to an assembled `product/d` directory pinned to DSH 0.3.0-rc.5. Keep tool dependencies and evidence outside the repository; this example uses the system temporary directory:

```powershell
$toolsPath = Join-Path $env:TEMP 'eduwork-ui-adapter-check-tools'
npm install --prefix $toolsPath --save-exact --ignore-scripts --no-audit --no-fund @deepseek-ai/dsh-client-store@0.3.0-rc.5 esbuild@0.28.1 playwright-core@1.63.0 react@19.3.1 react-dom@19.3.1 clsx@2.1.1 zustand@4.5.7 immer@10.1.1 use-sync-external-store@1.6.0
$env:EDUWORK_UI_TEST_TOOLS = $toolsPath
$env:EDUWORK_TEST_RUNTIME = 'C:/path/to/product/d'
$env:EDUWORK_TEST_OUTPUT = Join-Path $env:TEMP ('eduwork-ui-adapter-check-' + (Get-Date -Format 'yyyyMMdd-HHmmss'))
node edition/adapters/ui/test/check-browser.mjs
```

The default is an installed Microsoft Edge, always launched with `headless: true`. Set `EDUWORK_TEST_BROWSER` to another installed Playwright browser channel, such as `chrome`, if needed. The script does not download browsers.

A successful run exits with code 0 and saves `result.json` plus wide, narrow, collapsed and bottom-scroll screenshots. The report includes the actual browser version, adapter SHA256 hashes, checks and scroll measurements. A failure saves `failure.json` and a screenshot. Browser contexts, temporary pages and the loopback HTTP server close at the end.

## Coverage

- The three additional slots, `main.top`, `sidebar.workspaces.content` and `sidebar.workspaces.group.actions`, each render once, with the correct workspace ID.
- The original main panel, official sidebar and local workspace/session remain rendered. Workspace collapse/expand and main-panel selection still work.
- Removing school content restores the original HOC children. Reinstallation produces no duplicates. The workspace plugin is removed and reinstalled twice while React stays mounted, retracting and restoring declarations and school contributions.
- Real Cordis `inject` dependencies drive layout teardown and reactivation. RC5 requires a root owner while React is mounted, so this check unmounts React before reinstalling the layout and renderer.
- Forty synthetic cloud rows overflow the official outer scrollport, which can reach the last row. The original workspace listArea uses `overflow: visible`, forms no second scroll container and does not scroll the document.
- Collapsing the sidebar removes the `outer` marker and cloud content; expanding restores them. The narrow frame has no horizontal document overflow. Browser and React console errors fail the check.

## Limits

`browser-fixture.tsx` supplies synthetic services and an absent Session scope and executes the generated bundle factories directly. It is not a complete product boot-loader test. Synthetic slot contributions stand in for the business announcement/cloud plugins; no real account or school endpoint is called.

These checks establish the school adapter's composition with the specified RC5 UI. They do not establish Electron native-window, desktop installation/update, real sign-in, upload/download or long-duration renewal acceptance. Screenshots document structure and regressions, not final product visual design.
