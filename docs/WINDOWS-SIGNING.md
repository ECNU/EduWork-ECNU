# Windows 硬件签名与候选交付

[返回构建指南](BUILD.md)

本流程仅适用于 `ECNU/EduWork-ECNU`。应用仍由 `core.lock.json` 锁定的公共核心构建；学校仓负责签名策略、两轮分离签名和交付门禁，不要求公共仓安装学校证书或持有私钥。

## 输入与产物

- [证书策略](../edition/windows-signing.json) 只包含公开证书、固定发布者、指纹和时间戳地址。证书轮换须修改策略并重新审查候选。
- [Setup 工具锁](../edition/release/windows-signing/tools.lock.json) 单独固定支持 Authenticode 尾部证书表的解压器源码。它仅用于 Setup，业务核心、运行时、启动器和更新器仍来自 `core.lock.json`。
- 从 `0.5.0-dev.20261226.1` 起，Windows 复用 Electron 内置的 Node.js。公版源码构建的 `resources/runtime/EduWork-Browser.exe` 纳入自有程序内层签名，`resources/runtime/bin/node.cmd` 由文件清单校验。旧版独立的 `resources/runtime/node.exe` 退出本轮原生文件清单。
- 正式候选须通过源码快照、依赖、原始桌面启动和学校签名配置首次加载。签名结束后对实际解压的包再次执行首次启动、原生运行时及清单校验。
- 原始 CI 产物名为 `windows-unsigned`，保留原构建回执；它不能进入学校发布入口。只有最后一轮签名验收通过才产生 `windows-release`。
- 第三方原生文件按 DOS/PE 文件头识别 Windows PE 后检查原有签名；随依赖附带的 Mach-O/ELF 不调用 Authenticode。损坏或截断的 PE 仍拒绝，所有非自有文件继续参与完整 manifest 哈希比对，不重签第三方文件。
- 最终包含全量 ZIP、Setup ZIP、版本化 `EduWork-ECNU-<version>-windows-x64-setup.exe`、对应 SHA256、签名来源回执及从已发布旧版本生成的差分。更新器仍使用原全量 ZIP 和差分协议。

### Windows 双包发行

从 `0.4.16-dev.20261215.1` 起，基础版本至少为 `0.4.16`、日期自 2026 年 12 月 15 日起的规范 `X.Y.Z-dev.YYYYMMDD.N` 发行候选同时准备便携版和标准安装版。保留 12 月 13 日两次双包试点的校验方式。从正式版 0.4.16 起也提供双包。0.4.15 及以前的正式版维持便携版签名目标。

