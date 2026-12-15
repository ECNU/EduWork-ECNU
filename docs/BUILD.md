# ECNU 发行构建与协作

[返回项目首页](../README.md)

本仓只维护 `edition/` 下的机构发行配置、服务适配器、品牌资源和集成测试。公共身份与资源协议、文件工具、Studio、预览、图像与云端 TTS 适配、本机语音和构建逻辑由公版或独立组件维护，不在这里复制一套。

学校版默认采用红色配色，并复用锁定公版的红色应用图标（Windows ICO、macOS ICNS 和窗口／托盘 PNG），不另存一份学校图标。用户主动保存的蓝色或红色界面偏好继续保留；应用图标始终使用统一的红色。品牌资源说明见公版 `assets/eduwork/README.md`。

## 教程与引导

桌面菜单「应用 → 使用教程」从[学校官网](https://developer.ecnu.edu.cn/eduwork/guide.html)加载正文，网址由[发行配置](../edition/distribution.json)里 `eduwork-user-guide` 的 `config.guideUrl` 指定。官网更新后，用户下次打开面板即可阅读。面板也提供随包的公版快速入门。首次启动引导在本机运行，`config.copy` 按语言和步骤覆盖学校用语，其余文案继承公版。

## 锁定公共核心

[core.lock.json](../core.lock.json) 锁定公版的精确提交与源码文件集合。CI 检出该提交并调用共用构建流程，不跟随 `main`，也不从相邻开发工作区装配。新导出的公版提交必须先推送，托管 CI 才能获取；仅保存在本机的快照不能被远端 CI 读取。

## 桌面源码候选

macOS 的学校 Developer ID 凭据可先通过独立的[签名与公证验收](MACOS-SIGNING.md)工作流检查；该工作流的合成测试程序不作为桌面候选或发布附件。

桌面构建使用 `core.lock.json` 锁定的公版，以及公版 `config/desktop-build.json` 指定的 DSH 与编译依赖锁。学校 `edition/desktop-build.json` 声明平台签名配置目录和机构验证脚本，工作流不复制公版构建实现。

构建与发布使用 Node.js 24.22.1，与公版随包运行时一致。旧的 Windows 单平台 PowerShell 发布工作流已退役；请使用下面的三平台候选及独立发布流程。

运行 **Build ECNU desktop release candidates**，设置与公版基线匹配的版本、`platform=both`、`publish=false`，并提供已确认的发布说明；仅开发测试时改用下文的 `development=true`。版本决定更新渠道：`X.Y.Z` 为 stable；Alpha、Beta、RC 和日期 dev 版本为预发布。两者默认开启软件更新，由用户在设置中选择是否开启及接收渠道；关闭软件更新不影响签名配置更新。学校签名配置首次启动验证始终启用。常规升级只更新核心锁与装配配置，不新增工作流模式。

实际装配和桌面检查继续调用公版脚本；机构工作流另用实际装配的 Runtime 验证校内插件，测试使用合成账号和本机 HTTP 服务。Windows 原始构建产生 `windows-unsigned`，经学校[硬件签名流程](WINDOWS-SIGNING.md)两轮签名及重新验收后才产生 `windows-release`。独立发布任务同时接收原构建和最终签名运行 ID，直接从 CI 核验并上传三平台现有产物。构建入口的 `publish` 必须保持 `false`。学校登录与媒体服务仍需真机验收，签名配置首次启动检查始终启用。

学校候选从 `edition/desktop-skills-v1/` 选择配置与技能源。仅在两个平台、两条渠道都完成部署和验收后分发客户端。`edition/desktop-020/` 保留旧源声明供迁移比对。迁移只接受可信来源与原公钥，旧配置专用源的默认关闭值会一次性转为开启；旧格式无法区分手工写入的同一关闭值。新源上手工关闭后继续保留选择。软件更新源不随此次迁移改变。

配置兼容声明按实际字段与客户端 API 范围维护，普通配置省略精确的 `requires.dsh`，能力列表只包含接入配置确实需要的插件或包。上游 rc 版本变化而配置接口未变时，复用原配置；不要把内核构建版本或全部已安装插件当成启动前提。若只修正兼容声明，提高并签署清单修订号，配置正文和组件修订号保持原样，同时验证旧、新客户端的首次加载与离线重启。`core.lock.json`、安装包哈希、签名和防倒退检查继续保留。

0.4.0 默认使用 stable 渠道，用户明确保存的 development 选择继续保留。原生包的签名与公证状态以构建回执为准。

### 准备学校 Skills 更新

用经校验的学校桌面包及其锁定公版生成完整的发行方技能快照。快照会替代发行目录，所以要保留共享资料、辅助脚本、学校音乐技能和校历指南。个人与工作区技能不进入快照。插件动态提供的技能继续由插件管理。

以下命令在学校仓库执行。私有输出目录要在仓库外，且事先不存在。Windows 使用解压后的应用根目录和其中的 `resources/product`，Mac 使用 `.app` 和其中的 `Contents/Resources/product`。兼容条件应包含所需工具能力与客户端版本范围。首发须分别核对 Windows、Mac 双架构的技能文件和能力。

```sh
node edition/release/prepare-skills-snapshot.mjs --app <应用目录> --core <公版目录> --output <快照目录> --requires <技能兼容条件.json> --revision <技能修订号>
node edition/release/prepare-content-plan.mjs --core <公版目录> --product <产品目录> --platform windows --channel development --revision <清单修订号> --migration --snapshot <快照目录> --output <私有计划目录>
```

- 首次迁移使用 `--migration`。从同平台同渠道的旧源验签并保留原配置、配置修订和校历；新清单应尚不存在。规划新源时，Windows 和 macOS 的 stable、development 都要覆盖，不能把开发渠道配置复制给稳定渠道。
- 后续只改配置时，把 `--migration --snapshot <快照目录>` 换成 `--configuration-plan <配置计划.json>`。输入沿用公版格式，指定本次清单及配置修订，只含配置组件。工具复用当前渠道已验签的全部在线技能，包含随包目录以外的文件。未指定校历时沿用当前校历。
- 后续更新技能时，准备快照可重复用 `--skill <技能目录>` 提供新版。生成计划时去掉 `--migration`，用可重复的 `--replace <目录名>` 明确被替换的目录。只替换这些完整目录，其他文件从已验签的线上快照保留。校历指南在缓存内通过相对路径引用。
- 清单修订须跨两渠道递增，组件变更也须递增相应修订。不能用旧组件覆盖另一个渠道已经接收的新版。两个组件有关联改动时，须准备共同的完整计划、核对依赖并一起验收。

准备命令不会签名或上传。核对私有目录的 `bootstrap.json` 和 `plan.json` 后，按公版 `docs/CONTENT_UPDATES.md` 使用 `scripts/create-content-update.mjs` 在发行环境生成签名清单、内容包和离线包。部署前复核线上基线，先上传不可变内容，再切换对应清单。验证全新安装、旧版迁入、离线导入、成功后断网重启、启动失败回退和手工关闭行为。首次迁入需要可用的新源或相应签名离线包，原源应保留给旧客户端。

```sh
node edition/release/verify-skills-feed.mjs --core <公版目录> --product <产品目录> --migration
```

在首次切换前，用上述命令比对两个平台及两条渠道的原配置、校历、完整技能目录和逐文件内容。后续候选不带 `--migration`，允许技能独立演进，仍检查签名、兼容性、各渠道修订关系和资源完整性。检查失败时不得分发指向该源的新客户端。

## 可选校园能力

学校发行复用公版已发布的消息编辑与自动审批插件。自动审批服务随包启用，并在权限菜单中提供「自动审批」模式，复用学校登录和决策模型；只有用户选择该模式时才审查请求，不替换已有会话的权限选择。该模式保持 `workspace-write + ask`，服务不可用或无法判断时仍由用户确认。用户明确关闭插件或服务的设置继续优先。

发行包默认加载账户只读查询、回答反馈、云端会话与项目、公告和 Studio 插件，学校登录后按服务配置和账户资格显示对应功能，无需用户另行开启底层插件。云端会话与积分共用账户查询服务，因此该服务随界面一并加载；账户查询 Skill 仍通过既有 `eduwork-skill-settings.defaultDisabled` 默认关闭。用户在原生插件管理器中明确保存的启停选择，以及显式保存的技能设置（包括旧的空数组）继续保留。升级只更新发行默认值，不覆盖个人选择。原账号、配额与搜索继续使用已有配置。

参数见 `edition/desktop/configuration-options.json` 和各插件说明。用户配置的 `plugins` 对象只提供参数，不改变插件激活状态；激活偏好由原生插件管理器保存。云端会话和积分依赖同账户的 `ecnu-aiconsole` 插件；学校默认配置提供 `points` 的账户与服务地址。新增功能不修改已有登录的授权范围；缺少权限时按接口结果提示不可用。服务地址、账号和模型标识由学校配置提供。

隔离测试需要独立的数据目录和配置文件；切换环境时须同时核对已有音乐、搜索、读图、心跳及媒体配置。关闭软件更新不会关闭配置更新，隔离环境还需明确关闭 `contentUpdates.configuration` 和 `contentUpdates.skills`，避免发行配置覆盖测试环境。

## npm 基线的本机装配

先将公版检出到独立目录，准备 Windows、PowerShell 7、Node.js 24 及公版 CI 指定的 Go。在本仓根目录执行：

```powershell
$CoreRoot = (Resolve-Path ../EduWork).Path
git -C $CoreRoot checkout (Get-Content core.lock.json -Raw | ConvertFrom-Json).commit
& "$CoreRoot/scripts/ci-eduwork-web.ps1" -CoreRoot $CoreRoot -EditionRoot . -DistributionConfig edition/distribution.json -Version (Get-Content core.lock.json -Raw | ConvertFrom-Json).version
```

默认调用公版 npm 装配链：DSH 和独立插件使用精确已发布版本，并校验 SHA-256/SRI；本仓只增加机构配置、服务插件和资源。缺失 npm 依赖时不回退到未发布开发包。官方桌面 Host 在当前基线没有 npm 包，按公版锁定源码构建。

此命令生成本机 Web 验证产物，不是完整桌面安装包。公共脚本、缓存模式和原生资源要求见锁定公版中的 `docs/BUILD.md`。完整 Electron 测试包使用公版 [BUILD.md](https://github.com/ecnu/EduWork/blob/main/docs/BUILD.md#从-web-到桌面) 的机构命令，复用 CI 配方自动准备锁定资源；它只产出本地测试包。分阶段调试见公版 `dsh-electron/README.md`，不覆盖为开发快照。两种 Windows 桌面壳共用功能实现。

机构示例和模型策略测试位于本仓，读取公共核心实现，不在公版测试中依赖学校文件。可在本仓执行：

```powershell
$env:EDUWORK_CORE_ROOT = $CoreRoot
node --test edition/test/enterprise-config.test.mjs
```

GitHub 常规桌面 Release 聚焦 Electron。临时客户端、Go/Wails 过渡包和旧版本升级演练由维护者本地完成，不在本仓复制构建代码，也不增加临时双壳 CI 矩阵。旧 ECNU 用户的升级仍须通过本地实包验收，并沿用原兼容分发渠道；现有 Wails 功能候选不能直接当作过渡包下发。

Mac 贡献者先在公共核心完成路径、资源和签名适配，再由学校发行复用同一构建。按锁定公版的 `docs/MACOS.md` 验收真机；没有通过 Mac 验收，不能宣称已有 Mac 发行支持。

## 私有仓库与 CI

仓库私有时，推荐使用专用只读部署密钥。本仓自带的 `GITHUB_TOKEN` 不能读取另一个私有仓。

1. 为这一条 CI 连接生成独立 SSH 密钥，不复用个人登录密钥。
2. 在 EduWork 的 Settings → Deploy keys 添加公钥，不勾选写入权限。
3. 在 EduWork-ECNU 的 Settings → Secrets and variables → Actions 添加 `EDUWORK_CORE_SSH_KEY`，内容为对应私钥。
4. 工作流使用该密钥检出锁定提交，`persist-credentials: false` 避免将凭据留在检出的 Git 配置中。密钥只允许读取 EduWork，不授予写权限或其他私有仓权限。

已有细粒度只读令牌的部署，也可使用 `EDUWORK_CORE_READ_TOKEN`，范围仅限 EduWork 的 Contents: Read。两者任选一种；不要把个人广权限令牌放进 CI。配置方法参见 [GitHub 部署密钥说明](https://docs.github.com/en/authentication/connecting-to-github-with-ssh/managing-deploy-keys)。

组织允许私有 Fork 时，Read 协作者可以通过私有 Fork 提交 PR。Fork PR 不接收这个 secret，因此跨私有仓构建会跳过；维护者审阅后在可信分支或本机运行。不要向外部 PR 暴露仓库凭据，也不使用真实学校账号运行公开 PR 检查。

当前两仓均为公开仓库，PR 验证工作流直接通过只读 `GITHUB_TOKEN` 检出锁定的公共核心，不依赖 `EDUWORK_CORE_PUBLIC` 变量，也不使用跨仓 secret。外部 Fork 的构建仍须遵守维护者审批设置，不使用学校账号。日常开发构建仅保留 CI 产物；发布工作流须由维护者显式触发，不改变仓库可见性。

## 发行

两版使用同一产品版本，版本、升级和共同发行要求以锁定公版的 `docs/RELEASE.md` 为准。历史数据导入、Windows 下载进度、GitHub 来源适配与安装功能已进入共用核心；每个新包仍须验收实际升级，代码签名另行推进。

旧 ChatECNU Work 用户先通过原更新渠道进入 Go 过渡包，再迁移到更高版本的 Electron。第二跳要求 `wails-host-v1` 契约，并从过渡版实际数据目录导入。当前 CI 的开发包和公测包均写入该契约；维护者必须验收具体 ZIP 的兼容性，不能将 Electron 直接下发给未支持该契约的 0.2 更新器。该过渡在本地制作和管理，不要求 GitHub 提供临时 Go Release。

公版使用 GitHub Releases；学校发行可增加机构分发渠道。程序文件必须来自 CI，不为学校渠道重新编译。学校配置通过签名内容源下发；程序 ZIP 保持 CI 原包不变，学校更新清单使用 CI 原包的实际大小和 SHA-256。依赖沿用各自许可证，共享组件沿用公版第三方声明和装配记录。

更新源部署与 GitHub 接入要求见锁定公版的 `docs/UPDATES.md`。OSS 是可选托管方式，其他静态 HTTPS 服务也可使用；学校仓只维护自己的渠道与发行配置，更新器和 GitHub 来源适配均归公版。当前 CI 的开发包和公测包均含包内更新契约；公测和获批开发 Release 均生成 `update-windows-amd64.json`。普通开发构建只保留 artifact，推送 GitHub 开发渠道仍需获批发布 prerelease 及配套清单。学校静态更新清单以 CI 原包的实际哈希和大小生成。配置学校登录的公版仍走公版更新，不因机构名称切换到 ECNU 包。

## Electron 开发候选与发行

候选构建失败时，学校工作流将隔离 CI 首启的固定诊断文件写入验证 artifact 的 `failure-diagnostics/`：GUI 回执、失败界面状态、stdout/stderr，以及 `desktop-start.json`、`startup-error.log`、`desktop-host.log`。仅当 GUI 回执确认失败且为 `launch-only` 时保留该次截图；CI 不登录真实账号。文本复用锁定公版的诊断脱敏，再过滤敏感环境变量值和私钥块；单份文本最多 128 KiB（日志取尾部完整行，超过 4096 字符的单行省略），截图最多 2 MiB，收集文件合计最多 3 MiB，另附小型 `collection.json` 清单。缺失、超限或路径检查拒绝的文件在清单中标注，不遍历或复制配置、凭据、会话及用户目录。该收集不改变 20 秒 UI 等待、学校配置首次加载验证和签名、发布门禁；原构建失败仍须查明原因。

GitHub 桌面发行使用 CI 产物。先合并已审核的源码、证书策略和已确认的发布说明，在 `main` 运行 `Build ECNU desktop release candidates`，设置 `platform=both`、`publish=false`、`release_notes=docs/releases/<version>.md` 和 `notes_approved=true`。候选工作流只构建 Windows x64、macOS arm64、macOS x64 并验收，不自动发布；Windows 的 `windows-unsigned` 不能进入发布入口。原构建成功后，在同一提交按 [Windows 硬件签名指南](WINDOWS-SIGNING.md) 完成内层、Setup 两轮签名及最终验收，得到 `windows-release`。

运行 `Publish ECNU desktop candidate` 时，同时填写成功原构建的 `source_run_id`、最终签名运行的 `windows_signing_run_id`、相同版本、已确认的说明路径及 `notes_approved=true`。先以 `publish=false` 验证，获得发布授权后，在 `main` 以同一对运行 ID 设置 `publish=true`。学校[发布脚本](../edition/release/windows-signing/publish.mjs)复用锁定公版的校验模块，检查三平台回执、macOS 15 兼容验收、完整签名来源链与文件哈希，再直接上传已有 CI 文件。上传失败复用同一最终 artifact 重试，不重新打包或从本机转传。预发布不设 Latest，正式版标记 Latest；发布 GitHub Release 不自动部署 OSS 或修改配置源。只有远端附件、标签和适用的 Latest 状态核对完成，才算发布完成。

`Build ECNU desktop release candidates` 工作流复用锁定公版的 Node `pinned-source` 构建入口，在 Windows x64、macOS arm64 和 macOS x64 上分别构建同版本候选，保留学校签名配置首次加载验证。默认 `publish=false`，仅生成供验收的 artifact；正式候选也必须提供已确认的 `docs/releases/<version>.md` 并设置 `notes_approved=true`。不需要发布说明的开发测试使用 `development=true` 和 `X.Y.Z-dev.YYYYMMDD.N` 版本号，不填写发布说明、不批准或发布 Release。维护者下载产物完成学校配置与登录验收后，由 CI 发布原包到 GitHub；部署 OSS 须另行授权，两处 ZIP 的 SHA-256 必须一致。Mac 支持 macOS 15+ 的 Apple Silicon 与 Intel。两种架构复用公版目标选择器，在 macOS 26、Xcode 26.6 环境原生构建，并将同一 ZIP 送到相应架构的 macOS 15 runner 验收。基础候选带 ad-hoc 签名，对外提供的签名 DMG 另经学校 Developer ID 签名、Apple 公证和装订。常规 Mac 包使用公版 Sparkle 更新实现，用户确认后下载、替换和重启。`edition/desktop/mac-updates.json` 固定 Mac 双渠道和 Ed25519 公钥；Intel 通过 `feedsByArch.x64` 使用独立的 `releases/macos/x64/` 更新目录，Apple Silicon 保持原地址。候选构建不会上传或更新这些 OSS 清单。私钥留在仓库外，按公版 [Mac 更新指南](https://github.com/ECNU/EduWork/blob/main/docs/MACOS_UPDATES.md) 对 CI 原包生成签名 appcast。不得把 Windows 更新包配置到 Mac 渠道。旧 Mac 客户端首次仍需手动替换到支持 Sparkle 的包。

本地分发与验收直接下载 GitHub CI 的 ZIP，校验 SHA-256 后即可使用。`edition/desktop/configuration-policy.json` 声明发行方管理配置，引导文件内置软件与内容更新源、验签公钥（0.4.0 使用 `edition/desktop-020/publisher-bootstrap.json` 及其 macOS 对应文件）；不包含实际 Client ID、模型目录或个人凭据。默认配置的机构列表为空，首次启动下载签名学校配置。无需在 Windows 本机重新装配，也无需为 Mac 另做配置 PKG。完整格式见公版 [首次启动获取配置](https://github.com/ecnu/EduWork/blob/main/docs/PUBLISHER_BOOTSTRAP.md)。

校历和节假日随学校签名配置发布。给现有计划的 `configuration` 增加 `"academicCalendars": ["calendar/2026-2027.json"]`，文件路径相对于该计划。使用带此支持的公版签发脚本；新学年可与当前学年并列，首项为默认。配置修订与学年修订的规则见[学校校历插件](../edition/plugins/ecnu-calendar/README.md)。

学校通过公版 `scripts/create-content-update.mjs` 在私有发行目录生成签名配置与 Skills 包。先上传不可变内容包并验证，再更新对应渠道的 `latest.json`，最后开放应用下载。首次发布前，确保每个支持的渠道均有兼容程序版本、DSH、插件能力和平台的内容清单；仅支持 Windows 的内容包不能作为 Mac 的首次配置。必须验证新用户完整登录流程、断网重启、旧用户配置迁移和失败回退，不能仅凭旧安装能启动就认定新安装可用。

学校 OSS 提供与 GitHub CI 字节一致的应用 ZIP。更新清单采用该原包的 SHA-256 与大小。OSS 发布另按[增量更新分发](OSS_UPDATES.md)比较已发布原包，生成并验收 Windows/Sparkle 差分；正式版与开发版都可使用，保留完整包回退。GitHub 的桌面构建和 Release 不因此改变。0.4.0 公测包默认使用 stable 渠道，用户明确保存的 development 选择继续保留；旧版本默认渠道随升级迁移。旧 Go 过渡渠道仍单独维护。

旧版 Token 授权客户端使用独立的平台配置源：Windows 使用 `content-updates/token-v1/windows`，macOS 使用 `content-updates/token-v1/macos`。Mac 的 `publisher-bootstrap.darwin.json` 在首次启动时优先于通用引导文件；Mac 程序升级由 Sparkle 渠道管理，不访问 Windows 程序更新清单。两个平台的配置与 Skills 修订号、兼容性和发布时间独立管理。旧客户端继续使用原配置源；不要将新的授权配置覆盖到旧源，仅提高最低客户端版本仍会使旧安装包首次启动无法获得兼容配置。程序包只携带对应源地址与验签公钥。

Windows 生效配置为安装目录的 `config/eduwork.jsonc`；Mac 为 `~/Library/Application Support/eduwork-chatecnu-electron/config/eduwork.jsonc`。配置可以直接编辑，重启生效；签名更新保留手工修改，只保留 `data/configuration/eduwork.previous.jsonc` 一份回退备份。旧版实际生效的配置会迁入该入口，成功启动后清理未修改的旧入口。应用不修改 `.app`、个人模型、登录凭据和历史。全新安装无法下载时可以重试或导入签名离线包。参见公版[配置文件](https://github.com/ecnu/EduWork/blob/main/docs/CONFIGURATION.md)。
