# TaskFlow 2.2 安卓独立版

## 安装和使用

1. 将本地生成的 `dist/TaskFlow-Mobile-2.2.apk` 传到自己的安卓手机，用系统安装器打开。安装前请核实文件来源。要求 Android 9 及以上和提供现代网页支持的 Android System WebView，建议先更新 WebView。启动图标名称为 **TaskFlow**，包名为 `local.taskflow.mobile`。
2. 打开就能使用，无需注册、电脑、同一 Wi-Fi 或大模型。底部有「今天」「全部」「＋」「QQ 收件箱」「我的」，左上角菜单包含项目、专注、统计和回收站。试试断网添加一条任务，再关闭、重新打开，检查「全部」里的记录。
3. 如需到期通知，在「我的」中开启系统任务提醒，在具体任务中填写截止时间并选择提醒提前量。此权限与读取 QQ 通知相互独立。系统未允许通知时仍可在打开的页面中看到提醒。安卓使用[非精确定时](https://developer.android.com/develop/background-work/services/alarms)，省电、强行停止应用及厂商后台策略可能造成延迟或漏发。应用会在重启或重新打开时检查，补发最近两小时内未发出的提醒。番茄钟结束后需要回到应用查看记录。
4. 单机数据库位于应用私有目录。手机独立版与电脑端各自保存任务，当前没有自动同步、导入电脑任务或云端备份。卸载、清除应用数据或更换手机都会失去本机记录。更新应用时请保留相同包名和签名并覆盖安装。

旧版 `TaskFlow-QQ-2.1.apk` 的名称是「TaskFlow 通知助手」，负责向电脑发送通知。它可与独立版并存。如果只想在本机处理 QQ，请关闭旧助手的通知使用权，避免旧助手仍向已配对的电脑发送消息。旧版说明见[电脑端接入](qq.md)。

## 让 QQ 消息生成任务

- **先试用**　在「QQ 收件箱 → 手动导入」粘贴“请大家明天下午三点前提交实验报告”。手动导入不需要通知使用权，始终先进入「待确认」。选择「核对并加入」即可编辑标题、优先级和截止时间。任务带有 QQ 标签，出现在「全部」和对应日期的清单。
- **开启自动识别**　在「QQ 收件箱 → 连接设置」逐行填写好友或群聊的系统通知标题，保存设置。建议先用逐条确认模式，不要使用通用标题“QQ”。点击「开启通知使用权」，在系统设置中核实应用名称后授权。系统授权覆盖其他应用的通知，请只在自己的手机和获准的聊天中使用。系统限制授权时仍可手动导入。
- **测试真实通知**　保持手机 QQ 联网并允许显示通知正文。让名单内的聊天发送一条无敏感信息的新任务请求。应用只读取系统交付的[新通知](https://developer.android.com/reference/android/service/notification/NotificationListenerService)，不截屏、不查询聊天历史。手机 QQ 包名必须为 `com.tencent.mobileqq`。打开聊天、免打扰、隐藏正文、非标准标题、系统限制后台活动等都可能造成漏收。
- **自动创建**　选择「智能模式」并保存。明确请求含确定的未来日期和时刻、通知新鲜且无明显歧义时，才会直接生成任务，可从「已加入」查看。取消、延期和疑问句需人工判断，不会自动改动原任务。时间按北京时间解析，显示按手机系统时区。同一来源、同一天的相同内容只处理一次。
- **关闭**　清空名单并保存即可停止自动识别。也可在系统设置中撤销通知使用权。授权不影响普通任务的使用。

本版本未声明网络权限。程序只处理名单匹配的 QQ 通知，保存建议字段、来源、接收时间和去重摘要。标题可能保留原句。敏感词过滤和规则识别均可能出错。忽略建议或彻底删除已加入的任务后，相应的建议正文和来源也会删除。

## Windows 上从源码构建

需要 Python 3.11+、Node.js 24、JDK 17 或更高版本、Android SDK Platform 35 和 Build Tools 35.0.0。设置 `JAVA_HOME` 和 `ANDROID_HOME` 后，从仓库根目录执行

```powershell
npm --prefix frontend ci
python android/build.py --mobile
```

打包脚本在独立临时目录生成手机页面，使用 [WebView 本地内容](https://developer.android.com/develop/ui/views/layout/webapps/load-local-content)和应用自有 SQLite 数据库，校验 APK 签名并输出清单信息。默认命令 `python android/build.py` 仍生成旧助手。签名文件在 `.local/` 内，请自己妥善保管，不要提交。安装包、签名和测试输出均不入库。

## 离线回归测试

先完成签名构建。以下命令仅在首次准备测试依赖时需要下载。测试使用本地 Java 和 Node.js 内置 SQLite，界面测试使用本机 Edge 的无头模式。测试脚本校验 JAR 摘要，读取 APK 中的真实页面，使用模拟的 Android 系统接口，不会读取手机通知。

```powershell
New-Item -ItemType Directory -Force .tmp | Out-Null
Invoke-WebRequest -Uri 'https://repo.maven.apache.org/maven2/com/vaadin/external/google/android-json/0.0.20131108.vaadin1/android-json-0.0.20131108.vaadin1.jar' -OutFile .tmp/android-json.jar
node frontend/tests/mobile.mjs
```

只测业务逻辑时可加 `--core-only`。真机验收还需要检查安装、系统返回键、软键盘、授权与撤销、锁屏时的 QQ 通知、到期提醒及重启后的数据保留。
