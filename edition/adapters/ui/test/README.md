# 学校 UI 适配的无头验收

[English](README_EN.md)

此验收在独立的无头浏览器中加载已经生成的 `ecnu-ui-layout`、`ecnu-ui-workspace` 客户端产物，使用官方 DSH 0.3.0-rc.5 的 SlotRegistry、React renderer、侧栏及相关 UI 原语。不会打开可见窗口或读取用户登录、用户浏览器配置；Host、工作区、会话和学校槽位内容均为合成数据。

## 运行

先按[上层说明](../README.md)生成适配产物。测试不会重建或改写这些产物，也不会安装依赖到所选 Runtime。

从学校仓根目录运行。将 `EDUWORK_TEST_RUNTIME` 指向已经装配、锁定为 DSH 0.3.0-rc.5 的 `product/d` 目录。工具依赖和证据输出应位于仓库之外；示例使用系统临时目录：

```powershell
$toolsPath = Join-Path $env:TEMP 'eduwork-ui-adapter-check-tools'
npm install --prefix $toolsPath --save-exact --ignore-scripts --no-audit --no-fund @deepseek-ai/dsh-client-store@0.3.0-rc.5 esbuild@0.28.1 playwright-core@1.63.0 react@19.3.1 react-dom@19.3.1 clsx@2.1.1 zustand@4.5.7 immer@10.1.1 use-sync-external-store@1.6.0
$env:EDUWORK_UI_TEST_TOOLS = $toolsPath
$env:EDUWORK_TEST_RUNTIME = 'C:/path/to/product/d'
$env:EDUWORK_TEST_OUTPUT = Join-Path $env:TEMP ('eduwork-ui-adapter-check-' + (Get-Date -Format 'yyyyMMdd-HHmmss'))
node edition/adapters/ui/test/check-browser.mjs
```

默认使用本机已安装的 Microsoft Edge，始终以 `headless: true` 启动。可通过 `EDUWORK_TEST_BROWSER` 选择 Playwright 支持的其他已安装浏览器 channel，例如 `chrome`。本脚本不下载浏览器。

成功时退出码为 0，输出目录包含 `result.json` 和宽屏、窄屏、收起、滚动到底的截图；结果记录实际浏览器版本、适配产物 SHA256、检查项及滚动测量。失败时保留 `failure.json` 和截图。浏览器 Context、临时页面及 loopback HTTP 服务在结束时关闭。

## 检查内容

- 三个新增槽位 `main.top`、`sidebar.workspaces.content`、`sidebar.workspaces.group.actions` 实际渲染各一次，工作区 ID 正确传入。
- 原有主面板、官方侧栏和本地工作区/会话仍可渲染；工作区折叠/展开与主面板切换继续可用。
- 卸载学校内容后，HOC 恢复原始 children；重新安装无重复。工作区插件在已挂载界面中卸载、重装两次，声明及学校内容随生命周期回收、恢复。
- 使用真实 Cordis `inject` 依赖验证布局卸载的级联清理与重装。RC5 不允许 React 已挂载时缺失 root owner，因此该项先卸载 React，再重装布局及 renderer。
- 40 条合成云内容造成溢出时，官方外层 scrollport 可以滚动到底；原工作区 listArea 使用 `overflow: visible`，不形成第二滚动容器，文档自身不滚动。
- 收起侧栏时撤下 `outer` 标记和云内容，展开后恢复；窄屏无横向文档溢出。浏览器页面及 React 控制台不得出现错误。

## 边界

`browser-fixture.tsx` 提供合成服务与空 Session scope，直接执行已生成 bundle 的模块工厂；这不是完整产品启动加载器测试。业务公告/云端插件由合成槽位贡献代替，未调用真实账户或学校接口。

这些结果证明学校适配与指定 RC5 UI 的组合行为，不代表 Electron 原生窗口、桌面安装/更新、真实登录、上传下载或长时间续期已经通过验收。截图用于结构与回归核对，不作为产品最终视觉稿。