- 可签名候选使用已批准的说明和对应版号，工作流参数为 `development=false`、`publish=false`。单纯的测试构建不进入这条签名流程。
- 同一提交应验收两种包。便携更新保留 ZIP 和可用差分，安装版另验安装器、`.blockmap` 和更新清单。正式版默认使用稳定渠道，生成 `latest.yml`。开发预览版生成 `dev.yml`。两组更新清单均需独立核验和投送。
- 默认保留便携升级和同版自愿切换。某一版本获准直升且安装器已支持迁移确认后，可在[准备 OSS 清单](OSS_UPDATES.md#便携版升级到标准安装版)时单独启用。两种策略使用同一组已签名原包。

## 操作顺序

1. 合并审核过的源码、证书策略和已确认发布说明。在 main 运行 **Build ECNU desktop release candidates**，选择 `platform=both`、`publish=false`。记录运行 ID 和精确提交。同一轮次的 `policy` 和 `Build (windows)` 成功后，核对 Windows 原包与验收报告，即可在 Mac 构建和验收期间开始 Windows 签名。发布预检、草稿和公开发布仍要求整轮成功，包含 macOS 15 双架构验收。若重新构建导致 Windows 原包标识变化，请重新核验并签名。
2. 在相同提交运行 **Sign ECNU Windows candidates**，`stage=inner-request`，填写原构建的 `source_run_id`。托管机从经 GitHub artifact SHA256 验证的原包生成 自有程序、核准的未签名原生依赖和本次适用的安装组件的 `/dg` 请求，不接触私钥。
3. 下载 `windows-signing-request`，核对仓库、版本、提交、原构建、请求运行及请求 SHA256。维护者在接有 USB Key 的本机运行下面的脚本，重新校验实际 PE 内容与 CMS 摘要后执行 `/ds`。脚本默认只下载 `windows-signing-files` 中的签名目标，不下载整个程序目录。
4. 同一提交运行 `stage=outer-request`，`source_run_id` 不变，`parent_run_id` 为内层请求运行，`response_json` 填本机输出的公开签名 JSON。超过 32 项时按编号依次运行 `response-part` 回传各分片，核对成功后提交 `{"kind":"eduwork-windows-signature-parts","runs":["第一组运行 ID","第二组运行 ID"]}`，按实际组数列全，运行 ID 使用字符串。托管机执行 `/di`、SHA-256 时间戳及完整验签，再重算 manifest/全量 ZIP，用独立锁定的工具构建 Setup 并生成第二轮请求。
5. 本机按相同检查签署 Setup 请求；运行 `stage=finalize`，父运行改为第二轮请求。托管机回填并验签 Setup，实际解压、逐一复核内层签名、逐文件比对未签名目标，重新首启并生成差分。最终 ZIP 直接来自该运行，不在本机重新装配。
6. 在 main 运行 **Publish ECNU desktop candidate**，同时提供原始 `source_run_id` 和最终 `windows_signing_run_id`，先令 `publish=false` 验证三平台及完整来源链。获得发布授权后在 main 以同一对 ID 设置 `publish=true`。发布器直接上传现有 CI 文件，不重建或从维护者电脑转传。

本机命令（PowerShell，路径和运行 ID 替换为已核对值）：

```powershell
$env:EDUWORK_CORE_ROOT = 'C:/path/to/pinned-public-core'
# GITHUB_TOKEN 由本机凭据入口提供，只需仓库及 Actions 读取权限；不要写入脚本或回执。
node edition/release/windows-signing/sign-request.mjs `
  --request C:/signing/request/request.json `
  --output C:/signing/unique-new-response-directory `
  --repository ECNU/EduWork-ECNU `
  --edition-commit <40位学校提交> --core-commit <40位核心提交> `
  --source-run <原构建ID> --request-run <本轮请求ID> `
  --request-sha256 <请求哈希> --policy-sha256 <策略哈希> --version <版本>
```

请求哈希为 `SHA256(JSON.stringify(request))`，策略哈希为 `SHA256(JSON.stringify(policy))`，不是带缩进 JSON 文件的原始字节哈希。请求生成运行的日志会打印请求哈希。所有字段必须与审核过的运行一致；不能只根据外来摘要调用 Key。可通过 `--payload-root` 复用已下载且逐项哈希一致的签名目标。

PIN 由 SafeNet 提供程序处理，脚本不接受 PIN、PFX 密码或私钥。GitHub 只接收公开证书和公开签名值。SignTool 必须具有有效微软签名。保留第三方原厂有效签名，仅在核准的列表及输入哈希一致时补签未签名依赖。

每轮请求由一次 SignTool 调用处理，是否要求 PIN 由硬件提供程序决定。内层签完并组装后才能签外层。取消后请保留旧输出目录，沿用同一份请求、审批参数和原件，指定新的空路径作为 `--output`，追加 `--resume-from <上次输出目录>`。程序会重新核对来源、全部待签文件及摘要，验证已有签名后只补签缺失项。不同请求或损坏的记录会被拒绝。

## 门禁与重试

原始构建、内层请求、Setup 请求和最终回填是四个不同运行，必须位于同一学校提交；每层记录 artifact ID、字节数、传输 ZIP SHA256、请求与回复。回复须包含完整且唯一的目标，RSA 签名须与请求中的证书和摘要匹配。跨仓库、跨版本、跨提交或跨阶段回复都会拒绝。

`/dg` 可能规范化未签 PE 的证书区域，因此请求同时记录原始哈希和规范化后哈希。本机重新生成摘要时只操作独立副本；最终回填使用托管机的同一组字节。打包器只读检查已签更新器的权限清单，并验证操作前后哈希一致。

失败保留 Actions 日志和 artifact；不要用本机验收包替代正式产物。签名回复可复用于同一请求的回填重试；换请求、提交或输入后必须重新核对。新的运行 ID 不能冒充旧请求 ID。发布失败优先使用同一最终 artifact 重试，已有不同字节的 Release 附件拒绝覆盖；已有公开 Release 必须附件、标签和稳定版 Latest 全部匹配。

发布器修复后可验证和发布较早的同一候选：发布器必须使用当前 main，候选构建必须来自 main 且为发布器提交的祖先；两者的核心锁、Setup 工具锁、签名策略和批准说明必须逐字节一致。回执分别记录 `publisherCommit` / `publisherRun` 与候选 `editionCommit` / `sourceRun`；包、签名链、标签及更新清单仍绑定候选提交。`publish=false` 也执行同样的来源门禁。

artifact 先核对传输字节数和 SHA256，再有界读取中央目录并流式解包，支持超过 2 GiB 的文件及 ZIP64。解包拒绝路径别名、重复项、链接/设备、重叠范围、目录与文件冲突，逐项检查实际输出大小和 CRC，并限制目录元数据与总解压体积；失败会删除本次独占创建的文件，不覆盖既有文件。

GitHub、程序 OSS 和官网指针的上线授权分别处理。OSS 若提供额外 EXE，必须复制 GitHub 同一版本的字节并校验 SHA256。文件名固定或可下载不等于 SmartScreen 信誉通过，发布者签名也不取消权限提示。

## 验证

```powershell
$env:EDUWORK_CORE_ROOT = 'C:/path/to/pinned-public-core'
node --test edition/test/windows-signing.test.mjs edition/test/windows-signing-artifact.test.mjs edition/test/windows-signing-publication.test.mjs
```

单元测试使用临时合成证书，不调用硬件 Key。维护者可额外设置 `EDUWORK_SIGNED_UPDATER_FIXTURE` 为已签更新器副本，执行真实 PE 的打包只读验证；CI 最终签名流程会对真实完整包执行同一检查。不要将单元测试或本机小样视为正式候选验收。

参考：[Microsoft SignTool](https://learn.microsoft.com/en-us/windows/win32/seccrypto/signtool)、[GitHub Actions artifact API](https://docs.github.com/en/rest/actions/artifacts)。
