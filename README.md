# TaskFlow 3.12 · Windows 安装候选 RC1

- **手机独立使用**　安装 `TaskFlow-Mobile-3.12.apk`，免登录，任务和 QQ 识别都在本机完成。详见[安卓独立版安装、使用与构建](docs/android.md)。
- **换机和重装**　手机进入「我的 → 数据安全中心 → 自动备份」，选择外部目录、系统支持的个人云盘或已配对电脑。请保管原密码并核对最近成功时间。空白工作空间可在「今天」直接开始恢复。详见[自动备份与恢复](docs/backup.md)。
- **自动排程**　在「今天 → 智能日程」预览 1、3 或 7 天的计划，勾选后确认。可用专注记录估算时长，在冲突处查找空档。任务详情可设开始时间、预计时长和追加提醒，「统计」可查看效率复盘。详见[日程使用说明](docs/planning.md)。
- **Windows 安装版**　双击 `TaskFlow-3.12.0-RC1-Setup.exe`，从桌面或开始菜单打开。无需开发工具，详见[安装与更新](docs/windows.md)。
- **手机与电脑共享数据**　在启动窗口主动开启局域网同步，在「跨端同步」生成配对码。手机进入「我的 → 跨端同步」，配对并确认合并。详见[双向同步说明](docs/sync.md)。

- **数据安全中心**　两端可在个人设置创建和恢复快照，导出加密备份、导入迁移或查看设备诊断。请另存一份文件到其他设备。详见[备份、恢复与真机验收](docs/backup.md)。

Vue 3、TypeScript、Vite、FastAPI、SQLAlchemy 2.0。保留 v1 认证、任务和统计接口，增加工作空间、专注记录和数据库迁移。旧版 [构建笔记](docs/项目构建文档.md) 仅供了解最初的 FastAPI 实现。

## 开发交接

在新对话中继续开发时，从 [项目交接](PROJECT_CONTEXT.md) 和 [协作规则](AGENTS.md) 开始。排查故障看 [已知问题](KNOWN_ISSUES.md)，安排后续工作看 [路线图](ROADMAP.md)，查看历史变更看 [更新记录](CHANGELOG.md)。

可以直接说「请读取仓库的 AGENTS.md 和 PROJECT_CONTEXT.md，核对当前分支和未提交改动，继续处理 TF-001」。按需替换最后的任务。运行 `python scripts/check_context.py` 可离线检查交接文档的本地链接和安卓版本。

## 版本演进

