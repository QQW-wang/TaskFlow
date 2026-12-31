# TaskFlow 项目交接

## 接手摘要

- **项目**　[QQW-wang/TaskFlow](https://github.com/QQW-wang/TaskFlow)。当前工作树为 **4.0 双端发行候选 RC2**，尚未推送。当前分支 `feature/android-standalone` 仍指向 `75ad622`（2.3.1）。2.4 已推送至 `release/v2.4`，2.5 和 2.6 已合并推送至 [release/v2.6](https://github.com/QQW-wang/TaskFlow/tree/release/v2.6)。请保留现有工作树及新增文件。
- **构建产物**　dist/TaskFlow-4.0-RC2.zip 包含 Windows Setup、原 4.0 APK、中文安装说明、[离线真机验收清单](docs/device-check.html)及校验值。单独文件见 dist/TaskFlow-4.0.0-RC2-Setup.exe、dist/TaskFlow-Mobile-4.0.apk、dist/TaskFlow-4.0-RC2-SHA256.txt 和 dist/TaskFlow-4.0-RC2-source.zip。RC1 保留。
- **核心目标**　手机独立管理任务，即使电脑关机也能从已授权的 QQ 系统通知中识别任务。当前采用本地规则，暂不接入大模型。
- **当前进度**　已修复 Windows 迁入库异常时的启动问题和更新失败时的暂存文件残留。手机沿用 4.0 版本码 24，不需要重复安装。详见[安装与更新](docs/windows.md)。
- **下一步**　按[离线清单](docs/device-check.html)先验证 01 至 05。需实测 Windows 正常向导、快捷方式及系统卸载，跨品牌安卓覆盖升级、锁屏、重启、通知监听及真实 Wi-Fi。Windows 安装器未签名。未获得公开发布授权。

## 4.0 RC2 本地交接

2026-12-27。RC1 的迁入库丢失、空白和损坏见 [TF-011](KNOWN_ISSUES.md#tf-011)。RC2 已在隔离目录确认三种故障下取消和返回的行为。Windows 新安装、3.12 与 RC1 升级、3.11 脚本版迁移四组通过。模拟快捷方式冲突后保留旧程序和数据，无旧暂存目录。直接升级与重装后的项目、子任务、日程、提醒和专注关联逐项相同。已回归原账号重配和两轮回环交换。没有修改 Windows 实际注册表、桌面或个人数据。

pytest 39 项、旧 2.4 与 2.6 同步专项 1 项、前端 46 项通过。临时 PostgreSQL 并发、安卓 Java 和 SQLite、120 条模拟通知、APK 页面和桌面 Edge 通过。23 个旧包同签名，17 个完整预检通过，另 6 个早期版本提示权限差异，见[安卓说明](docs/android.md)。清单离线测试覆盖 320、390、1280 像素，无外部请求。未测试实体设备、真实网络或真实系统安装流程。未发布、推送或合并。

## 4.0 本地交接

2026-12-27，电脑 4.0.0、Android 4.0 版本码 24。原签名、包名、权限和升级预检通过，数据库结构未变。pytest 39 项、前端 46 项、APK 内页面、Java 与 SQLite、桌面 Edge 冒烟全部通过。windows/accept.mjs 的 --fresh、默认和 --migration-only 三组通过。Windows 隔离安装验证内置 Python、限制 PATH、首启页面拦截外部请求、端口冲突、单实例、持久化、进程重启、恢复、0005 到 0006、3.12 到 4.0、卸载重装。3.11 合成旧脚本账号通过回环 TLS 和安卓 Java 存储模拟配对，双方离线修改后迁入、原账号登录、旧凭据无效、重配和同步两轮均通过，原库逐字节一致。见 [TF-010](KNOWN_ISSUES.md#tf-010)。浏览器未保存计时无法随 SQLite 迁移。隔离路径不写用户真实桌面和注册表，未验收其他 PC、系统重启、默认安装向导、真机或真实局域网。Windows 安装器未签名，可能出现 SmartScreen 提示。

源码检查点为 dist/TaskFlow-4.0-source.zip，仅包含源码、构建说明、测试和文档。不含数据库、个人配置、签名、依赖和成品。未在实际用户环境安装，未发布、推送或合并。

## 3.12 本地交接

2026-12-26 构建。Android versionCode 23 与 3.11 同签名。pytest 39、前端 46、手机 Java 与 SQLite、APK 页面和电脑 Edge 测试通过。12 月 27 日修复验收脚本的 [TF-009](KNOWN_ISSUES.md#tf-009) 后原 EXE 重跑通过。隔离路径验证首启、恢复、端口冲突、单实例、0005 到 0006 迁移、快照、重启、卸载重装及 TLS 回环同步。未测试真实桌面注册、其他 PC、实体手机和实际网络。3.12 的普通备份不继承同步身份。

源码检查点为 dist/TaskFlow-3.12-source.zip，仅包含源码、构建说明、测试和文档。不含数据库、个人配置、签名、依赖和成品。未在实际用户环境安装，未发布、推送或合并。

## 3.11 本地交接

安卓 versionCode 22，电脑 API 3.11.0，与 3.10 同签名，权限和存储结构保持不变。pytest 39 项、前端 46 项、两端构建、升级预检、Java 与 SQLite、APK 页面和电脑 Edge 回归通过。覆盖跨年、非法时间、歧义、取消保留输入和电脑端确认保存。未在真实设备或真实局域网验收。

源码检查点为 dist/TaskFlow-3.11-source.zip。仅含项目源码、文档和测试，不含个人配置、签名、数据库、依赖和构建产物。未安装、发布、推送或合并。

## 3.10 本地交接

安卓 versionCode 21，电脑 API 3.10.0，3.9 同签名，未增加权限、网络或数据库字段。pytest 39 项、前端 42 项、两端生产构建、签名预检、APK 页面与电脑 Edge 通过。JVM 使用临时 SQLite、120 条虚构通知与混合批次，覆盖名单、空正文、断开、超时、撤权和旧统计隔离。诊断只保留计数。未验证真实设备、QQ 实际投递或真实局域网，[TF-001](KNOWN_ISSUES.md#tf-001) 和 [TF-002](KNOWN_ISSUES.md#tf-002) 仍待真机。

源码检查点为 dist/TaskFlow-3.10-source.zip。仅含项目源码、文档和测试，不含个人配置、签名、数据库、依赖和构建产物。未安装、发布、推送或合并。

## 3.9 本地交接

安卓 versionCode 20、电脑 API 3.9.0，3.8 同签名，未新增权限或数据库字段。见 [TF-008](KNOWN_ISSUES.md#tf-008)。pytest 39 项，前端 42 项，两端构建和签名预检通过。电脑 Edge 与 APK 页面均验证错过 20 分钟的任务只补最新一次，刷新不重复；Java 验证重试间隔及上限，模拟数据覆盖已响铃、延后、会话存储不可用。未验证安卓实际调度、锁屏、跨品牌或真实局域网。

源码检查点为 dist/TaskFlow-3.9-source.zip。仅含项目源码、文档和测试，不含个人配置、签名、数据库、依赖和构建产物。未安装、发布、推送或合并。

## 3.8 本地交接

安卓 versionCode 19、电脑 API 3.8.0。3.7 至 3.8 的签名、版本、权限和 SHA-256 预检通过，未增数据库字段、权限或联网。见 [TF-007](KNOWN_ISSUES.md#tf-007)。新版完整替换提交本机核对值，旧客户端沿用兼容路径。pytest 39 项、前端 37 项、JVM 与临时 SQLite、120 条虚构通知、两端生产构建、APK 内置页面和电脑 Edge 回归通过。错误密码、取消、改选输入、竞争写入、重新确认、关联恢复和重复合并已测。一次性 PostgreSQL 迁移至 0006 后并发替换只提交一次。未验证真机、跨品牌或真实网络。

源码检查点为 dist/TaskFlow-3.8-source.zip。仅含项目源码、文档和测试，不含个人配置、签名、数据库、依赖和构建产物。未安装、发布、推送或合并。

## 3.7 本地交接

安卓 versionCode 18，与 3.6 签名一致。电脑 API 3.7.0，统一版本来源。仅点检查时通过原配对 HTTPS 通道发送空变更请求，更新电脑最近联系时间，不应用下载、不上传任务或备份。pytest 38 项、前端 36 项、APK 和电脑构建、签名预检、两端 Edge、JVM HTTPS 回环通过。另有历史版本隔离用例通过。未真机安装、真实局域网验收或发布。

## 3.6 本地交接

补测通过 3.0 至 3.5 六个本地旧包与 3.6 的签名、升级版本和权限预检。运行 `python scripts/check_upgrade.py dist/TaskFlow-Mobile-3.5.apk` 复验。另用 `python scripts/check_postgres.py` 在本机 PostgreSQL 18.6 工具创建的一次性回环实例中从空库迁移到 0006，三轮并发排程和撤销均为一个成功、一个冲突，八次同轮专注请求只产生一条。测试结束自动停服。此项覆盖下文先前待验的部分并发场景，不涉及真实设备或生产库。

安卓 versionCode 17 与 3.5 签名一致，电脑 API 3.6.0。新版计时器通过可选 session_id 复用已有同步标识，按账号隔离，未变更数据库、备份格式或联网地址。pytest 36 项、前端 36 项、两端构建、签名、JVM 临时数据、APK 内置页面和电脑 Edge 均通过。电脑实测计时一分钟后模拟响应丢失，刷新重试仍累计一分钟。旧计时迁移与跨页保护使用组件模拟，未验收真机及 PostgreSQL 并发，未安装或发布。

## 3.5 本地交接

安卓 versionCode 16 与 3.4 签名一致，电脑 API 3.5.0。手机后台线程读取已有同步映射，按相同规则比较本机内容，不分配新标识。pytest 35 项、前端 35 项、两端构建、签名、JVM 和临时 SQLite、APK 界面和电脑 Edge 均通过。已测待同步分类、QQ 隔离、删除标记和同步归零。未安装或发布，待真机大库和真实局域网复验。

## 3.4 本地交接

安卓 versionCode 15 与 3.3 签名一致，电脑 API 3.4.0。已复现并修复 [TF-006](KNOWN_ISSUES.md#tf-006)，电脑整批未提交时返回所有当前冲突票据。pytest 35 项、前端 35 项、两端构建、签名、APK 页面和电脑 Edge 回归通过。临时数据验证重试仅重选变化项，未更改数据库或权限。未安装、发布或真机验证。

## 3.3 本地交接

安卓 versionCode 14 与 3.2 签名一致，电脑 API 3.3.0。构建产生同名 .apk.sha256 文件。pytest 34 项、前端 35 项、两端构建及 Edge 回归通过。JVM 用 APK 临时副本验证摘要、版本门槛、取消、文件改变、快照失败和重复确认。包名及签名检查沿用系统实现，原生对话框和安装器未真机测试。未变更数据库与权限，未安装或发布。

## 3.2 本地交接

安卓 versionCode 13 与 3.1 同签名，电脑 API 3.2.0。两端共用 [本地推荐](frontend/src/focusNow.ts)，不新增联网、权限或数据库字段。pytest 34 项、前端 35 项、两端构建、签名、Java 与临时 SQLite 升级恢复、APK 页面模拟及电脑 Edge 全部通过。修复侧栏样式遮挡开始按钮，复验填入、手动切换、暂停、重置和一分钟完成。未真机安装或发布。

## 3.1 本地交接

安卓 versionCode 12，包名 local.taskflow.mobile，与 3.0 签名一致。电脑 API 3.1.0。数据库、权限、网络地址与备份格式均未变。电脑[同步服务](app/services/sync.py)在替换项目标识之前比较规范化记录，冲突新增可选 ordinary 标记。安卓沿用原生透传，[同步面板](frontend/src/SyncPanel.vue)仅对普通任务修改填入未选项，旧电脑缺少标记时一律逐条核对。选择保留在当前面板，提交仍校验冲突票据。

3.0 补测通过 pytest 34 项、前端 29 项及两端 Edge 回归，见 [TF-005](KNOWN_ISSUES.md#tf-005)。3.1 通过 pytest 34 项、前端 31 项、电脑生产构建、APK 构建与签名检查、电脑 Edge 和 APK 内置页面回归。新增两项排程确认和整批撤销、普通与删除冲突混合选择。Java 与临时 SQLite 验证备份恢复和 120 条虚构通知，跨端接口用回环 HTTPS。浏览器中的配对与冲突响应由测试桥模拟。未安装、推送或发布，未验证跨品牌真机、真实局域网、旧电脑实机或 PostgreSQL 并发。

## 3.0 本地交接

安卓 versionCode 11，包名 local.taskflow.mobile，与 2.9 的签名证书一致。手机数据库 5、电脑数据库 0006，未增加权限、同步字段或外部服务。两端使用[统一排程逻辑](frontend/src/autoplan.ts)和[预览面板](frontend/src/AutoPlan.vue)，在「今天 → 智能日程」进入。规则计算，不读取系统日历。编辑器未设置开始时间、时长或追加提醒时保留空排程，历史专注预测可用，手填时长优先。

两端 POST /tasks/plan（电脑前缀 /api/v1）在事务内检查 1 至 35 项的归属、状态、原排程、截止时间、提醒偏移及跨日冲突。撤销交换前后快照，原有时段冲突也会阻止撤销。单项查找空档确认沿用普通任务修改。见[接口回归](tests/test_plan.py)、[算法测试](frontend/tests/autoplan.test.mjs)和[组件测试](frontend/tests/panels.test.mjs)。

已通过 34 项 pytest、29 项前端测试、电脑端生产构建、APK 构建和签名验证、Java 与临时 SQLite 核心测试（含 120 条虚构 QQ 通知、监听生命周期及备份恢复）。两条浏览器回归均因 Edge 启动时 Crashpad 管道关闭而中断，已补测组件交互与服务端渲染。实际浏览器布局、跨品牌真机覆盖安装、局域网同步和 PostgreSQL 并发仍待验证。未推送或发布。

## 2.9 本地交接

安卓 versionCode 10，包名及签名与 2.8 一致，数据库仍为手机 5 和电脑 0006。未增加权限、联网行为或同步字段。[工作台](frontend/src/Workspace.vue)通过已有 patch 通道只写计划日，今天入口的日历显示全部非回收站任务。主题色保存在本机 tf-accent，桌面组件按系统夜间模式配色。

前端 19 项、pytest 32 项通过。已构建电脑端和签名 APK。Java 与临时 SQLite 核心回归含 120 条虚构 QQ 通知、恢复和监听生命周期通过。[组件测试](frontend/tests/panels.test.mjs)覆盖跨年切周、仅更新计划日期、四象限和项目范围，Vue 服务端渲染核对今日概览与趋势文字。Edge 启动退出，另一浏览器无法连接本地预览。未完成桌面和 APK 浏览器界面测试，未验证真机、实际局域网或 PostgreSQL。下次重跑两条浏览器测试并检查真机窄屏、触控改期及小组件。

## 2.8 本地交接

手机 versionCode 9，包名不变，与 2.7.1 同签名。数据库 4 → 5 仅增加 visible_entries 索引，电脑仍为 0006。未添加权限、联网目标或大模型。前台备份失败按 1、2、4、8、15 分钟退避。逾期追加仅本机生效，默认关。[使用说明](docs/android.md)和[自动化回归](.github/workflows/check.yml)已更新。

本轮通过 32 项 pytest、15 项前端测试、电脑生产构建和 APK 签名验证。临时 SQLite 与 Java 测试覆盖旧库升级、提醒、QQ 确认、120 条模拟通知、空库恢复。Vue 组件测试覆盖万条任务分组、恢复前数据变化和同步选择失效。Edge 启动失败，两端浏览器界面尚需重跑。未在 GitHub 运行工作流，未验证真机、实际局域网、耗电或 PostgreSQL。下一步优先在专用设备从 2.7.1 覆盖安装，并按路线图复验。不要用旧版直接打开版本 5 数据库。

**2.7 恢复复验**　[解除配对后的独立恢复测试](tests/test_sync.py)已通过。手机 Java 生成加密副本，经进程内 FastAPI 网关存入空账号，撤销配对后下载，用 Node 24 运行前端解密代码，再向空工作空间合并。首次写入 3 条，重复导入写入 0 条，项目与专注关联、中文任务、子任务和日程均保留。pytest 31 项、前端单测 9 项全部通过。仅使用临时 SQLite 与虚构数据。本轮未重新打包或运行 Edge，未检测到可用的安卓测试设备，真机和实际局域网验收仍待完成。

## 2.7.1 安卓后台诊断

[监听服务](android/mobile/src/Listener.java)在本机读取品牌、制造商和系统电源状态，仅在进程内记录最近的监听断开回调时间。[设置指引](frontend/src/device.ts)优先匹配品牌，再匹配制造商，未识别时提供通用提示。未新增权限、网络传输或数据库字段，未改变监听重连策略。

本地 APK versionCode 8，与 2.7 同签名。电脑端构建、11 项前端单测、Java 监听生命周期、临时 SQLite、120 条模拟通知和空库恢复通过。临时 Vue 自定义渲染器检查了连接、超时、应用信息按钮、重连和撤权。Edge 启动时 Crashpad 管道关闭，未完成 APK 页面与电脑端浏览器冒烟。下次重跑下方两条 Node 界面测试，再在多品牌真机验证。未重跑后端 pytest，未验证真机或实际局域网。

## 2.7 备份与本地升级

[自动备份设置](frontend/src/AutoBackup.vue)由前台维护任务触发。[安卓备份管理](android/mobile/src/AutoBackup.java)使用系统密钥保护备份密码，每个目标独立记录成功时间。文件由 [PortableBackup](android/mobile/src/PortableBackup.java) 生成，沿用 TFB1。目录由用户授权，若选云盘，上传由其文件提供方执行。配对电脑仅接收密文，通过[设备网关](app/api/v1/sync.py)存入现有备份表，按账号单独保留最近 7 份。手机数据库仍为 4，电脑仍为 0006。

[文件选择](android/mobile/src/BackupFiles.java)与[安装包校验](android/mobile/src/UpdateFile.java)只处理用户主动选择的文件。新加的 REQUEST_INSTALL_PACKAGES 用于请求系统安装同包名、同签名且版本更高的本地 APK。当前没有在线检查更新或静默安装。

## 2.6 日程

[推荐和复盘](frontend/src/planner.ts)按设备本地时间计算。[今天页](frontend/src/Plan.vue)由用户逐项确认时段。任务的可选 `schedule` 包含本地开始时间、预计分钟和额外提醒偏移量，沿用主提醒 `reminder_minutes`。安卓保留 JSON 存储与数据库版本 4，电脑新增 [0006 迁移](alembic/versions/0006_schedule.py)。旧任务未设置日程时保持旧同步摘要，手机发送带日程的更改前先检查电脑支持情况。通知状态不进入跨端同步及备份。[桌面组件](android/mobile/src/TodayWidget.java)使用系统 RemoteViews。

## 三种运行方式

| 入口 | 界面与执行路径 | 数据归属 |
| --- | --- | --- |
| 安卓独立版 `local.taskflow.mobile` | [Home.java](android/mobile/src/Home.java) 加载 APK 内置 Vue 页面。[data.ts](frontend/src/data.ts) 在 mobile 构建中通过 `TaskFlowMobile.request` 调用 [Store.java](android/mobile/src/Store.java) | 应用私有 SQLite `taskflow.db`，无电脑依赖 |
| 电脑端 `start.cmd` | [run_local.py](run_local.py) 启动本机服务，浏览器通过 `/api/v1` 访问 [FastAPI](app/main.py) | 本地启动器使用 `.local/` 下的 SQLite，服务器部署可配置 PostgreSQL |
| 通知助手 | [Windows 脚本](desktop/qq.ps1) 或 [旧安卓助手](android/src/Listener.java) 将通知交给电脑端处理。安卓助手需电脑运行 `start-phone.cmd` | 任务写入电脑端对应账号。助手不承担双向同步 |

独立版使用固定的本机身份 `owner_id=1`，没有真实账号登录。项目、任务、专注记录、QQ 配置与建议存入 `entries`，通知去重使用 `qq_seen`。主题和进行中的专注计时保存在 WebView 本地存储。[数据库版本](android/mobile/src/Database.java) 为 5，使用 `backups` 和 `backup_parts` 保存分块快照，`sync_map` 保存跨端标识和版本摘要。卸载或清除应用数据可能导致记录丢失。

## 数据安全中心

手机和电脑分别在本机工作空间创建快照，前台每天首次使用自动保存，保留最近 7 天。手动、重要操作和同步前快照各留最近 7 份。两端共用[界面](frontend/src/SafetyPanel.vue)和[文件加解密及校验](frontend/src/archive.ts)。[安卓备份](android/mobile/src/Backup.java)和[电脑端接口](app/api/v1/backups.py)处理快照与恢复。文件仅含项目、任务、回收站和专注历史，可能包括已转任务的来源备注。手机恢复后暂停自动同步。

## 跨端同步

电脑使用 `start-phone.cmd`，启动器自动执行 [0004 同步迁移](alembic/versions/0004_sync.py) 和 [0005 备份迁移](alembic/versions/0005_backups.py)。[配对与授权](app/api/v1/sync.py) 区分电脑登录用户和独立版设备，局域网 8766 仅提供设备接口。手机[网络模块](android/mobile/src/SyncPeer.java) 校验配对 IP 和证书，[同步控制](android/mobile/src/WorkspaceSync.java) 在后台线程执行网络操作，WebView 不直接联网。

[手机本地映射](android/mobile/src/SyncData.java) 与[电脑合并逻辑](app/services/sync.py) 使用稳定标识同步项目、任务、回收站及专注历史。QQ 名单和建议留在本机，已生成的任务含来源备注，会参与同步。冲突在[同步面板](frontend/src/SyncPanel.vue) 逐条选择。断开后保留数据及原账号关联，防止换号误传。

## 排查入口

| 现象 | 先检查 |
| --- | --- |
| 授权后仍未连接 | [ListenerPanel.vue](frontend/src/ListenerPanel.vue) 显示状态，[ListenerLink.java](android/mobile/src/ListenerLink.java) 管理连接尝试，[Listener.java](android/mobile/src/Listener.java) 接收系统回调 |
| 已连接但漏识别、重复建任务 | [Capture.java](android/mobile/src/Capture.java) 归属聊天与拆分通知 → [Inbox.java](android/mobile/src/Inbox.java) 名单、去重与确认 → [Rules.java](android/mobile/src/Rules.java) 解析时间和请求 → [Tasks.java](android/mobile/src/Tasks.java) 写入任务 |
| 电脑端 QQ 识别与手机不同 | [电脑端接口](app/api/v1/qq.py) 与 [Python 规则](app/services/qq.py) 独立实现，分别编写回归用例 |
| 任务到期没有提醒 | [Alarm.java](android/mobile/src/Alarm.java) 与 [Reminders.java](android/mobile/src/Reminders.java)。发送系统提醒与读取 QQ 通知是两项不同权限 |

## 验证与交接

**合并推送**　基于 2.4 的 `5a5789e`，在独立工作树整理 2.5 与 2.6，合并为 [d66c8b5](https://github.com/QQW-wang/TaskFlow/commit/d66c8b58015f8f615d9788807a5f6cd0d748c5ca)。重建产物与原 2.6 APK 的 11 个内部文件逐项一致，29 项后端测试、9 项前端单测、电脑构建和安卓核心回归均通过。未改动 main。后续整理 2.7 时以 release/v2.6 为比较基线，保留本地未提交的增量。

**2.7 交接**　手机和电脑均已构建，APK 的 versionCode 为 7，签名与 2.6 一致。pytest 30 项、前端单测 9 项、手机 Java 与临时 SQLite、120 条虚构通知、APK 内置页面和电脑端 Edge 冒烟均通过。已验证 Java 自动备份格式与页面解密兼容、空库恢复及重复导入、升级快照、配对 HTTPS 回环提交、账号隔离与副本保留、电脑端解密预览和下载。测试使用临时库和合成数据，未操作真实用户数据。安卓授权、目录、安装器和自动备份状态由界面测试模拟。未验收真机、实际云盘、实际局域网及 PostgreSQL。

在仓库根目录执行，先按 [README](README.md) 或 [安卓构建说明](docs/android.md) 准备依赖。

| 改动范围 | 验证方式 |
| --- | --- |
| 项目记录 | `python scripts/check_context.py` |
| 电脑端接口 | `python -m pytest -q` |
| 共用界面 | `npm --prefix frontend test`、`npm --prefix frontend run build`、`node frontend/tests/smoke.mjs` |
| 安卓端 | `python android/build.py --mobile`，然后 `node frontend/tests/mobile.mjs`。后者使用测试 JAR、临时 SQLite、模拟系统回调和 Edge |
| 真机 | 参照 [已知问题](KNOWN_ISSUES.md) 和 [安卓说明](docs/android.md) 分别检查授权、锁屏通知、重连、提醒及重启后数据保留 |

**2.6 交接**　已构建手机与电脑端，核实 2.6 APK 的包名、版本号 6、组件声明及与 2.5 相同的签名。pytest 29 项、前端单测 9 项、APK 内置界面、手机 Java 和临时 SQLite、120 条虚构通知、电脑 Edge 冒烟均通过。新增验证覆盖 0005 至 0006 的旧数据保留、日程同步与备份往返、跨午夜冲突、通知延后及重复任务、QQ 拆分和复盘。未修改用户数据库。未验证安卓真机、实际局域网、旧电脑混用、PostgreSQL。优先在真机核对桌面组件、锁屏与通知操作以及 [TF-004](KNOWN_ISSUES.md#tf-004)。

**历史验证**　2.3.1 的签名校验、模拟监听生命周期、三个聊天的 120 条交替请求、移动界面及电脑端冒烟测试已通过。这些结果没有覆盖具体手机的系统后台策略。后续改动要单独记录实际验证范围。

**上轮交接**　2.4 已构建并核对与 2.3.1 同签名。pytest 23 项、前端单测 3 项、电脑端构建与 Edge 冒烟、APK 内置页面与 120 条通知模拟均通过。包括[手机 Java 与电脑 FastAPI 往返及 HTTPS 回环](tests/test_sync.py)、[电脑升级](tests/test_sync_upgrade.py)、安卓 v1/v2 数据保留及[监听撤权与延迟回调](android/mobile/test/ListenerLinkTest.java)。仅使用临时库和虚构数据，未操作真实用户数据库，未测试真机、实际局域网或 PostgreSQL。恢复工作时保留未提交文件，先按[同步说明](docs/sync.md)做现场验收。

**2.5 交接**　2.5 安装包与 2.4 同签名。pytest 27 项、前端单测 5 项、电脑端构建和 Edge 冒烟、手机 APK 内置页面与 120 条 QQ 模拟通知均通过。覆盖 v3 手机与 0004 电脑数据库升级、两端归档往返、错误密码、文件篡改、备份写入失败回滚及 [TF-003](KNOWN_ISSUES.md#tf-003)。测试仅使用临时库和虚构数据，安卓文件选择器由测试接口模拟。仍需按[真机清单](docs/backup.md)验收。

**2.4 推送**　已从独立工作树还原并推送 [release/v2.4](https://github.com/QQW-wang/TaskFlow/tree/release/v2.4)，远端已核对为 [5a5789e](https://github.com/QQW-wang/TaskFlow/commit/5a5789e47b85066f5c571c91c7783f5b79f637af)。重建包的程序、清单、资源和内置页面与原 2.4 APK 一致，23 项 pytest、3 项前端单测和移动核心回归通过。
