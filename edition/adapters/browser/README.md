# 学校浏览器设置绑定

[English](README_EN.md)

保留学校原有的 `ecnu-browser` 和 `ecnu-browser-use` 实例、配置路径及开关偏好。浏览器实现继续复用锁定公版的 `@eduwork/dsh-browser-upstream`；本目录只把前端设置绑定指向 `ecnu-browser`，让宽度设置与实际启用的实例一致。

`overlay/` 是供既有产品装配器合并的局部覆盖，**不是独立插件包**。文件集合严格限定为原始 `package.json` 和修改一个常量的 `lib/sidebar-client.js`。装配器保留公版 Host 和 `src/client.ts`，随后自动编译客户端，读入这一 helper。不替换 npm 原包、不修改公版源码，不迁移用户配置。

```sh
node edition/adapters/browser/build.mjs --core /path/to/pinned-core
node edition/adapters/browser/build.mjs --core /path/to/pinned-core --check
```

输入由 `upstream-lock.json` 固定，锚点必须恰好出现一次。公版更新时重新审查输入；不得直接更新哈希绕过检查。学校产品测试检查覆盖文件集合、实际客户端绑定及未修改的 Host 文件。桌面验收还需验证设置行、宽度切换、页面缩放和已有页面状态。
