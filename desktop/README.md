# 越界行动 Windows 客户端

适用于 Windows 10 / 11 x64，需要 .NET Framework 4.8、新版 [Microsoft Edge WebView2 Evergreen 运行时](https://developer.microsoft.com/microsoft-edge/webview2/#download-section) 和支持 WebGL 2 的显卡驱动。客户端没有捆绑完整的浏览器运行时。缺少运行时会显示安装提示，安装完成后点「重试」。

## 玩家使用

在 [v2.0.0-accounts.5 发行页](https://github.com/zjx140/breakline-arena/releases/tag/v2.0.0-accounts.5) 选择安装包，或完整解压便携版后运行 `BREAKLINE.exe`。升级前关闭正在运行的客户端。安装包按当前 Windows 用户安装，便携版和安装版共用这个用户的游戏数据。

- **在线联机**　首次输入房主提供的 HTTPS 根网址，例如 `https://play.example.com`。请核对地址，客户端从这个站点获取游戏并在其中登录。下次会记住网址，可以在首页修改或忘记。
- **离线人机**　直接读取同目录的 `index.html`。保留完整文件夹，避免单独移动可执行文件。
- **游戏窗口**　F11 可切换全屏，进入战局后点击画面锁定鼠标，Esc 可释放鼠标，P 可暂停。关闭窗口回到首页。离开未完成的战局可能失去进度。
- **账号与存档**　原浏览器的登录信息、离线存档和设置不会自动导入。在同一服务器登录原账号，仍能访问自己的好友、金币和战绩。使用公共电脑请在游戏内退出账号，「忘记网址」只清除启动入口。

客户端在 `%LOCALAPPDATA%\BREAKLINE\Player` 下保存当前用户的数据。上一版的 `server.txt` 可以继续使用。离线数据放在 `WebView2\Offline`，联机按站点分开存放在 `WebView2\Online`。卸载保留这些数据。请勿公开分享此目录。

## 工作方式

游戏在 WPF 窗口的 WebView2 控件中运行。客户端关闭 WebView2 的浏览器扩展支持、密码保存和表单自动填充，阻止站外网页跳转、弹窗、下载和外部程序调用。运行时自身可能带有微软的内置组件。站点与客户端之间没有开放宿主对象或网页消息接口。

联机直接加载指定站点当前的游戏版本，沿用中心服务和 WebRTC 直连流程。客户端不提供数据库连接，也不改变网络穿透条件。需要自建服务器时可使用 [上一版的 Windows 和 Docker 服务端](https://github.com/zjx140/breakline-arena/releases/tag/v2.0.0-accounts.4)。

## 开发与验证

在 Windows x64 上使用 PowerShell 7.2 以上版本、Node.js、.NET Framework 4.8 和系统自带的 64 位 C# 编译器。从仓库根目录运行以下命令，游戏与插画取自仓库的 `index.html` 和 `assets/harbor.png`。

```powershell
./desktop/build.ps1
./desktop/tests/run.ps1
```

构建脚本下载固定版本的 Microsoft.Web.WebView2 NuGet 包并核对 SHA-256。可用 `-NugetPackage` 指定已下载的包。生成的客户端位于 `.qa/desktop/player`，便携版和校验文件位于 `.qa/desktop/dist`。生成安装包还需要 Unicode NSIS 3，执行下面的命令并按实际安装位置调整路径。

```powershell
./desktop/build.ps1 -Installer -NsisRoot "${env:ProgramFiles(x86)}\NSIS"
./desktop/tests/run.ps1
```

测试读取生成的客户端程序集，检查启动界面、网址校验与记忆、离线和站点数据隔离、页面导航与资源来源，以及发行文件摘要。测试不访问正式站。发布前还应在真实 WebView2 中检查离线 3D 对战、鼠标锁定、全屏、登录、双人直连和关闭窗口返回首页。
