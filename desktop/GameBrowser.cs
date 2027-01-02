using System;
using System.IO;
using System.Security.Cryptography;
using System.Text;
using System.Threading.Tasks;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.Wpf;

internal static class GameBrowser {
    // Only the installed standalone file or a normalized HTTPS origin is passed by Launcher.
    internal static string DirectoryFor(string profile,Uri target) {
        string root=Path.Combine(profile,"WebView2");
        if(target.IsFile)return Path.Combine(root,"Offline");
        if(target.Scheme!=Uri.UriSchemeHttps || Launcher.Normalize(target.AbsoluteUri)==null)
            throw new ArgumentException("Invalid server");
        using (var sha=SHA256.Create()) {
            byte[] hash=sha.ComputeHash(Encoding.UTF8.GetBytes(target.GetLeftPart(UriPartial.Authority)));
            return Path.Combine(root,"Online",BitConverter.ToString(hash,0,16).Replace("-",""));
        }
    }
    internal static async Task<CoreWebView2Environment> Create(string data) {
        Directory.CreateDirectory(data);
        var options=new CoreWebView2EnvironmentOptions {
            AreBrowserExtensionsEnabled=false,
            AllowSingleSignOnUsingOSPrimaryAccount=false
        };
        var env=await CoreWebView2Environment.CreateAsync(null,data,options);
        string actual=Path.GetFullPath(env.UserDataFolder).TrimEnd('\\');
        if(!String.Equals(actual,Path.GetFullPath(data).TrimEnd('\\'),StringComparison.OrdinalIgnoreCase))
            throw new InvalidOperationException("WebView2 profile override rejected");
        return env;
    }
    internal static bool Allowed(Uri target,string raw,bool page) {
        // The bundled game uses inline art. Online art and APIs use the game origin.
        if(!page && (raw.StartsWith("data:",StringComparison.OrdinalIgnoreCase)||
                     raw.StartsWith("blob:",StringComparison.OrdinalIgnoreCase)))return true;
        Uri uri;
        if(!Uri.TryCreate(raw,UriKind.Absolute,out uri) || uri.UserInfo.Length!=0)return false;
        if(target.IsFile)
            return uri.IsFile && !uri.IsUnc && uri==target;
        if(!String.Equals(target.IdnHost,uri.IdnHost,StringComparison.OrdinalIgnoreCase) ||
           target.Port!=uri.Port)return false;
        if(!page && uri.Scheme=="wss")return true;
        return uri.Scheme=="https" && (!page || (uri.Query=="" && (uri.AbsolutePath=="/" || uri.AbsolutePath=="/index.html")));
    }
    internal static void Configure(WebView2 view,Uri target) {
        var core=view.CoreWebView2;
        var settings=core.Settings;
        view.AllowExternalDrop=false;
        settings.AreDevToolsEnabled=false;
        settings.AreDefaultContextMenusEnabled=false;
        settings.AreBrowserAcceleratorKeysEnabled=false;
        settings.AreDefaultScriptDialogsEnabled=false;
        settings.IsBuiltInErrorPageEnabled=false;
        settings.IsStatusBarEnabled=false;
        settings.IsZoomControlEnabled=false;
        settings.IsPinchZoomEnabled=false;
        settings.IsSwipeNavigationEnabled=false;
        settings.AreHostObjectsAllowed=false;
        settings.IsWebMessageEnabled=false;
        core.Profile.IsPasswordAutosaveEnabled=false;
        core.Profile.IsGeneralAutofillEnabled=false;

        core.NavigationStarting+=(s,e)=>{ if(!Allowed(target,e.Uri,true))e.Cancel=true; };
        core.FrameNavigationStarting+=(s,e)=>{ e.Cancel=true; };
        core.NewWindowRequested+=(s,e)=>{ e.Handled=true; };
        core.LaunchingExternalUriScheme+=(s,e)=>{ e.Cancel=true; };
        core.DownloadStarting+=(s,e)=>{ e.Cancel=true; e.Handled=true; };
        core.ServerCertificateErrorDetected+=(s,e)=>{ e.Action=CoreWebView2ServerCertificateErrorAction.Cancel; };
        core.PermissionRequested+=(s,e)=>{ e.State=CoreWebView2PermissionState.Deny; };
        core.AddWebResourceRequestedFilter("*",CoreWebView2WebResourceContext.All,CoreWebView2WebResourceRequestSourceKinds.All);
        core.WebResourceRequested+=(s,e)=>{
            if(!Allowed(target,e.Request.Uri,false))
                e.Response=core.Environment.CreateWebResourceResponse(null,403,"Forbidden","Cache-Control: no-store");
        };
    }
}
