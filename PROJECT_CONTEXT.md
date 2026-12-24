# TaskFlow 项目交接

## 接手摘要

- **项目**　[QQW-wang/TaskFlow](https://github.com/QQW-wang/TaskFlow)。当前工作树为 **2.4 跨端同步版**，分支 `release/v2.4`，基于 `feature/android-standalone` 的 `75ad622`（2.3.1）。仓库的 `main` 仍保留早期版本，接手时先看实际分支。
- **构建产物**　`dist/TaskFlow-Mobile-2.4.apk` 是手机独立版，`frontend/dist/` 是配套电脑端页面。`dist/TaskFlow-QQ-2.1.apk` 是旧助手。构建产物均未随源码入库。
- **核心目标**　手机独立管理任务，即使电脑关机也能从已授权的 QQ 系统通知中识别任务。当前采用本地规则，暂不接入大模型。
- **当前进度**　已实现[电脑与手机双向同步](docs/sync.md)。选择默认关闭、同一可信局域网、单个电脑账号与一部手机配对。手动同步或自选前台定时同步。保留 2.3.1 的监听修复。
- **下一步**　用目标手机覆盖升级，在私人 Wi-Fi 实测配对、首次合并、双向修改、离线冲突、回收站、撤销和重连。另需确认 [TF-001](KNOWN_ISSUES.md#tf-001) 的 iQOO Neo5 SE 安装版本、Android 版本和连接设置文字，再区分系统绑定、通知投递和文本识别。暂无该机的新版验收反馈。

## 三种运行方式

| 入口 | 界面与执行路径 | 数据归属 |
| --- | --- | --- |
| 安卓独立版 `local.taskflow.mobile` | [Home.java](android/mobile/src/Home.java) 加载 APK 内置 Vue 页面。[data.ts](frontend/src/data.ts) 在 mobile 构建中通过 `TaskFlowMobile.request` 调用 [Store.java](android/mobile/src/Store.java) | 应用私有 SQLite `taskflow.db`，无电脑依赖 |
| 电脑端 `start.cmd` | [run_local.py](run_local.py) 启动本机服务，浏览器通过 `/api/v1` 访问 [FastAPI](app/main.py) | 本地启动器使用 `.local/` 下的 SQLite，服务器部署可配置 PostgreSQL |
| 通知助手 | [Windows 脚本](desktop/qq.ps1) 或 [旧安卓助手](android/src/Listener.java) 将通知交给电脑端处理。安卓助手需电脑运行 `start-phone.cmd` | 任务写入电脑端对应账号。助手不承担双向同步 |

独立版使用固定的本机身份 `owner_id=1`，没有真实账号登录。项目、任务、专注记录、QQ 配置与建议存入 `entries`，通知去重使用 `qq_seen`。主题和进行中的专注计时保存在 WebView 本地存储。[数据库版本](android/mobile/src/Database.java) 为 3，`sync_map` 保存跨端标识和版本摘要。卸载或清除应用数据可能导致记录丢失。

## 跨端同步

电脑使用 `start-phone.cmd`，启动器自动执行 [0004 同步迁移](alembic/versions/0004_sync.py)。[配对与授权](app/api/v1/sync.py) 区分电脑登录用户和独立版设备，局域网 8766 仅提供设备接口。手机[网络模块](android/mobile/src/SyncPeer.java) 校验配对 IP 和证书，[同步控制](android/mobile/src/WorkspaceSync.java) 在后台线程执行网络操作，WebView 不直接联网。

[手机本地映射](android/mobile/src/SyncData.java) 与[电脑合并逻辑](app/services/sync.py) 使用稳定标识同步项目、任务、回收站及专注历史。QQ 名单和建议留在本机，已生成的任务含来源备注，会参与同步。冲突在[同步面板](frontend/src/SyncPanel.vue) 逐条选择。断开后保留数据及原账号关联，防止换号误传。

## 排查入口

| 现象 | 先检查 |
| --- | --- |
| 授权后仍未连接 | [ListenerPanel.vue](frontend/src/ListenerPanel.vue) 显示状态，[ListenerLink.java](android/mobile/src/ListenerLink.java) 管理连接尝试，[Listener.java](android/mobile/src/Listener.java) 接收系统回调 |
| 已连接但漏识别、重复建任务 | [Capture.java](android/mobile/src/Capture.java) 归属聊天与拆分通知 → [Inbox.java](android/mobile/src/Inbox.java) 名单、去重与确认 → [Rules.java](android/mobile/src/Rules.java) 解析时间和请求 → [Tasks.java](android/mobile/src/Tasks.java) 写入任务 |
| 电脑端 QQ 识别与手机不同 | [电脑端接口](app/api/v1/qq.py) 与 [Python 规则](app/services/qq.py) 独立实现，分别编写回归用例 |
| 任务到期没有提醒 | [Alarm.java](android/mobile/src/Alarm.java) 与 [Reminders.java](android/mobile/src/Reminders.java)。发送系统提醒与读取 QQ 通知是两项不同权限 |

## 验证与交接

在仓库根目录执行，先按 [README](README.md) 或 [安卓构建说明](docs/android.md) 准备依赖。

| 改动范围 | 验证方式 |
| --- | --- |
| 项目记录 | `python scripts/check_context.py` |
| 电脑端接口 | `python -m pytest -q` |
| 共用界面 | `npm --prefix frontend test`、`npm --prefix frontend run build`、`node frontend/tests/smoke.mjs` |
| 安卓端 | `python android/build.py --mobile`，然后 `node frontend/tests/mobile.mjs`。后者使用测试 JAR、临时 SQLite、模拟系统回调和 Edge |
| 真机 | 参照 [已知问题](KNOWN_ISSUES.md) 和 [安卓说明](docs/android.md) 分别检查授权、锁屏通知、重连、提醒及重启后数据保留 |

**历史验证**　2.3.1 的签名校验、模拟监听生命周期、三个聊天的 120 条交替请求、移动界面及电脑端冒烟测试已通过。这些结果没有覆盖具体手机的系统后台策略。后续改动要单独记录实际验证范围。

**本轮交接**　2.4 已构建并核对与 2.3.1 同签名。pytest 23 项、前端单测 3 项、电脑端构建与 Edge 冒烟、APK 内置页面与 120 条通知模拟均通过。包括[手机 Java 与电脑 FastAPI 往返及 HTTPS 回环](tests/test_sync.py)、[电脑升级](tests/test_sync_upgrade.py)、安卓 v1/v2 数据保留及[监听撤权与延迟回调](android/mobile/test/ListenerLinkTest.java)。仅使用临时库和虚构数据，未操作真实用户数据库，未测试真机、实际局域网或 PostgreSQL。先按[同步说明](docs/sync.md)做现场验收。
