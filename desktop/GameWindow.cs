using System;
using System.IO;
using System.ComponentModel;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Input;
using System.Windows.Markup;
using System.Windows.Media;
using System.Windows.Threading;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.Wpf;

internal sealed class GameWindow : Window {
    readonly Grid root;
    readonly Uri target;
    readonly string data;
    readonly DispatcherTimer timeout=new DispatcherTimer();
    WebView2 view;
    bool closed, ready, closing, allowClose, fullscreen;
    WindowState restored;

    T Part<T>(string name) where T:class { return (T)root.FindName(name); }
    internal GameWindow(string profile, Uri address, ImageSource icon) {
        target=address;
        data=GameBrowser.DirectoryFor(profile,address);
        string mode=target.IsFile?"离线人机":"在线联机";
        Title="越界行动   ·   "+mode+"     |     F11 全屏     ·     关闭窗口返回首页";
        Icon=icon;
        WindowStartupLocation=WindowStartupLocation.CenterScreen;
        Width=Math.Min(SystemParameters.WorkArea.Width,1360);
        Height=Math.Min(SystemParameters.WorkArea.Height,820);
        MinWidth=Math.Min(820,Width);
        MinHeight=Math.Min(490,Height);
        WindowState=WindowState.Maximized;
        FontFamily=new FontFamily("Microsoft YaHei UI, Microsoft YaHei, Segoe UI");
        Background=new SolidColorBrush(Color.FromRgb(7,23,41));
        using (Stream s=typeof(GameWindow).Assembly.GetManifestResourceStream("game.xaml"))
            root=(Grid)XamlReader.Load(s);
        Content=root;
        Part<TextBlock>("Mode").Text=" /    "+mode;
        Part<Button>("Return").Click+=delegate { Close(); };
        Part<Button>("Retry").Click+=delegate { LoadGame(); };
        Part<Button>("Runtime").Click+=delegate {
            try {
                Clipboard.SetText("https://developer.microsoft.com/microsoft-edge/webview2/#download-section");
                Part<Button>("Runtime").Content="已复制下载链接";
            } catch (Exception) { Part<Button>("Runtime").Content="复制失败，请重试"; }
        };
        timeout.Interval=TimeSpan.FromSeconds(55);
        timeout.Tick+=delegate {
            Fail("载入超时",target.IsFile?"请检查游戏文件是否完整。":"请检查网络和服务器地址，然后重试。");
        };
        Loaded+=delegate { LoadGame(); };
        PreviewKeyDown+=OnKey;
        Closing+=OnClosing;
        Closed+=delegate { closed=true; Reset(); };
    }
    void Reset() {
        timeout.Stop();
        ready=false;
        var previous=view;
        view=null;
        if(previous!=null) {
            root.Children.Remove(previous);
            previous.Dispose();
        }
    }
    void Panel(string title,string message,bool error,bool runtime=false) {
        Part<Grid>("Panel").Visibility=Visibility.Visible;
        Part<TextBlock>("Step").Text=title;
        Part<TextBlock>("Detail").Text=message;
        Part<Button>("Retry").Visibility=error?Visibility.Visible:Visibility.Collapsed;
        Part<Button>("Runtime").Visibility=runtime?Visibility.Visible:Visibility.Collapsed;
        Part<ProgressBar>("Progress").IsIndeterminate=!error;
        Part<ProgressBar>("Progress").Visibility=error?Visibility.Hidden:Visibility.Visible;
    }
    void Fail(string title,string hint,bool runtime=false) {
        if(closed)return;
        timeout.Stop();
        ready=false;
        SetFull(false);
        var old=view;
        if(old!=null) {
            view=null;
            old.Visibility=Visibility.Hidden;
            // Defer disposal until after any WebView2 COM event has returned.
            Dispatcher.BeginInvoke(new Action(delegate {
                root.Children.Remove(old);
                old.Dispose();
            }));
        }
        Panel(title,hint,true,runtime);
        Part<Button>("Retry").Focus();
    }
    async void LoadGame() {
        if(closed||view!=null)return;
        Panel("正在启动游戏","正在加载独立的 WebView2 环境。",false);
        timeout.Start();
        var current=new WebView2();
        view=current;
        try {
            current.Visibility=Visibility.Hidden;
            current.DefaultBackgroundColor=System.Drawing.Color.FromArgb(7,23,41);
            root.Children.Add(current);
            var environment=await GameBrowser.Create(data);
            if(current!=view)return;
            await current.EnsureCoreWebView2Async(environment);
            if(current!=view)return;
            GameBrowser.Configure(current,target);
            var core=current.CoreWebView2;
            core.NavigationStarting+=(s,e)=>{
                if(current==view && e.Cancel && !ready)
                    Fail("已拦截站外跳转","请返回首页，直接填写房主提供的最终 HTTPS 站点地址。");
            };
            core.ContainsFullScreenElementChanged+=delegate {
                if(current==view)SetFull(core.ContainsFullScreenElement);
            };
            core.ProcessFailed+=(s,e)=>{
                if(current==view && (e.ProcessFailedKind==CoreWebView2ProcessFailedKind.BrowserProcessExited ||
                    e.ProcessFailedKind==CoreWebView2ProcessFailedKind.RenderProcessExited))
                    Fail("游戏进程已中断","请重试并重新进入游戏。联机时请确认原战局仍在进行。");
            };
            core.NavigationCompleted+=async (s,e)=>{
                if(current!=view || e.WebErrorStatus==CoreWebView2WebErrorStatus.OperationCanceled)return;
                if(!e.IsSuccess || e.HttpStatusCode>=400) {
                    string code=e.HttpStatusCode>=400?"HTTP "+e.HttpStatusCode:e.WebErrorStatus.ToString();
                    Fail(target.IsFile?"无法加载离线游戏":"无法连接联机服务器",
                        (target.IsFile?"请检查安装目录中的 index.html。":"请检查服务器网址、网络和 HTTPS 证书。")+"  ("+code+")");
                    return;
                }
                try {
                    var ok=await core.ExecuteScriptAsync(
                        "!!(document.getElementById('world') && document.getElementById('lobby') && document.getElementById('start')"+
                        (target.IsFile?"":" && document.querySelector('meta[name=breakline-center]')")+")");
                    if(current!=view || ready)return;
                    if(ok!="true") {
                        Fail("没有找到游戏大厅",target.IsFile?"请重新安装客户端或完整解压游戏文件。":"请返回首页，核对房主提供的游戏服务器根网址。");
                        return;
                    }
                    timeout.Stop();
                    ready=true;
                    Part<Grid>("Panel").Visibility=Visibility.Collapsed;
                    Part<ProgressBar>("Progress").IsIndeterminate=false;
                    current.Visibility=Visibility.Visible;
                    current.Focus();
                } catch(Exception) { if(current==view)Fail("游戏载入中断","请重试，或返回首页检查游戏设置。"); }
            };
            Panel(target.IsFile?"正在加载离线大厅":"正在连接联机大厅",
                target.IsFile?"正在从本机读取游戏文件。":"正在从已保存的服务器加载游戏。",false);
            core.Navigate(target.AbsoluteUri);
        } catch (WebView2RuntimeNotFoundException) {
            if(current==view)Fail("需要 WebView2 运行时","请从微软网站安装 Evergreen WebView2 运行时，安装完成后重试。",true);
        } catch (Exception) {
            if(current==view)Fail("无法启动 WebView2","请更新 WebView2 运行时，并确认客户端文件完整、用户目录可写。",true);
        }
    }
    void OnKey(object sender, KeyEventArgs e) {
        if(e.Key==Key.Escape && !ready) { e.Handled=true;Close();return; }
        if(e.Key!=Key.F11||!ready)return;
        e.Handled=true;
        if(e.IsRepeat)return;
        Dispatcher.BeginInvoke(new Action(ToggleFull));
    }
    async void ToggleFull() {
        if(!ready || view==null)return;
        try {
            if(view.CoreWebView2.ContainsFullScreenElement)
                await view.ExecuteScriptAsync("if(document.fullscreenElement)document.exitFullscreen()");
            else SetFull(!fullscreen);
        } catch(Exception) { if(!closed)SetFull(false); }
    }
    void SetFull(bool value) {
        if(fullscreen==value||closed)return;
        fullscreen=value;
        if(value)restored=WindowState;
        WindowState=WindowState.Normal;
        WindowStyle=value?WindowStyle.None:WindowStyle.SingleBorderWindow;
        ResizeMode=value?ResizeMode.NoResize:ResizeMode.CanResize;
        WindowState=value?WindowState.Maximized:restored;
        if(ready&&view!=null)view.Focus();
    }
    void OnClosing(object sender,CancelEventArgs e) {
        if(allowClose||!ready)return;
        e.Cancel=true;
        if(closing)return;
        closing=true;
        Dispatcher.BeginInvoke(new Action(ConfirmClose));
    }
    async void ConfirmClose() {
        bool playing=true;
        try {
            var check=view.ExecuteScriptAsync("['game','waitingRoom','battleLoading'].some(id=>document.getElementById(id)?.getClientRects().length>0)");
            if(await System.Threading.Tasks.Task.WhenAny(check,System.Threading.Tasks.Task.Delay(1200))==check)
                playing=(await check)!="false";
        } catch(Exception) {}
        if(closed)return;
        closing=false;
        if(playing && MessageBox.Show(this,"关闭窗口会离开当前战局。确定返回客户端首页吗？",
            "越界行动",MessageBoxButton.YesNo,MessageBoxImage.Question,MessageBoxResult.No)!=MessageBoxResult.Yes)return;
        allowClose=true;
        Close();
    }
}
