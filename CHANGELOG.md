# TaskFlow 更新记录

按版本从新到旧排列。日期取自 Git 提交，不能据此推断安装包公开发布的时间。2.2 至 2.3.1 的提交按开发记录补录，2.2 和 2.3 还原后的清单、资源、程序代码与内置页面已和原 APK 逐项核对。仓库中的 `release/v*` 是版本分支。

## 未发布

- **开发维护**　新增 [协作规则](AGENTS.md)、[项目交接](PROJECT_CONTEXT.md)、[路线图](ROADMAP.md)、[已知问题](KNOWN_ISSUES.md) 和本记录。提供只读检查脚本，核对项目文档链接及安卓版本。

## 2.4 · 跨端同步版

- 电脑与安卓独立版新增[跨端同步](docs/sync.md)。同一局域网配对后，共享任务、项目、回收站和已完成的专注记录。支持手动和前台自动同步。
- 支持断网编辑、重试、冲突版本选择和电脑端撤销。原始 QQ 通知、名单及待确认建议不参与同步，已加入的任务及来源备注会同步。
- 安卓新增网络权限用于可选的配对与同步，默认关闭。手机数据库升至 3，电脑端迁移到 0004。

## 2.3.1 · 2026-12-19

[提交 75ad622](https://github.com/QQW-wang/TaskFlow/commit/75ad622) · [对比 2.3](https://github.com/QQW-wang/TaskFlow/compare/release/v2.3...release/v2.3.1)

- 区分通知使用权、监听服务绑定与实际连接，首次无响应时重试并提示超时。
- 增加手动修复、连接阶段说明和 iQOO / vivo 排查提示。保留 2.3 数据库结构。
- 模拟回调已验证，实际手机连接结果见 [TF-001](KNOWN_ISSUES.md#tf-001)。

## 2.3 · 2026-12-19

[提交 fa12a92](https://github.com/QQW-wang/TaskFlow/commit/fa12a92) · [对比 2.2](https://github.com/QQW-wang/TaskFlow/compare/release/v2.2...release/v2.3)

- 将聊天配置改为可增删的名单，支持批量输入、未读数处理和自定义关键词。
- 按顺序处理通知，拆分可归属的合并消息，区分不同聊天的重复内容。升级数据库时新增去重表和索引。
- 模拟测试覆盖连续通知，真机漏收排查见 [TF-002](KNOWN_ISSUES.md#tf-002)。

## 2.2 · 2026-12-19

[提交 87731fa](https://github.com/QQW-wang/TaskFlow/commit/87731fa) · [对比 2.1](https://github.com/QQW-wang/TaskFlow/compare/a020b8f421d7ad237948f2e31fe6a843c201e601...release/v2.2)

- 新增免登录的安卓独立版。内置任务界面、本机 SQLite、离线识别、系统提醒和专注记录。
- 旧版通知助手继续保留。两个应用的包名与用途不同，安装说明见 [安卓文档](docs/android.md)。

## 2.1 · 2026-12-17

[提交 a020b8f](https://github.com/QQW-wang/TaskFlow/commit/a020b8f)

- 增加 QQ 智能收件箱、手动导入、规则识别和逐条确认。
- 支持 Windows 与安卓通知助手向电脑提交消息，提供局域网配对。

## 2.0 · 2026-12-16

[提交 d56b3fe](https://github.com/QQW-wang/TaskFlow/commit/d56b3fe)

- 新增 Vue 工作空间、项目、看板、日历、重复任务、回收站、专注计时与统计。
- 增加本机启动器和现有数据库的迁移路径。

## 1.x · 早期基线

[初始项目 1e478c1](https://github.com/QQW-wang/TaskFlow/commit/1e478c1) 提供基于 FastAPI 与 SQLAlchemy 的用户认证、任务管理和统计接口。
