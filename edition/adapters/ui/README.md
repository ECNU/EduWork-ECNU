# 学校界面薄适配

[English](README_EN.md)

保留 DSH 0.3.0-rc.5 的布局、工作区、快捷键与会话行为，只在学校装配中补充以下位置：

- 主区域顶部的 `main.top`，供有效期内的公告使用。
- 工作区浏览器的 `sidebar.workspaces.content`，供本地工作区下方的云端导航使用。
- 工作区行的 `sidebar.workspaces.group.actions`，供项目绑定标识使用。
- 云端导航启用时共用外层滚动区域，收起侧栏时保留原行为。

实现差异集中在 `patches.mjs`。从锁定的官方 npm 源码生成两个独立学校包，包名为 `@chatecnu-work/dsh-ecnu-ui-layout` 和 `@chatecnu-work/dsh-ecnu-ui-workspace`。学校装配停用原有两个 UI 入口；官方 npm 文件、公版源码及其锁文件不变。适配层不包含学校服务地址、权限判定、登录或业务数据。

## 构建与检查

在本目录运行 `npm ci --ignore-scripts`，然后执行：

```sh
node build.mjs --runtime /path/to/pinned-runtime
node build.mjs --runtime /path/to/pinned-runtime --check
```

Runtime 必须是锁定的官方 0.3.0-rc.5 npm 装配。所有消费的源文件和编译器版本都有校验，源文件或锚点变化时构建失败；不能直接把新 DSH 版本当作兼容。生成文件放在 `edition/plugins/ecnu-ui-*`，正常产品装配直接使用这些经过检查的产物。

未来 DSH 提供等价的正式接入位置后，移除本目录、两个学校包及对应装配条目。适配不会向公版增加接口，也不会替换 npm 原包。

工作区插件复用官方 Host 的导航配置，保持最近会话数量与界面同步。此目录还锁定云端会话阅读器的 Markdown 解析依赖，并将 JSZip 的浏览器兼容构建与许可文件复制到学校诊断插件。诊断包在本地生成，无需依赖其他插件的私有目录。
