# TaskFlow 3.12 本地发布候选 RC1

## 安装和使用

1. Windows 10/11 x64 需要 .NET Framework 4.8 和现代默认浏览器，无需 WebView2、Python、Node.js 或数据库。双击 TaskFlow-3.12.0-RC1-Setup.exe，确认安装到当前用户目录。安装包尚未签名，Windows SmartScreen 可能提示未知发布者。请核实来源与 SHA-256，不能确认时取消，不要关闭系统防护。
2. 从桌面或开始菜单打开 TaskFlow。启动窗口准备好后，浏览器进入本机工作区，无需注册或联网。请允许会话存储。关闭浏览器不会退出服务。点击「退出」或关闭启动窗口会停止本机服务和同步。页面关闭、会话过期或端口变化后，请从启动窗口点「打开工作区」。请勿分享带有临时凭据的地址。
3. 手机使用 TaskFlow-Mobile-3.12.apk。更新前先导出加密备份并确认可以预览。使用原签名覆盖升级，遇到签名不一致请停止。不要卸载或清除旧版数据。
4. 同步时在启动窗口点击「查找地址」，选择和手机同一可信私人网络的 IPv4 地址，再点「开启局域网同步」。在电脑工作区打开「跨端同步」生成配对码，手机进入「我的 → 跨端同步」，核对后确认合并。每次启动默认关闭局域网。关闭同步与撤销配对是两个操作。局域网端口 8766 忙时，工作区仍可本机使用。

## 升级、备份和卸载

程序位于 %LOCALAPPDATA%\Programs\TaskFlow，数据保存在 %LOCALAPPDATA%\TaskFlow\Data。点击「查看数据目录」可定位。数据库是本地 SQLite，目录含有本机密钥，请勿公开分享。独立使用默认通过 127.0.0.1 的 18765 端口，被占用时选择其他端口。

优先通过数据安全中心导出加密备份，密码另存。完整目录备份需要先退出启动器。更新前退出并运行新安装程序。数据库版本变化时会先尝试创建 pre-upgrade 快照，失败时停止启动。从 Windows 设置的「应用」卸载 TaskFlow，数据会保留。重新安装可继续使用。

3.12 不会扫描开发版 .local。普通加密备份可迁移任务、项目和已保存的专注记录，但不能继承原电脑账号的配对身份。已绑定旧电脑的手机请保留原工作区，勿仅靠普通导入换绑。浏览器本地计时状态按端口隔离，迁移前请在原页面完成记录、重试保存并核对统计。

## 发行前实测清单

- 在无开发工具的其他 Windows 10/11 x64 电脑上，验收默认安装界面、两个快捷方式、默认浏览器、重复启动、系统重启、更新和 Windows 设置卸载。复核非管理员权限、中文路径、高 DPI 和数据保留。
- 在不同品牌专用安卓测试机从原签名版本升级，核对任务、项目、专注记录、备份预览、组件、锁屏提醒、重启和 QQ 多聊天。
- 在真实私人 Wi-Fi 验证配对、断网重连、冲突选择、撤销授权、加密备份及异机恢复。仅使用合成数据。正式分发前复核第三方许可、Windows 代码签名、来源及校验值。

## 开发者构建和验证

构建机需 Windows x64、.NET Framework 4.8 编译器、Python、Node.js、项目依赖和 Edge。将 python.org 的 python-3.13.12-embed-amd64.zip 放在 .tmp 目录。用空的 .tmp/windows-wheels 目录下载锁定的依赖。打包脚本核对压缩包与依赖的哈希。

```powershell
python -m pip download --only-binary=:all: --platform win_amd64 --implementation cp --python-version 3.13 --abi cp313 --no-deps --require-hashes -r windows/wheels.txt -d .tmp/windows-wheels
npm.cmd --prefix frontend run build
python windows/build.py
node windows/accept.mjs
```

验收脚本复制安装包到临时目录，使用同一程序的隔离安装分支。快捷方式与数据留在临时目录，跳过真实注册表和桌面。测试浏览器接管启动器生成的一次性入口，不修改默认浏览器。
