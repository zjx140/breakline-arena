// Run only against a test community. Registers two to eleven test
// clients. Each LAN has a private Linux network namespace, separate UDP
// NAT, distinct external address and no direct route into the other LANs.
import {execFileSync} from 'node:child_process'
import {randomBytes} from 'node:crypto'
import {writeFileSync,mkdirSync} from 'node:fs'
import {setTimeout as wait} from 'node:timers/promises'
import assert from 'node:assert/strict'

const url=process.env.QA_URL
assert.match(url??'',/^https:\/\/[a-z0-9.-]+$/i,'Set QA_URL to a dedicated HTTPS test server')
const seats=Number(process.env.QA_SEATS??10)
assert.ok(Number.isInteger(seats)&&seats>=2&&seats<=10)
const overflow=seats===10,recover=process.env.QA_RECOVER==='1'
const totalPlayers=seats+Number(overflow)
const code=randomBytes(4).toString('hex').toUpperCase()
const run=code.toLowerCase(),project='breakline-full-'+run
const execute=(args,timeout=150000)=>execFileSync('docker',args,{encoding:'utf8',windowsHide:true,
  stdio:['ignore','pipe','inherit'],timeout,maxBuffer:4194304}).trim()
const spec='.qa/'+project+'.json'
const compose=(...args)=>execute(['compose','-p',project,'-f',spec,...args])
const transit='198.51.100.0/24'
const network=subnet=>({ipam:{config:[{subnet}]}})
const networks={transit:{...network(transit),internal:true}}
const services={discover:{image:'coturn/coturn:alpine',networks:{transit:{ipv4_address:'198.51.100.53'}},
  entrypoint:['turnserver'],command:['-n','--stun-only','--no-tls','--no-tcp',
    '--pidfile=/var/tmp/turnserver.pid','--listening-ip=198.51.100.53','--log-file=stdout']}}
