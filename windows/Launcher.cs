using System;
using System.IO;
using System.Threading;
using System.Diagnostics;
using System.Drawing;
using System.Windows.Forms;

class Launcher : Form {
    static readonly string home = Directory.GetParent(Paths.Here.TrimEnd('\\')).FullName;
    static readonly bool portable = File.Exists(Path.Combine(Paths.Here, "portable.flag"));
    static readonly string data = Path.Combine(portable ? home : Path.Combine(Paths.Local, "TaskFlow"), "Data");
    static EventWaitHandle wake;
    static bool probe;
    readonly Process child = new Process();
    readonly Label status = new Label();
    readonly ComboBox ips = new ComboBox();
    readonly Button open = new Button(), lan = new Button(), scan = new Button();
    readonly System.Windows.Forms.Timer timer = new System.Windows.Forms.Timer();
    bool ready, closing, enabled;
    string address;
    static void Fail(string text) {
        if (probe) Console.Error.WriteLine(text);
        else MessageBox.Show(text, "TaskFlow", MessageBoxButtons.OK, MessageBoxIcon.Warning);
    }
    [STAThread]
    static int Main(string[] args) {
        probe = portable && Array.IndexOf(args, "--probe") >= 0;
        Application.EnableVisualStyles();
        string name = Paths.MutexName(home);
        bool first;
        using (var guard = new Mutex(true, name, out first)) {
            if (!first) {
                if (!probe) {
                    try { using (var e = EventWaitHandle.OpenExisting(name + "-open")) e.Set(); }
                    catch (WaitHandleCannotBeOpenedException) { Fail("正在启动或更新，请稍后再试。"); }
                }
                return 2;
            }
            using (wake = new EventWaitHandle(false, EventResetMode.AutoReset, name + "-open")) {
                try {
                    var form = new Launcher();
                    Application.Run(form);
                    return form.ready ? 0 : 1;
                } catch (Exception e) {
                    Fail("程序启动失败，请检查安装文件和数据目录权限。\n" + e.Message);
                    return 1;
                }
            }
        }
    }
    T Add<T>(T control, string text, int x, int y, int w, int h) where T:Control {
        control.Text = text;
        control.SetBounds(x,y,w,h);
        Controls.Add(control);
        return control;
    }
    Launcher() {
        Text = "TaskFlow  " + Paths.Version;
        Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
        Font = new Font("Microsoft YaHei UI", 10);
        BackColor = Color.White;
        AutoScaleMode = AutoScaleMode.Dpi;
        StartPosition = FormStartPosition.CenterScreen;
        FormBorderStyle = FormBorderStyle.FixedSingle;
        MaximizeBox = false;
        ClientSize = new Size(488,322);
        Add(new Label(),"TaskFlow",24,17,235,42).Font = new Font(Font.FontFamily,19,FontStyle.Bold);
        Add(status,"正在准备本机工作区…",26,68,440,29);
        Add(open,"打开工作区",26,103,215,43).Click += delegate { Send("OPEN"); };
        open.BackColor = Color.FromArgb(92,74,200);
        open.FlatStyle = FlatStyle.Flat;
        open.ForeColor = Color.White;
        Add(new Button(),"查看数据目录",254,103,207,43).Click += delegate {
            if (Directory.Exists(data)) Process.Start("explorer.exe", "\"" + data + "\"");
        };
        Add(new Label(),"手机同步  ·  仅在可信私人网络开启",26,169,435,26);
        Add(scan,"查找地址",26,201,97,35).Click += delegate { Send("LIST"); };
        Add(ips,"",130,204,166,33).DropDownStyle = ComboBoxStyle.DropDownList;
        Add(lan,"开启局域网同步",305,201,156,35).Click += delegate {
            if (!enabled && ips.SelectedItem == null) return;
            lan.Enabled = false;
            Send(enabled ? "OFF" : "LAN " + ips.SelectedItem);
        };
        Add(new Label(),"关闭此窗口将停止本机服务和手机同步。",26,271,330,31);
        Add(new Button(),"退出",366,262,95,36).Click += delegate { Close(); };
        scan.Enabled = open.Enabled = lan.Enabled = false;
        Shown += delegate {
            if (probe) Hide();
            Start();
        };
        FormClosing += delegate {
            closing = true;
            timer.Stop();
            if (child.StartInfo.FileName == "" || child.HasExited) return;
            try { child.StandardInput.Close(); } catch (IOException) {}
            if (!child.WaitForExit(10000) && !child.HasExited) {
                Fail("服务仍在完成写入，请稍后再启动。");
            }
        };
    }
    void Send(string line) {
        if (closing || !ready) return;
        try { child.StandardInput.WriteLine(line); } catch (IOException) { Close(); }
    }
    void Start() {
        var info = child.StartInfo;
        info.FileName = Path.Combine(Paths.Here, "python", "python.exe");
        info.WorkingDirectory = Paths.Here;
        info.Arguments = "-I -B -u desktop.py \"" + data + "\"";
        info.UseShellExecute = false;
        info.CreateNoWindow = true;
        info.RedirectStandardInput = info.RedirectStandardOutput = info.RedirectStandardError = true;
        child.OutputDataReceived += delegate(object sender, DataReceivedEventArgs e) {
            if (e.Data != null && !closing) BeginInvoke(new Action<string>(Receive), e.Data);
        };
        child.ErrorDataReceived += delegate(object sender, DataReceivedEventArgs e) {
            if (probe && e.Data != null) Console.Error.WriteLine(e.Data);
        };
        try { child.Start(); } catch (Exception e) {
            Fail("本机服务无法启动，请重新运行安装程序。\n" + e.Message);
            info.FileName = "";
            Close();
            return;
        }
        child.BeginOutputReadLine();
        child.BeginErrorReadLine();
        var clock = Stopwatch.StartNew();
        timer.Interval = 300;
        timer.Tick += delegate {
            if (child.HasExited || (!ready && clock.Elapsed.TotalSeconds > 75)) {
                Fail("本机服务无法运行。请检查磁盘空间、数据目录权限或是否有其他实例。请保留数据目录。\n" + data);
                Close();
            } else if (wake.WaitOne(0)) {
                WindowState = FormWindowState.Normal;
                Activate();
                if (ready) Send("OPEN");
            }
        };
        timer.Start();
        if (probe) {
            var input = new Thread(delegate() {
                string cmd;
                while ((cmd = Console.ReadLine()) != null && cmd != "EXIT") {
                    if (cmd == "OPEN") BeginInvoke(new Action(open.PerformClick));
                }
                if (!closing) BeginInvoke(new Action(Close));
            });
            input.IsBackground = true;
            input.Start();
        }
    }
    void Receive(string line) {
        if (closing) return;
        if (line.StartsWith("READY ")) {
            address = line.Substring(6);
            ready = scan.Enabled = open.Enabled = true;
            status.Text = "仅本机可用  ·  " + address;
            if (probe) Send("OPEN");
            else open.PerformClick();
        } else if (line.StartsWith("URL ") && address != null &&
                   line.StartsWith("URL " + address + "#desktop=")) {
            if (probe) Console.WriteLine(line.Substring(4));
            else {
                try { Process.Start(new ProcessStartInfo(line.Substring(4)) { UseShellExecute = true }); }
                catch { Fail("无法打开默认浏览器，请在 Windows 设置中选择默认浏览器后重试。"); }
            }
        } else if (line.StartsWith("IPS")) {
            ips.Items.Clear();
            foreach (var item in line.Substring(3).Trim().Split(' ')) if (item.Length > 0) ips.Items.Add(item);
            if (ips.Items.Count > 0) ips.SelectedIndex = 0;
            else Fail("未找到私人 IPv4 地址，请连接家庭 Wi-Fi 后重试。");
            lan.Enabled = ips.Items.Count > 0;
        } else if (line == "LAN_ERROR") {
            lan.Enabled = true;
            Fail("同步无法启动，请检查所选网络和 8766 端口。仅本机工作区仍可使用。");
        } else if (line.StartsWith("LAN ") || line == "OFF") {
            enabled = line != "OFF";
            lan.Enabled = true;
            scan.Enabled = ips.Enabled = !enabled;
            lan.Text = enabled ? "关闭局域网同步" : "开启局域网同步";
            status.Text = enabled ? "局域网同步已开启  ·  " + line.Substring(4) + ":8766" : "仅本机可用  ·  " + address;
        }
    }
}
