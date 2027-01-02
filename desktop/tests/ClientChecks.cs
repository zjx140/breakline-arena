using System;
using System.IO;
using System.Windows;
using System.Windows.Controls;
using System.Reflection;
using System.Collections.Generic;
class Check {
  static Assembly a;
  static Type player;
  static string tmp, html;
  static List<string> opened = new List<string>();
  static Window NewScreen(){
    object p=Activator.CreateInstance(player,BindingFlags.NonPublic|BindingFlags.Instance,null,new object[]{tmp,html,new Action<string>(s=>opened.Add(s))},null);
    return (Window)player.GetProperty("Screen",BindingFlags.Instance|BindingFlags.NonPublic).GetValue(p,null);
  }
  static void Click(Window w,string name){ ((Button)w.FindName(name)).RaiseEvent(new RoutedEventArgs(Button.ClickEvent)); }
  static void Expect(bool test,string label){ if(!test)throw new InvalidOperationException(label); }
  static void BrowserChecks() {
    var type=a.GetType("GameBrowser",true);
    var allowed=type.GetMethod("Allowed",BindingFlags.NonPublic|BindingFlags.Static);
    var data=type.GetMethod("DirectoryFor",BindingFlags.NonPublic|BindingFlags.Static);
    Func<Uri,string,bool,bool> permit=(site,raw,page)=>
        (bool)allowed.Invoke(null,new object[]{site,raw,page});
    Func<Uri,string> profile=site=>(string)data.Invoke(null,new object[]{tmp,site});
    var server=new Uri("https://arena.example.test");
    var other=new Uri("https://arena.example.test:8443");
    var local=new Uri(html);
    Expect(profile(server)!=profile(local) && profile(server)!=profile(other),"profile isolation");
    Expect(profile(server)==profile(new Uri("https://ARENA.EXAMPLE.TEST:443/")),"stable profile");
    Expect(permit(server,server.AbsoluteUri,true),"root navigation");
    Expect(permit(server,"https://arena.example.test/api/session",false),"same-origin API");
    Expect(permit(server,"wss://arena.example.test/signal",false),"secure signaling");
    Expect(!permit(server,"wss://arena.example.test/signal",true),"non-page navigation");
    Expect(!permit(server,other.AbsoluteUri,false),"other port");
    Expect(!permit(server,"https://arena.example.test.example.test/",false),"different host");
    Expect(!permit(server,"http://arena.example.test/",true),"HTTP fallback");
    Expect(!permit(server,"https://user@arena.example.test/",true),"user info");
    Expect(!permit(server,local.AbsoluteUri,false),"remote access to local file");
    Expect(permit(local,local.AbsoluteUri,true),"offline navigation");
    Expect(!permit(local,new Uri(html+".backup").AbsoluteUri,false),"other file");
    Expect(!permit(local,server.AbsoluteUri,false),"offline external request");
    Expect(!permit(local,"data:text/plain,hello",true),"inline top-level navigation");
    Expect(permit(local,"data:image/png;base64,AA==",false),"inline image");
  }
  [STAThread] static int Main(string[] args){
   try {
    var app=new Application();
    string exe=Path.GetFullPath(args[0]);
    a=Assembly.LoadFrom(exe);
    player=a.GetType("Launcher",true);
    html=Path.Combine(Path.GetDirectoryName(exe),"index.html");
    tmp=Path.Combine(Path.GetFullPath("."),"profile-"+Guid.NewGuid().ToString("N"));
    string settings=Path.Combine(tmp,"server.txt");
    var check=player.GetMethod("Normalize",BindingFlags.NonPublic|BindingFlags.Static);
    Func<string,string> normal=s=>(string)check.Invoke(null,new object[]{s});
    foreach(string v in new[]{"","test","  ","file:///C:/test","javascript:void(0)","http://example.test","https://","https://local@evil.test","https://a:b@evil.test/","https://example.test/b","https://example.test?x=2","https://example.test/#auth","https://a.test\\other","https://m.test:0","https://m.test:67000","https://m.test\nnext","https://a.test/%2e%2e/"}) Expect(normal(v)==null,"invalid input accepted");
    Expect(normal("  HTTPS://ARENA.EXAMPLE.TEST/  ")=="https://arena.example.test","canonical");
    Expect(normal("https://arena.example.test:8443")=="https://arena.example.test:8443","nonstandard https port");
    BrowserChecks();
    Window w=NewScreen();
    Expect(!File.Exists(settings)&&opened.Count==0,"empty profile");
    Click(w,"Offline"); Expect(opened.Count==1&&opened[0]==html&&File.Exists(html),"offline");
    Click(w,"Online"); Expect(opened.Count==1,"first click");
    var edit=(TextBox)w.FindName("Address");
    edit.Text="https://example.test/?code=demo";Click(w,"Connect");
    Expect(!File.Exists(settings)&&opened.Count==1,"unsafe link");
    edit.Text="https://one.example.test/";Click(w,"Connect");
    Expect(opened.Count==2&&opened[1]=="https://one.example.test"&&File.ReadAllText(settings)==opened[1],"save");
    Window x=NewScreen();Expect(opened.Count==2,"no auto connect");Click(x,"Online");Expect(opened.Count==3&&opened[2]==opened[1],"resume");
    Click(x,"Change"); ((TextBox)x.FindName("Address")).Text="https://two.example.test:8443"; Click(x,"Connect"); Expect(opened[3]=="https://two.example.test:8443","change");
    Click(x,"Change");Click(x,"Clear");Expect(!File.Exists(settings),"clear");
    Directory.Delete(tmp,false);
    Console.WriteLine("PASS separate per-server and offline storage, top-level navigation and resource policy");
    Console.WriteLine("PASS actual EXE resources, desktop UI, offline game, URL screening, save, relaunch, edit and forget");
    return 0;
   } catch(Exception error){Console.WriteLine(error);return 1;}
  }
}
