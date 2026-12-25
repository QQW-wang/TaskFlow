# TaskFlow 项目交接

## 接手摘要

- **项目**　[QQW-wang/TaskFlow](https://github.com/QQW-wang/TaskFlow)。分支 release/v2.6，基于 release/v2.4 的 5a5789e，合并了 2.5 数据安全与稳定性增强版和 2.6 智能日程与效率增强版。
- **构建产物**　`dist/TaskFlow-Mobile-2.6.apk` 是手机独立版，`frontend/dist/` 是配套电脑端页面。`dist/TaskFlow-QQ-2.1.apk` 是旧助手。构建产物均未随源码入库。
- **核心目标**　手机独立管理任务，即使电脑关机也能从已授权的 QQ 系统通知中识别任务。当前采用本地规则，暂不接入大模型。
- **当前进度**　[数据安全中心](docs/backup.md)支持本地快照、手动加密导出和恢复。新增智能日程、效率复盘、桌面组件、多级提醒与 QQ 规则增强。保留可选的[局域网双向同步](docs/sync.md)。
- **下一步**　优先在专用测试设备上覆盖安装并验证文件导出、恢复和局域网同步。继续按[日程验收表](docs/planning.md)测试锁屏和桌面组件，核对 [TF-001](KNOWN_ISSUES.md#tf-001) 的 iQOO 监听问题。

## 2.6 日程

[推荐和复盘](frontend/src/planner.ts)按设备本地时间计算。[今天页](frontend/src/Plan.vue)由用户逐项确认时段。任务的可选 `schedule` 包含本地开始时间、预计分钟和额外提醒偏移量，沿用主提醒 `reminder_minutes`。安卓保留 JSON 存储与数据库版本 4，电脑新增 [0006 迁移](alembic/versions/0006_schedule.py)。旧任务未设置日程时保持旧同步摘要，手机发送带日程的更改前先检查电脑支持情况。通知状态不进入跨端同步及备份。[桌面组件](android/mobile/src/TodayWidget.java)使用系统 RemoteViews。

## 三种运行方式

| 入口 | 界面与执行路径 | 数据归属 |
| --- | --- | --- |
| 安卓独立版 `local.taskflow.mobile` | [Home.java](android/mobile/src/Home.java) 加载 APK 内置 Vue 页面。[data.ts](frontend/src/data.ts) 在 mobile 构建中通过 `TaskFlowMobile.request` 调用 [Store.java](android/mobile/src/Store.java) | 应用私有 SQLite `taskflow.db`，无电脑依赖 |
| 电脑端 `start.cmd` | [run_local.py](run_local.py) 启动本机服务，浏览器通过 `/api/v1` 访问 [FastAPI](app/main.py) | 本地启动器使用 `.local/` 下的 SQLite，服务器部署可配置 PostgreSQL |
| 通知助手 | [Windows 脚本](desktop/qq.ps1) 或 [旧安卓助手](android/src/Listener.java) 将通知交给电脑端处理。安卓助手需电脑运行 `start-phone.cmd` | 任务写入电脑端对应账号。助手不承担双向同步 |

独立版使用固定的本机身份 `owner_id=1`，没有真实账号登录。项目、任务、专注记录、QQ 配置与建议存入 `entries`，通知去重使用 `qq_seen`。主题和进行中的专注计时保存在 WebView 本地存储。[数据库版本](android/mobile/src/Database.java) 为 4，使用 `backups` 和 `backup_parts` 保存分块快照，`sync_map` 保存跨端标识和版本摘要。卸载或清除应用数据可能导致记录丢失。

## 数据安全中心

手机和电脑分别在本机工作空间创建快照，前台每天首次使用自动保存，保留最近 7 天。手动、重要操作和同步前快照各留最近 7 份。两端共用[界面](frontend/src/SafetyPanel.vue)和[文件加解密及校验](frontend/src/archive.ts)。[安卓备份](android/mobile/src/Backup.java)和[电脑端接口](app/api/v1/backups.py)处理快照与恢复。文件仅含项目、任务、回收站和专注历史，可能包括已转任务的来源备注。手机恢复后暂停自动同步。

## 跨端同步

电脑使用 `start-phone.cmd`，启动器自动执行 [0004 同步迁移](alembic/versions/0004_sync.py)、[0005 备份迁移](alembic/versions/0005_backups.py) 和 [0006 日程迁移](alembic/versions/0006_schedule.py)。[配对与授权](app/api/v1/sync.py) 区分电脑登录用户和独立版设备，局域网 8766 仅提供设备接口。手机[网络模块](android/mobile/src/SyncPeer.java) 校验配对 IP 和证书，[同步控制](android/mobile/src/WorkspaceSync.java) 在后台线程执行网络操作，WebView 不直接联网。

[手机本地映射](android/mobile/src/SyncData.java) 与[电脑合并逻辑](app/services/sync.py) 使用稳定标识同步项目、任务、回收站及专注历史。QQ 名单和建议留在本机，已生成的任务含来源备注，会参与同步。冲突在[同步面板](frontend/src/SyncPanel.vue) 逐条选择。断开后保留数据及原账号关联，防止换号误传。

## 排查入口

| 现象 | 先检查 |
| --- | --- |
| 授权后仍未连接 | [ListenerPanel.vue](frontend/src/ListenerPanel.vue) 显示状态，[ListenerLink.java](android/mobile/src/ListenerLink.java) 管理连接尝试，[Listener.java](android/mobile/src/Listener.java) 接收系统回调 |
| 已连接但漏识别、重复建任务 | [Capture.java](android/mobile/src/Capture.java) 归属聊天与拆分通知 → [Inbox.java](android/mobile/src/Inbox.java) 名单、去重与确认 → [Rules.java](android/mobile/src/Rules.java) 解析时间和请求 → [Tasks.java](android/mobile/src/Tasks.java) 写入任务 |
| 电脑端 QQ 识别与手机不同 | [电脑端接口](app/api/v1/qq.py) 与 [Python 规则](app/services/qq.py) 独立实现，分别编写回归用例 |
| 任务到期没有提醒 | [Alarm.java](android/mobile/src/Alarm.java) 与 [Reminders.java](android/mobile/src/Reminders.java)。发送系统提醒与读取 QQ 通知是两项不同权限 |

## 验证与交接

**2.5 与 2.6 合并记录**　两个版本原为连续开发的本地改动，没有单独的历史提交。本分支以 2.4 为基线整理，保留 0005 和 0006 两步数据库迁移。推送前重新构建并逐项比对原 2.6 APK 的 11 个内部文件，内容全部一致。重新执行的 29 项后端测试、9 项前端单测、电脑端构建、安卓核心与 120 条虚构通知回归均通过。本次未重跑浏览器界面测试，未做真机验收。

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
