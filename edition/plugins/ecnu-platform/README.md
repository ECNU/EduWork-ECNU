# ChatECNU 平台入口

[English](README_EN.md)

为 EduWork 学校版提供有效期内的公告，以及复用 ChatECNU 网页的 Studio 工作台。工作台从右侧新标签页打开，复用右侧栏的拉宽、最大化和标签关闭；表单、任务和预览由网页提供。

公告过期后自动隐藏。关闭记录按账号和公告版本保存，更新后的公告可以重新显示。没有公告时不占用界面空间。

## 向学校上报故障

学校桌面版默认在「设置 → 关于 → 故障诊断」显示「上报学校」。填写问题、勾选同意并点击「确认上报」后，才生成诊断摘要并提交问题单。打开或取消弹窗不会上报。「导出诊断包」仍可独立使用。

摘要从本机诊断包中筛选版本信息、运行状态、有限的错误码和 HTTP 状态等，不附原始日志、配置正文、对话或文档。请勿在问题描述中填写密码等敏感信息。提交后显示问题单号，附件仍需学校检查。

如果客户端提供异常退出摘要，上报还会包含近期故障的时间、来源、运行阶段、退出码或信号、错误特征和可用的内存采样。采样可能早于故障发生，旧日志中的启动时间只表示本次启动。进程号、崩溃报告原文和内存转储不会随摘要上报。没有这份摘要的旧版仍可按原方式上报。

未确认提交时可手动重试，使用相同的描述、诊断摘要和提交标识。每个账号只保留一份待处理报告，最多十个账号，仅在本次运行的内存中保留，最长 24 小时。可放弃本机草稿，已提交到学校的内容不受影响。

## 启用

此插件为学校版的可选组件。需要学校 OIDC 插件提供 Host 专用的 `accountAuthorization` / `accountUserInfo` / `authorizedFetch`，以及桌面 `desktopServices.embedded`。公告条另需布局的 `main.top` 插槽；DSH 0.3.0-rc.5 未提供该槽，本地验证使用显式布局适配，不代表官方 SDK 已交付。

装配 ID 为 `ecnu-platform`，包名为 `@chatecnu-work/dsh-ecnu-platform`。组织和环境由配置指定，例如：

```json
{
  "profileID": "school",
  "origin": "https://chat.example.edu",
  "announcements": true,
  "applications": true,
  "diagnosticReports": true,
  "downloadOrigins": []
}
```

学校版将 `diagnosticReports` 设为 `true`。设为 `false` 可隐藏入口，升级会保留该选择。此功能依赖「关于」页的扩展位置、桌面诊断导出和同源 HTTPS 服务。提交需要学校账号已获得 `diagnostics.read` 和 `diagnostics.write` 权限，缺少权限时需重新登录授权。仅限本机用户提交，不提供 Agent 工具。

未配置 `origin` / `profileID` 时不连接服务。`applications: false` 可只启用公告。旧配置的空数组仍表示关闭工作台；旧非空数组仅视为开启，不再按其中的业务 ID 筛选。生产使用 HTTPS；本地测试 HTTP 必须显式设置 `allowInsecureDevelopment: true`。只有需要跨域下载时才配置确切的 HTTPS `downloadOrigins`。

公告使用已有 `worker.bootstrap.read`。Studio 目录使用当前学校登录查询 `GET /api/worker/v1/embed/studios`，不新增查询专用 scope。入口及可见性完全以服务端返回为准，客户端不按 `required_scopes` 再筛选、不内置业务 ID 或标题，也不展示缺权限的 Studio 占位入口。真实票据权限由服务端检查；需要调整学校 OAuth 授权时仍走原有学校登录。

目录中的名称、纯文本说明、相对入口及返回顺序均来自服务端；图标使用统一 Studio 图标。新增业务 ID 只要符合 `chatecnu.embed.v1` 及官方同源内嵌路径即可使用，无需客户端维护业务名单。登录、账号变化、回前台时刷新；成功结果完整替换，撤下的入口及其页面一并移除。响应只保存在当前账号的内存中，临时失败保留上次结果，401/403 清空，403 停止自动重试，退出/换账号立即清空。

## 行为边界

- 仅本机所有者 UI 可以使用工作台桥，不向 Agent 或远程协作用户提供操作工具。
- OAuth 凭据留在 Host / 安全存储中。网页仅接收绑定目标和挑战的一次性票据；页面就绪账号须与已验证的学校账号一致。
- 页面 `userid` 与 UserInfo 的 `preferred_username` 核对；读取 UserInfo 时先验证其 `sub` 与当前登录主体一致，并防止退出或换账号后的迟到结果被采用。OIDC `sub` 可以是 pairwise 标识，不能直接当作学工号。
- 工作台使用独立临时 Cookie / 存储，与普通浏览器和 Agent 浏览器隔离。收起侧栏、切换标签或聊天保留页面；关闭同一工作台的最后一个标签、退出账号或切换账号会清理。
- 打开时自动连接，短暂连接失败自动重试一次；仍失败才提供重试。缺少授权或账号不可用不会自动重试。网页内部的连接控制由网页提供，客户端不修改远程 DOM。
- 关闭工作台不会取消已经提交的云端任务。没有另外实现本地任务库，也不声称与 Agent 音乐工具共享历史。
- 页面下载使用桌面标准保存流程；外部网页链接交给系统浏览器。不会提供任意 URL、脚本执行或读取本地文件的网页接口。

## 开发验证

使用锁定的 DSH 0.3.0-rc.5 依赖运行 `node --test test/*.test.mjs`，使用项目准备的编译器运行 `tsdown`。界面检查入口为 `test/check-browser.mjs`，通过 `EDUWORK_TEST_RUNTIME`、`EDUWORK_UI_TEST_DEPS` 和 `EDUWORK_TEST_OUTPUT` 指定依赖及独立产物目录。测试使用合成材料。

实际环境仍须验收学校重新登录、票据消费、PDF / 音频上传预览下载、页面到期续期和注销。源码、合成测试通过、实际服务联调、发布桌面版本是不同状态。
