using System;
using System.IO;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Input;
using System.Windows.Markup;
using System.Windows.Media;
using System.Windows.Media.Imaging;
using System.Reflection;
using System.Text;
using System.Text.RegularExpressions;

[assembly:AssemblyTitle("越界行动 · BREAKLINE")]
[assembly:AssemblyDescription("BREAKLINE WebView2 游戏客户端")]
[assembly:AssemblyProduct("BREAKLINE Arena")]
[assembly:AssemblyVersion("2.0.0.5")]
[assembly:AssemblyFileVersion("2.0.0.5")]
[assembly:AssemblyInformationalVersion("2.0.0-accounts.5")]

internal sealed class Launcher {
    readonly Window window;
    readonly string file;
    readonly string localGame;
    readonly string profile;
    readonly Action<string> open;
    readonly TextBox address;
    string saved;

    static Stream Asset(string name) {
        return typeof(Launcher).Assembly.GetManifestResourceStream(name);
    }
    static BitmapFrame ImageFile(string name) {
        using (Stream stream = Asset(name)) {
            BitmapFrame frame = BitmapFrame.Create(stream, BitmapCreateOptions.PreservePixelFormat, BitmapCacheOption.OnLoad);
            frame.Freeze();
            return frame;
        }
    }
    T Find<T>(string name) where T:class { return (T)window.FindName(name); }
    void ButtonAction(string name, Action action) {
        Find<Button>(name).Click += delegate { action(); };
    }
    internal static string Normalize(string input) {
        if (String.IsNullOrWhiteSpace(input)) return null;
        string text = input.Trim();
        if (text.Length>512 || !Regex.IsMatch(text, @"\Ahttps://[^\\/@?#\s%]+/?\z",RegexOptions.IgnoreCase|RegexOptions.CultureInvariant)) return null;
        Uri uri;
        if (!Uri.TryCreate(text, UriKind.Absolute, out uri) || uri.Scheme!="https" ||
            !String.IsNullOrEmpty(uri.UserInfo) || uri.HostNameType==UriHostNameType.Unknown ||
            uri.HostNameType==UriHostNameType.Basic || uri.Port<1 || uri.Host.Length==0 ||
            uri.AbsolutePath!="/" || uri.Query!="" || uri.Fragment!="") return null;
        return uri.GetLeftPart(UriPartial.Authority);
    }
    internal Window Screen { get { return window; } }
    internal Launcher(string profile, string local, Action<string> opener) {
        this.profile=profile; open=opener??OpenGame; localGame=local; file=Path.Combine(profile,"server.txt");
        using (Stream layout=Asset("launcher.xaml")) window=(Window)XamlReader.Load(layout);
        window.Icon=ImageFile("icon.ico");
        Find<Image>("Artwork").Source=ImageFile("harbor.png");
        double ratio=Math.Min(1,Math.Min((SystemParameters.WorkArea.Width-20)/828,(SystemParameters.WorkArea.Height-20)/504));
        window.Width=Math.Max(350,828*ratio);
        window.Height=Math.Max(213,504*ratio);
        address=Find<TextBox>("Address");
        try {
            if (File.Exists(file)&&new FileInfo(file).Length<=2048) saved=Normalize(File.ReadAllText(file,Encoding.UTF8));
        } catch (IOException) { saved=null; }
          catch (UnauthorizedAccessException) { saved=null; }
        Find<Grid>("Drag").MouseLeftButtonDown+=(s,e)=>{
            if (e.LeftButton==MouseButtonState.Pressed) window.DragMove();
        };
        ButtonAction("Close",window.Close);
        ButtonAction("Minimize",delegate { window.WindowState=WindowState.Minimized; });
        ButtonAction("Change",Edit);
        ButtonAction("Online",delegate { if(saved==null) Edit(); else Launch(saved); });
        ButtonAction("Offline",delegate {
            if(!File.Exists(localGame)) { Notify("找不到游戏文件，请修复安装或重新解压完整目录。");return; }
            Launch(localGame);
        });
        ButtonAction("Back",Home);
        ButtonAction("Clear",delegate{
            try {
                if (File.Exists(file)) File.Delete(file);
                saved=null;address.Clear();Home();Notify("已忘记联机网址。");
            } catch (Exception) { Warn("无法清除网址，请检查当前用户的数据目录权限。"); }
        });
        ButtonAction("Connect",delegate {
            string target=Normalize(address.Text);
            if(target==null) { Warn("请输入完整的 HTTPS 站点地址，不含路径、用户名、密码或查询参数。");address.Focus();return; }
            try {
                Directory.CreateDirectory(Path.GetDirectoryName(file));
                File.WriteAllText(file,target,new UTF8Encoding(false));
                saved=target;
            } catch (Exception) { Warn("无法保存网址，请检查当前用户的数据目录权限。");return; }
            Home();Launch(saved);
        });
        window.KeyDown+=(s,e)=>{
            if(e.Key!=Key.Escape)return;
            e.Handled=true;
            if (Find<Border>("Config").IsVisible) Home();else window.Close();
        };
        Home();
    }
    void Notify(string text) { Find<TextBlock>("Notice").Text=text; }
    void Warn(string text) {
        TextBlock hint=Find<TextBlock>("Hint");
        hint.Text=text;
        hint.Foreground=new SolidColorBrush(Color.FromRgb(255,182,135));
    }
    void Edit() {
        Notify("");
        Find<StackPanel>("Home").Visibility=Visibility.Collapsed;
        Find<Border>("Config").Visibility=Visibility.Visible;
        address.Text=saved??"https://";
        Find<Button>("Clear").Visibility=saved==null?Visibility.Hidden:Visibility.Visible;
        TextBlock hint=Find<TextBlock>("Hint");
        hint.Text="例如 https://play.example.com。请核对网址，仅连接你信任的服务器。首次联机需要在客户端内登录。";
        hint.Foreground=new SolidColorBrush(Color.FromRgb(172,204,230));
        address.Focus();
        address.SelectAll();
    }
    void Home() {
        Find<Border>("Config").Visibility=Visibility.Collapsed;
        Find<StackPanel>("Home").Visibility=Visibility.Visible;
        Find<TextBlock>("Site").Text=saved??"尚未设置联机网址";
        Find<TextBlock>("Site").ToolTip=saved;
        Find<TextBlock>("EditLabel").Text=saved==null?"设置网址  ›":"修改网址  ›";
        Notify("");
    }
    void Launch(string target) {
        Notify("");
        try { open(target); }
        catch (Exception) {
            window.Show();
            Notify("无法打开游戏，请完整解压客户端或重新安装。");
        }
    }
    void OpenGame(string target) {
        var game=new GameWindow(profile,new Uri(target,UriKind.Absolute),window.Icon);
        game.Closed+=delegate {
            window.Show();
            window.Activate();
            Find<Button>(target==localGame?"Offline":"Online").Focus();
        };
        game.Show();
        window.Hide();
    }
    [STAThread]
    public static void Main() {
        // Do not inherit a development browser, a shared profile or extension switches.
        foreach (string key in new[]{"WEBVIEW2_USER_DATA_FOLDER","WEBVIEW2_BROWSER_EXECUTABLE_FOLDER",
                     "WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS","WEBVIEW2_WAIT_FOR_SCRIPT_DEBUGGER"})
            Environment.SetEnvironmentVariable(key,null,EnvironmentVariableTarget.Process);
        foreach (string dll in new[]{"Microsoft.Web.WebView2.Core.dll","Microsoft.Web.WebView2.Wpf.dll","WebView2Loader.dll"}) {
            if (File.Exists(Path.Combine(AppDomain.CurrentDomain.BaseDirectory,dll)))continue;
            MessageBox.Show("客户端文件不完整。请完整解压便携版，或重新运行安装程序。","越界行动",MessageBoxButton.OK,MessageBoxImage.Error);
            return;
        }
        var app=new Application();
        string profile=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"BREAKLINE","Player");
        string html=Path.Combine(AppDomain.CurrentDomain.BaseDirectory,"index.html");
        var player=new Launcher(profile,html,null);
        app.Run(player.Screen);
    }
}
