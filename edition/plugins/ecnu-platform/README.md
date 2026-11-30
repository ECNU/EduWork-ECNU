# ChatECNU 平台公告

[English](README_EN.md)

显示当前学校账号可见、仍在有效期内的 ChatECNU 公告。没有公告时不占空间；关闭记录按账号和公告版本保存，更新后的公告可以重新显示。公告按纯文本呈现，不执行 HTML。

## 启用

这是可选源码插件，装配 ID 为 `ecnu-platform`，包名为 `@chatecnu-work/dsh-ecnu-platform`，尚未默认装配。

```json
{
  "profileID": "school",
  "origin": "https://chat.example.edu",
  "announcements": true
}
```

环境及学校登录由发行配置提供；未配置时不连接。生产要求 HTTPS，HTTP 仅在明确设置 `allowInsecureDevelopment: true` 时用于开发。复用学校 OIDC 的 Host-only `accountIdentity` 与 `authorizedFetch`，以当前学校登录读取固定公告路径及既有 `worker.bootstrap.read` 权限，不增加授权界面或 Agent 工具。

公告条需要布局的 `main.top` 插槽，DSH 0.2.2-rc.3 尚未提供；本插件在缺少插槽时不挂载公告。正式装配需先提供通用挂载点，不能把本地布局实验当作已发布 SDK。本 PR 不包含布局补丁。

## 行为与验证

读取按账号隔离并合并并发请求；使用服务端时间判断有效期，客户端持续隐藏过期公告。成功空响应清空旧公告，暂时失败仅保留当前账号仍有效的内存快照；退出和换号清空。关闭只保存本地偏好，不写云端。

使用锁定 RC3 依赖运行 `node --test test/*.test.mjs`；以准备好的 `tsdown` 编译客户端。`test/check-browser.mjs` 接受 `EDUWORK_TEST_RUNTIME`、`EDUWORK_UI_TEST_DEPS`、`EDUWORK_TEST_OUTPUT`，以独立无头浏览器验证公告交互。测试使用合成材料，实际服务及最终桌面发行需分别验收。