const isolated={security_opt:['no-new-privileges:true']}
const router={...isolated,image:'breakline-qa-router',cap_add:['NET_ADMIN']}
const clients=[]
for(let i=1;i<=totalPlayers;i++){
  const subnet='10.237.'+i,lan='lan'+i,gw='router'+i,side='side'+i
  const cidr=subnet+'.0/24',outside='198.51.100.'+(i+10)
  networks[lan]=network(cidr)
  services[gw]={...router,sysctls:{'net.ipv4.ip_forward':'1'},
    networks:{[lan]:{ipv4_address:subnet+'.10'},transit:{ipv4_address:outside}},
    command:['sh','-ec',[
      'iptables -P FORWARD DROP',
      'iptables -A INPUT -p udp -s '+transit+' -d '+outside+' -j DROP',
      'iptables -A FORWARD -p udp -s '+cidr+' -d '+transit+' -j ACCEPT',
      'iptables -A FORWARD -p udp -d '+cidr+' -s '+transit+' -m conntrack --ctstate ESTABLISHED,RELATED -j ACCEPT',
      'iptables -t nat -A POSTROUTING -p udp -s '+cidr+' -d '+transit+' -j SNAT --to-source '+outside,
      'exec sleep 1200'].join('\n')]}
  services[side]={...router,networks:[lan],command:['sh','-ec','ip route replace '+transit+' via '+subnet+'.10 && exec sleep 1200']}
  const role=i===1?'first':'player'+i
  const dependencies={discover:{condition:'service_started'},[gw]:{condition:'service_started'},[side]:{condition:'service_started'}}
  // Small rooms start with the host asleep, then leave the last
  // participant out until the intermediate group has parked again.
  const prior=i>seats?'player10':!overflow&&i===seats&&i>2?'player'+(i-1):'first'
  if(i>1)dependencies[prior]={condition:'service_healthy'}
  const browser=services[role]={...isolated,image:'breakline-wan-client',network_mode:'service:'+side,
    depends_on:dependencies,shm_size:'256m',environment:{URL:url,CODE:code,ROLE:role,SEATS:String(seats),
      SEAT:String(i),TEST_NAT:'multi',RECOVER:recover?'1':'0'}}
  if(i===1||i===10||!overflow&&i===seats-1)
    browser.healthcheck={test:['CMD','test','-f',i===10?'/tmp/full':'/tmp/ready'],interval:'2s',retries:65}
  clients.push(role)
}
mkdirSync('.qa',{recursive:true})
writeFileSync(spec,JSON.stringify({services,networks},null,2))
console.log('Temporary project',project,{seats,networks:totalPlayers,overflow,recover},new Date().toISOString())
execute(['build','-q','-t','breakline-qa-router','-f','tests/wan/Dockerfile.router','tests/wan'])
execute(['build','-q','-t','breakline-wan-client','tests/wan'])
const log=()=>compose('logs','--no-color',...clients)
try{
  compose('up','-d','--no-build')
  for(let i=0;i<60;i++){
    const logs=log()
    const completed=[...logs.matchAll(/QA_RESULT (\{.*\})/g)].map(m=>JSON.parse(m[1]))
    const sample=[...logs.matchAll(/RTC traffic (\{.*\})/g)].map(m=>JSON.parse(m[1]))
    const ready=logs.match(/ RTC pairs /g)?.length??0
    console.log('Connected',ready,'finished',completed.length,'overflow refused',logs.includes('QA_FULL_REJECTED'),
      'latest',sample.at(-1))
    if(completed.length===seats&&(!overflow||logs.includes('QA_FULL_REJECTED'))){
      assert.equal(new Set(completed.map(v=>v.index)).size,seats)
      assert.equal(new Set(completed.map(v=>v.game)).size,1)
      assert.equal(new Set(completed.map(v=>JSON.stringify(v.score))).size,1)
      assert.ok(completed.every(v=>v.humans===seats&&v.pairs===seats-1&&v.mapped>=seats-1))
      assert.ok(completed.every(v=>v.parkSizes.includes(seats)&&v.leases>0&&v.polls===0&&v.historyReads===0))
      if(!overflow)assert.ok(completed.find(v=>v.index===1).parkSizes.includes(1))
      if(recover)assert.ok(completed.every(v=>v.recovered&&v.parkSizes.filter(n=>n===seats).length>=2))
      const total=field=>completed.reduce((n,x)=>n+x[field],0)
      const spread=field=>Math.round((Math.max(...completed.map(c=>c[field]))-Math.min(...completed.map(c=>c[field])))*10)/10
      assert.ok(completed.every(p=>p.early===0&&[p.entryAt,p.frameAt,p.drawnAt,p.clockRtt].every(Number.isFinite)))
      console.log('PASS',JSON.stringify({players:seats,links:total('pairs')/2,score:completed[0].score,
        entrySpreadMs:spread('entryAt'),frameSpreadMs:spread('frameAt'),drawSpreadMs:spread('drawnAt'),
        maxClockRttMs:Math.ceil(Math.max(...completed.map(p=>p.clockRtt))*10)/10,
        videoClients:completed.filter(p=>p.videoFrames>0).length,
        seconds:completed[0].seconds,recover,ended:new Date().toISOString(),
        lastEntryMs:completed.find(v=>v.index===seats).entryMs,returnMs:completed.find(v=>v.index===seats).returnMs,
        rtcBytes:total('bytes'),signalingBytes:total('signalBytes'),continued:total('continued'),
        parked:total('parked'),leases:total('leases'),polls:total('polls'),historyReads:total('historyReads')}))
      break
    }
    if(i===59||/Failed to join|AssertionError|TimeoutError|triggerUncaughtException|Failed to park/.test(logs))throw Error('Check client logs')
    await wait(10000)
  }
}finally{
  try{writeFileSync('.qa/'+project+'.log',log())}
  finally{compose('down','--timeout','3')}
}