| 版本 | 主要变化 | 代码 |
| --- | --- | --- |
| 2.0 | 增加 Vue 工作空间、项目看板和专注统计 | [提交](https://github.com/QQW-wang/TaskFlow/commit/d56b3fe) |
| 2.1 | 新增 QQ 收件箱，Windows 和安卓助手向电脑提交通知 | [提交](https://github.com/QQW-wang/TaskFlow/commit/a020b8f) |
| [2.2](https://github.com/QQW-wang/TaskFlow/tree/release/v2.2) | 安卓端独立运行，任务、QQ 识别和到期提醒均在本机完成 | [与上版比较](https://github.com/QQW-wang/TaskFlow/compare/a020b8f421d7ad237948f2e31fe6a843c201e601...release/v2.2) |
| [2.3](https://github.com/QQW-wang/TaskFlow/tree/release/v2.3) | 支持多聊天名单、连续通知、短时去重和自定义关键词 | [与上版比较](https://github.com/QQW-wang/TaskFlow/compare/release/v2.2...release/v2.3) |
| [2.3.1](https://github.com/QQW-wang/TaskFlow/tree/release/v2.3.1) | 区分授权与连接状态，新增超时重试、手动修复和 iQOO 排查指引 | [与上版比较](https://github.com/QQW-wang/TaskFlow/compare/release/v2.3...release/v2.3.1) |
| 2.4 | 局域网配对、双向同步与离线冲突选择 | [使用与验证](docs/sync.md) |
| 2.5 | 数据安全中心、每日备份、操作保护、诊断和异常重试 | [使用与验证](docs/backup.md) |
| 2.6 | 推荐排程、时间轴、效率复盘、多级提醒、桌面小组件、QQ 规则增强 | [使用与验证](docs/planning.md) |
| 3.12（本地构建） | 单文件安装器内置 Python、数据库迁移和网页资源，启动器支持免注册本机工作区、单实例、自动换端口和主动开启手机同步 | [安装说明](docs/windows.md) |
| 3.11（本地构建） | 手机和电脑快速添加支持本周、下周、中文时刻、时长和提前提醒，确认前可修改，取消保留原文 | [使用说明](docs/planning.md) |
| 3.10（本地构建） | 手机支持 5 分钟名单内通知统计，区分空正文、待确认、自动处理、重复和监听断开 | [使用说明](docs/android.md) |
| 3.9（本地构建） | 页面恢复时补发两小时内每项任务的最近提醒，合并多项提示，安卓调度异常时有限重试 | [使用说明](docs/planning.md) |
| 3.8（本地构建） | 完整替换前在事务内复查本机记录，输入变化后须重新确认 | [使用说明](docs/backup.md) |
| 3.7（本地构建） | 配对后可以用空变更请求检查电脑可达性、版本和同步能力 | [使用说明](docs/sync.md) |
| 3.6（本地构建） | 专注保存响应丢失后可刷新重试，避免重复计入同一轮时长 | [使用说明](docs/planning.md) |
| 3.5（本地构建） | 手机可离线查看待同步数量、回收站及删除标记 | [使用说明](docs/sync.md) |
| 3.4（本地构建） | 同步时保留仍有效的选择，变动项重新核对，支持只看未选项 | [使用说明](docs/sync.md) |
| 3.3（本地构建） | 核对新旧版本、签名与文件校验值，确认后复查文件并创建快照 | [使用说明](docs/android.md) |
| 3.2（本地构建） | 按当前空档、截止时间和历史专注推荐任务，显示理由，确认后填入计时器 | [使用说明](docs/planning.md) |
| 3.1（本地构建） | 普通修改批量选择、复杂冲突逐条确认和两端选择计数 | [跨端同步](docs/sync.md) |
| 3.0（本地构建） | 多日排程与撤销、动态排序、专注时长估算、冲突调整和学习任务拆解 | [操作说明](docs/planning.md) |
| 2.9（本地构建） | 今日概览、周月日历改期、优先级四象限、主题色与七日趋势 | [操作说明](docs/planning.md) |
| 2.8（本地构建） | 跨品牌监听恢复、相对时间识别、逾期追加提醒、恢复差异对比与日历优化 | [使用与验证](docs/android.md) |
| 2.7.1（本地构建） | 多品牌后台设置指引、省电状态与监听断开时间 | [排查说明](docs/android.md) |
| 2.7（本地构建） | 自动保存加密副本、电脑接收、重装恢复引导、应用内本地升级 | [使用与验证](docs/backup.md) |

[持续集成](.github/workflows/check.yml)在推送、拉取请求或手动触发时使用临时环境运行回归并构建测试包。临时签名只供测试，升级安装包应使用原签名在本地构建。版本名由安卓独立版清单统一提供。

安卓版本按开发记录补录，提交时间为整理时间。旧版源码重新构建后，已与对应原 APK 核对程序代码、页面、清单和资源。仓库仅保存源码，安装包请按[构建说明](docs/android.md)生成。

## 开始使用

推荐 Python 3.11+、Node.js 24。在仓库根目录执行下列命令。激活 Python 虚拟环境后再安装依赖。

```powershell
python -m venv .venv
.\.venv\Scripts\Activate.ps1
python -m pip install -r requirements-dev.txt
npm --prefix frontend ci
npm --prefix frontend run build
python run_local.py
```

打开 [个人工作空间](http://127.0.0.1:8765/app/)，首次使用请注册。Windows 上完成安装和构建后也可以双击 `start.cmd`。仅监听回环地址，SQLite 数据、随机签名密钥放在被 Git 忽略的 `.local/`。此方式独立于 PostgreSQL，原有服务器账号不会自动复制过来。按 Ctrl+C 停止。

## 升级已有 PostgreSQL 环境

先备份数据库，沿用原有数据库地址和密钥。新环境可从 `.env.example` 创建 `.env`，执行 `python -c "import secrets; print(secrets.token_urlsafe(48))"` 生成 JWT_SECRET_KEY。可选用 `docker compose up -d db` 启动本地开发数据库。完成上面的依赖安装和前端构建后执行

```powershell
python -m alembic upgrade head
python -m uvicorn app.main:app --host 127.0.0.1 --port 8000
```

- 工作空间位于 [8000/app/](http://127.0.0.1:8000/app/)，原有 [API 文档](http://127.0.0.1:8000/docs)、[健康检查](http://127.0.0.1:8000/health) 和根路径保持可用。
- 前端热更新使用 `npm --prefix frontend run dev`，打开 Vite 输出的 /app/ 地址。开发代理转发 /api 到本机 8000。前后端分开部署时在构建前设 VITE_API_BASE（含 /api/v1，不带结尾斜杠），配置后端 CORS_ORIGINS。调整 API_V1_PREFIX 时同步修改前端。
- 迁移 0002 保留旧任务。旧版没有完成时间，其已完成任务会出现在已完成清单，但不会虚构历史完成日期。降级会移除新字段、项目与专注记录，软删除任务也会重新可见。
- 公开部署前请配置 HTTPS、独立数据库凭据、随机密钥、受限的跨域来源和登录限流。开发环境的示例配置只适用于本机。

## 使用方法

- **收集与安排**　按 N 新建，按 / 在当前清单搜索。普通标题回车直接添加。试试「明天下午3点读书 #学习 !高」，识别出日期、优先级或标签后会打开详情供确认。规则解析支持今天、明天、后天及常用时刻。收集箱收纳没有项目和日期的任务。
- **我的日程**　今天包含今天计划、今天到期、过期未完成及今天完成的任务。太阳按钮修改计划日期，保留截止时间。未来七天从明天开始。列表、看板和日历显示当前清单，切到全部任务即可查看完整月历。点击日期新建。拖动看板卡片调整状态和顺序，也可在详情中操作。
- **详情**　管理项目、标签、子任务、优先级和重复周期。项目独立存表，标签和检查清单以任务内 JSON 保存。移除项目会保留任务。删除任务后可撤销，也可从回收站恢复或永久删除。
- **重复和提醒**　首次完成时生成下一期，撤销完成不会删除已生成的任务，再次完成不会重复生成。每月按上期日期顺延，短月取月末。计划日期使用本地日历，截止时间转换为 UTC，重复截止时间按 UTC 递推。提醒由打开的页面检查，可在个人设置允许浏览器通知。关闭页面或浏览器暂停定时器时无法保证提醒送达。
- **统计和专注**　按本地日期展示最近七天趋势、24 周完成热力图和当天专注分钟数。统计按未删除任务最近一次完成计算。计时器进度保存在当前浏览器，完成时记录到服务器。外观支持跟随系统、浅色与深色。
- **适用规模**　前端按页获取当前用户的全部任务，在浏览器内切换视图、过滤与统计。面向个人清单，尚未针对超大数据量优化。

## 验证

```powershell
python -m pytest -q
npm --prefix frontend test
npm --prefix frontend run build
node frontend/tests/smoke.mjs
```

后端测试使用内存 SQLite。最后一条在安装 Edge 的机器上使用临时 SQLite 和本机 18239 端口，执行注册、任务管理、移动端、主题、统计、完整一分钟计时和退出测试。截图位于 `.tmp/`。
