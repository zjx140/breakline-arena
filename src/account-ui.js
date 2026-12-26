import {$,esc,toast} from './settings.js'
import {gold} from './economy-ui.js'
import {cloud,accountAction,accountStatus,refreshAccount} from './account-client.js'
import {STARTING_GOLD} from './economy.js'

const action=(id,label,style='plain')=>'<button type="button" data-action="'+id+'" class="'+style+'">'+label+'</button>'
const input=(key,label,spec)=>'<label for="account-'+key+'">'+label+'</label><input required id="account-'+key+'" name="'+key+'" '+spec+'>'
const password=(key,label,fresh=false)=>input(key,label,'type="password" maxlength="256" autocomplete="'+(fresh?'new-password':'current-password')+'"')
const note='<p class="account-hint">使用 15–128 个字符，可输入一整句短语。</p>'
export const syncLabel=()=>'<span class="account-sync" role="status" data-sync>'+esc(accountStatus())+'</span>'

export function showAccount({modal,close,guest,wallet,career,afterLogin},mode=cloud.user?'account':'login'){
  $('toast').hidden=true
  const user=cloud.user
  const open=next=>showAccount({modal,close,guest,wallet,career,afterLogin},next)
  const nav={login:()=>open('login'),register:()=>open('register'),password:()=>open('password'),
    account:()=>open('account'),guest,wallet,career,refresh:async()=>{
      await refreshAccount()
      if($('account-form'))open(cloud.user?'account':'login')
    }}
  let body,title,submit
  if(mode==='login'||mode==='register'){
    const create=mode==='register'
    title='联机账号'
    body='<div class="account-tabs">'+action('login','登录',create?'':'chosen')+action('register','注册',create?'chosen':'')+'</div>'+
      '<p class="account-intro">'+(create?'注册后获得 <b>'+gold(STARTING_GOLD)+' 联机金币</b>。同一账号可在所有房间使用。':
        '登录后可在其他设备继续使用联机金币，查看交易记录和战绩。')+'</p>'+
      input('username','用户名','maxlength="24" autocomplete="username" autocapitalize="none" spellcheck="false" placeholder="3–24 个字符"')+
      (create?input('nickname','对局昵称','maxlength="12" autocomplete="nickname" placeholder="其他玩家看到的名字"'):'')+
      password('password','密码',create)+(create?note+password('confirm','再次输入密码',true):'')
    submit=create?'注册并登录':afterLogin?'登录并进入房间':'登录'
  }else if(mode==='password'){
    title='修改密码'
    body=password('current','当前密码')+password('password','新密码',true)+note+password('confirm','再次输入新密码',true)+
      '<p class="account-intro">保存后，其他设备需要重新登录。</p>'
    submit='更新密码'
    nav.close=nav.account
  }else{
    title='我的联机账号'
    body='<div class="account-card"><div><small>用户名</small><strong>'+esc(user.username)+'</strong></div>'+
      '<div><small>联机金币</small><b><i class="coin"></i>'+gold(cloud.wallet.balance)+'</b></div></div>'+
      '<div class="account-state">'+syncLabel()+action('refresh','刷新','link')+'</div>'+
      '<div class="row">'+action('wallet','金币流水')+action('career','联机战绩')+'</div>'+
      input('nickname','对局昵称','maxlength="12" autocomplete="nickname" value="'+esc(user.nickname)+'"')
    submit='保存昵称'
  }
  const footer=mode==='account'?action('password','修改密码','link')+action('logout','退出登录','link'):
    mode==='password'?action('account','返回账号','link'):action('guest','仅修改本机昵称','link')+'<span>人机对战可离线游玩</span>'
  nav.logout=()=>send('logout',{})
  modal('account',title,'<form id="account-form" method="post" autocomplete="on">'+body+
    '<p id="account-error" role="alert" hidden></p><button class="primary" type="submit">'+submit+'</button>'+
    '<div class="account-footer">'+footer+'</div></form>',nav)
  const form=$('account-form'),error=$('account-error')
  function fail(text){error.textContent=text;error.hidden=false}
  async function send(endpoint,fields){
    if(form.ariaBusy==='true')return
    error.hidden=true
    form.ariaBusy='true'
    for(const c of form.elements)c.disabled=true
    try{
      await accountAction(endpoint,fields)
      if(!form.isConnected)return
      close()
      if(endpoint==='login'||endpoint==='register'){
        if(afterLogin)afterLogin()
        else toast('已登录 · '+cloud.user.nickname)
      }else toast(endpoint==='profile'?'联机昵称已保存':endpoint==='password'?'密码已更新':'已退出联机账号')
    }catch(e){fail(e.message)}
    finally{
      form.ariaBusy='false'
      for(const c of form.elements)c.disabled=false
    }
  }
  form.onsubmit=e=>{
    e.preventDefault()
    const {confirm,...fields}=Object.fromEntries(new FormData(form))
    if(confirm!==undefined&&confirm!==fields.password)return fail('两次输入的密码不同')
    void send(mode==='account'?'profile':mode,fields)
  }
  form.querySelector('input')?.focus({preventScroll:true})
}
