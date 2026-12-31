using System;
using System.IO;
using System.IO.Compression;
using System.Linq;
using System.Reflection;
using System.Diagnostics;
using System.Threading;
using System.Windows.Forms;
using Microsoft.Win32;

class Setup {
    const string RegistryPath = @"Software\Microsoft\Windows\CurrentVersion\Uninstall\TaskFlow.Desktop";
    static bool portable = false, quiet = false;
    static string home, program, exe, desktop, menu;
    const string marker = ".taskflow-program";
    static void Notice(string message) {
        if (quiet) Console.Error.WriteLine(message);
        else MessageBox.Show(message, "TaskFlow", MessageBoxButtons.OK, MessageBoxIcon.Information);
    }
    static void Shortcut(string link) {
        dynamic shell = Activator.CreateInstance(Type.GetTypeFromProgID("WScript.Shell"));
        dynamic shortcut = shell.CreateShortcut(link);
        if (File.Exists(link) && !String.Equals((string)shortcut.TargetPath,exe,StringComparison.OrdinalIgnoreCase))
            throw new IOException("已有同名快捷方式指向其他程序，请先另存该快捷方式。");
        shortcut.TargetPath = exe;
        shortcut.WorkingDirectory = program;
        shortcut.Description = "TaskFlow 本机工作区";
        shortcut.Save();
    }
    static void RemoveLink(string link) {
        if (!File.Exists(link)) return;
        dynamic shell = Activator.CreateInstance(Type.GetTypeFromProgID("WScript.Shell"));
        if (String.Equals((string)shell.CreateShortcut(link).TargetPath, exe, StringComparison.OrdinalIgnoreCase))
            File.Delete(link);
    }
    static void Register() {
        if (portable) { Shortcut(desktop); return; }
        bool hadLink = File.Exists(desktop);
        Shortcut(desktop);
        try { Shortcut(menu); }
        catch { if (!hadLink) RemoveLink(desktop); throw; }
        using (var key = Registry.CurrentUser.CreateSubKey(RegistryPath)) {
            key.SetValue("DisplayName", "TaskFlow");
            key.SetValue("DisplayVersion", Paths.Version);
            key.SetValue("DisplayIcon", exe);
            key.SetValue("InstallLocation", home);
            key.SetValue("UninstallString", "\"" + Path.Combine(program,"Uninstall.exe") + "\"");
            key.SetValue("NoModify", 1);
            key.SetValue("NoRepair", 1);
        }
    }
    static void CheckFolder(string dir) {
        if ((File.GetAttributes(dir) & FileAttributes.ReparsePoint) != 0)
            throw new IOException("安装文件夹是链接，已停止。");
    }
    static void Clean(string dir) {
        CheckFolder(dir);
        var manifest = Path.Combine(dir,marker);
        var prefix = Path.GetFullPath(dir) + "\\";
        foreach (var item in File.ReadAllLines(manifest)) {
            var file = Path.GetFullPath(Path.Combine(dir,item));
            if (!file.StartsWith(prefix,StringComparison.OrdinalIgnoreCase)) throw new IOException();
            if (!File.Exists(file)) continue;
            for (var parent = Path.GetDirectoryName(file); parent.Length >= dir.Length; parent = Path.GetDirectoryName(parent))
                CheckFolder(parent);
            File.Delete(file);
            var sub = Path.GetDirectoryName(file);
            while (sub.Length > dir.Length && !Directory.EnumerateFileSystemEntries(sub).Any()) {
                Directory.Delete(sub);
                sub = Path.GetDirectoryName(sub);
            }
        }
        File.Delete(manifest);
        if (!Directory.EnumerateFileSystemEntries(dir).Any()) Directory.Delete(dir);
    }
    static void Install() {
        Directory.CreateDirectory(home);
        CheckFolder(home);
        bool update = Directory.Exists(program);
        if (update) {
            CheckFolder(program);
            if (!File.Exists(Path.Combine(program,marker))) throw new IOException("目标目录不是安装版，请保留原文件。");
            if (new Version(File.ReadAllText(Path.Combine(program,"version.txt"))) > new Version(Paths.Version))
                throw new IOException("已安装较新版本，已阻止降级。");
        }
        var id = Guid.NewGuid().ToString("N");
        var staging = Path.Combine(home,"stage-" + id);
        var previous = Path.Combine(home,"old-" + id);
        using (var stream = Assembly.GetExecutingAssembly().GetManifestResourceStream("program"))
        using (var zip = new ZipArchive(stream, ZipArchiveMode.Read)) {
            zip.ExtractToDirectory(staging);
            if (portable) {
                File.Delete(Path.Combine(staging,"Uninstall.exe"));
                File.WriteAllText(Path.Combine(staging,"portable.flag"),"");
            }
            File.WriteAllLines(Path.Combine(staging,marker),zip.Entries.Select(e=>e.FullName)
                .Concat(portable ? new[]{"portable.flag"} : new string[0]));
        }
        bool movedPrevious = false, installed = false;
        try {
            if (update) {
                Directory.Move(program,previous);
                movedPrevious = true;
            }
            Directory.Move(staging,program);
            installed = true;
            Register();
        } catch {
            if (installed) Directory.Move(program,staging);
            if (movedPrevious) Directory.Move(previous,program);
            if (Directory.Exists(staging)) Clean(staging);
            throw;
        }
        if (update) Clean(previous);
    }
    static void Uninstall() {
        CheckFolder(home);
        if (!File.Exists(Path.Combine(program,marker))) throw new IOException("未找到有效的安装清单。");
        RemoveLink(desktop);
        if (!portable) {
            RemoveLink(menu);
            Registry.CurrentUser.DeleteSubKeyTree(RegistryPath,false);
        }
        Clean(program);
        if (!Directory.EnumerateFileSystemEntries(home).Any()) Directory.Delete(home);
    }
    [STAThread]
    static int Main(string[] args) {
        Application.EnableVisualStyles();
        try {
#if UNINSTALL
            if (!args.Contains("--finish")) {
                var copy = Path.Combine(Path.GetTempPath(),"TaskFlow-" + Guid.NewGuid().ToString("N") + ".exe");
                File.Copy(Application.ExecutablePath,copy);
                Process.Start(copy,"--finish " + Process.GetCurrentProcess().Id);
                return 0;
            }
            if (MessageBox.Show("卸载 TaskFlow？本机数据和备份将保留。","TaskFlow",
                MessageBoxButtons.OKCancel) != DialogResult.OK) return 0;
            try { Process.GetProcessById(Int32.Parse(args[1])).WaitForExit(5000); }
            catch (ArgumentException) {}
            bool remove = true;
#else
            portable = args.Contains("--portable");
            quiet = portable && args.Contains("--quiet");
            bool remove = portable && args.Contains("--uninstall");
#endif
            home = portable ? Path.Combine(Paths.Here,"TaskFlow") : Paths.Normal;
            program = Path.Combine(home,"program");
            exe = Path.Combine(program,"TaskFlow.exe");
            desktop = Path.Combine(portable ? home : Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory),"TaskFlow.lnk");
            menu = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Programs),"TaskFlow.lnk");
            bool first;
            using (var guard = new Mutex(true,Paths.MutexName(home),out first)) {
                if (!first) { Notice("请先在 TaskFlow 启动窗口点击退出，再继续安装或卸载。"); return 2; }
                if (remove) {
                    Uninstall();
                    if (!quiet) Notice("已卸载 TaskFlow，数据目录已保留。");
                    return 0;
                }
                if (!quiet && MessageBox.Show("安装或更新 TaskFlow " + Paths.Version + "？\n\n" + home +
                    "\n\n仅当前用户使用，保留独立数据目录，不导入开发版数据。", "TaskFlow 安装",
                    MessageBoxButtons.OKCancel) != DialogResult.OK) return 0;
                Install();
            }
            if (!quiet && MessageBox.Show("安装完成。现在打开 TaskFlow？","TaskFlow",
                MessageBoxButtons.YesNo) == DialogResult.Yes) Process.Start(exe);
            return 0;
        } catch (Exception e) {
            Notice("操作未完成，请退出程序并检查目录权限或可用空间。\n" + e.Message);
            return 1;
        }
    }
}
