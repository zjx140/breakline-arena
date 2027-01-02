# 越界行动 · 独立中心服务器

每个游戏社区使用同一个入口和数据库。请使用同一版本的网页和服务端。升级前先备份账号库。云端版使用 PostgreSQL，本机版和 Docker 版继续使用 SQLite。

## 固定公网入口

云端版可使用 Vercel Hobby 和 Neon Free。将函数和数据库部署在同一区域，把正式域名私下分享给队友。下文的 `play.example.com` 代表你自己的域名。临时预览域名使用独立的浏览器 Cookie 和存储空间。云端库与 Pinggy、Docker 及本机试玩库独立，首次使用请注册新账号。

- 游戏页面、地图图片和静音载入短片由 Vercel 静态托管。`server/cloud.mjs` 对外提供同源账号、好友、结算及 WebSocket 接口。使用 `DATABASE_URL_UNPOOLED` 连接 Neon，生产凭据由 Vercel 集成注入。不要把它写入客户端、Git 或截图。
- 浏览器只向中心服务器的同源 HTTPS 接口请求账号、好友、金币、换装授权及战绩。签名密钥留在服务器端。付费换装只返回绑定到本人、场次、装备、价格和折扣的凭据。中心服务暂时不可用时请稍后再付费换装。
- `server/postgres.mjs` 用事务校验入场和结算。`server/directory.mjs` 维护战局名单、连接租期和临时席位。`server/bus.mjs` 通过 PostgreSQL 的 [LISTEN / NOTIFY](https://www.postgresql.org/docs/current/sql-notify.html) 在不同中心实例间分发房间和连接协商消息。战斗输入、位置和实时快照只通过玩家间的 WebRTC 数据通道传输。浏览器无需 Neon 地址或凭据。Neon 向中心服务发送查询结果与通知仍会消耗数据库流量。
- Vercel [WebSocket 连接](https://vercel.com/docs/functions/websockets)受函数时长限制。云端房间有 1 到 10 名在线玩家时都能休眠。等待页只通过中心服务登记席位和同步名单，稳定 8 秒即可休眠。锁定名单后恢复信令并开始直连。开战后，每端确认判定玩家在线、战局与中心服务的在线名单一致、自己和所有其他在线玩家已经直连，持续稳定 8 秒后关闭信令长连接。AI 暂代的席位继续保留。在连接尚未稳定时，客户端仍会在约 240 秒时提前更换信令连接。
- 每端使用绑定本人会话的随机凭据，向同源 `POST /api/seat` 发送短请求续期。凭据只在内存中保存。等待页休眠时每人每 4 秒检查一次名单和载入状态。对战中，1、2、3 人时每人分别每 4、8、12 秒一次，4 至 10 人每人每 15 秒一次。中心按玩家顺序错开续期时刻，正常情况下全房每隔不超过 4 秒有一次检查。网络延迟、移动端后台节流和冷启动会使等待时间增加。休眠期间仍有 HTTP 请求，战斗帧继续通过直连发送。
- 新人加入、成员离开或掉线回来都会改变名单版本。同人数换人也能被发现。等待页由每端独立检查版本。对战中，最先发现变化的客户端用现有直连提醒同房玩家恢复信令，中心分别验证账号和席位，双方信令就绪后才协商缺少的直连。既有正常直连保持不变。直连断开或续期失败也会唤醒信令。恢复稳定后重新休眠。
- 席位租期为 30 秒，主动退出和正常掉线会尽快通知中心。无通知的断电可能需要等待租期结束才能识别。该租期与游戏内 AI 暂代的 60 秒窗口不同。游戏结束时服务器随结算清理剩余席位。云端无人在线时数据库可以休眠，首次进入可能稍慢。
- P2P 房间开放入场 3 分钟。房主点击开始、满 10 人或入场时间到时，中心核对并锁定最新名单。玩家此时才开始两两直连，视频右下角的进度按双向确认的连接对数计算，等待直连不限时。
- 全员直连后还需完成地图首帧预绘制。判定端通过多次往返采样估计各端单调时钟的偏移，向全房提议一个共同的开战时刻并收集确认。到达目标时间前，判定端保持比赛时钟和操作冻结。连接断开会触发重新核对。已开战的房间仅允许保留席位重连。升级前让旧战局先结算，所有玩家刷新到同一版本后再建房。
- 免费额度仍用于页面分发、账号、好友状态、战局协商及结算。请定期在控制台核对用量。参见 [Vercel Hobby](https://vercel.com/docs/plans/hobby) 和 [Neon 定价](https://neon.com/pricing)。

### 更新云端

使用有部署权限的账号和 Node.js 26，在仓库根目录依次执行下列命令。只上传生成的 `.qa/vercel-stage` 目录。首次在新电脑发布时，登录并按提示选择目标项目。已关联时可跳过登录与 link。检查健康状态前，将示例域名换成部署后的正式域名。

```powershell
npm ci
npm run build:cloud
npx vercel login
npx vercel link --cwd .qa/vercel-stage
npx vercel deploy --cwd .qa/vercel-stage --prod
Invoke-RestMethod https://play.example.com/healthz
```

检查返回 `ok`，再用两个独立浏览器完成登录和同房验证。发布新版本后生产域名保持不变。如果需要回退代码，在 Vercel 的 Deployments 中选择此前已验证的生产部署。数据库不会随代码回退，表结构变更前请单独备份。

另建独立社区时，可在 Vercel Marketplace 添加 Neon Free，选 `sin1` 并绑定到生产环境。项目自带账号逻辑，无需另开 Neon Auth 或 Realtime。首次请求会初始化空库。若更换区域，请同时调整 `scripts/prepare-cloud.mjs` 的函数区域。使用专用数据库，避免让其他应用共享通知通道或表。

## 玩家入口

- **联机**　打开管理员提供的 HTTPS 地址。首次注册填写用户名、昵称和密码，以后可在另一台设备登录。点击「搜索战局」筛选或创建战局，也可在「好友」中输入对方的登录用户名，成为好友后直接跟随入局。玩家电脑无需安装 Node.js。
- **人机**　双击 `index.html` 可离线游玩。人机钱包与战绩保存在当前浏览器，和联机账号分开。
- **网络条件**　登录同一中心服务后，浏览器通过 `/signal` 交换连接信息。实时战斗只允许 WebRTC 直连，不提供 TURN 或 WebSocket 兜底。严格 NAT、局域网隔离、浏览器策略和防火墙均可能阻止连接。按 P 查看直连流量。
- **地址发现与隐私**　公网部署默认使用 [Cloudflare 公共 STUN](https://developers.cloudflare.com/realtime/turn/faq/) 的 `stun:stun.cloudflare.com:3478`。该服务能看到网络来源，不接收账号和战斗数据。同房玩家也可能看到彼此的公网地址。可以设置 `BREAKLINE_STUN=stun:主机名:端口` 指定自有服务，或设为 `off` 关闭地址发现。本机回环测试默认关闭。更换协议后请所有玩家刷新页面再进入新战局。

## 临时公网试玩

在安装了 Node.js 26、Docker 和新版 Docker Compose 的电脑上运行。Windows 请启动 Docker Desktop 的 Linux 容器引擎。仓库已带构建好的 `index.html`。改过客户端源码的开发者先运行 `npm ci`、`npm run build`。

1. 双击 `启动公网试玩.cmd` 或运行 `npm run play:public`。脚本运行独立的 `breakline-play` 项目，先取得临时域名，再按该域名绑定同源登录、Cookie 和 WebSocket。容器只通过隧道提供游戏入口，不映射本机端口。
2. 看到「越界行动 · 公网试玩」后，把 HTTPS 地址分享给可信的队友。首次访问请在 [Pinggy 确认页](https://pinggy.io/docs/http_tunnels/screening/) 核对网址，点 **Enter site**。免费地址会显示隧道出口 IP，知道地址的人都可自助注册。仅使用试玩专用密码，勿复用其他网站的密码。
3. 保持 Docker、网络和电脑运行。[Pinggy 免费隧道](https://pinggy.io/help/) 每次约 60 分钟。到期后重新运行启动脚本，分享新地址。域名变化后需重新登录。账号、好友与已入账余额保存在 `breakline-play_play-accounts` 卷中，与正式版、本机试用库分开。先完成当前战局并等待结算同步，再更换域名，避免旧域名下待提交的记录无法重试。
4. 双击 `停止公网试玩.cmd` 或执行 `npm run play:stop` 关闭该项目，数据卷保留。检查状态可用 `docker compose -f compose.play.yaml ps -a`。遇到启动错误可查看 `docker compose -f compose.play.yaml logs --tail 30 tunnel center gateway`。日志可能包含试玩地址，请勿公开。

想用 [Cloudflare Quick Tunnel](https://developers.cloudflare.com/tunnel/get-started/quick-tunnels/) 时，先停止当前试玩，再运行 `npm run play:public -- --cloudflare`。需要网络允许访问 [Cloudflare Tunnel 出站端口](https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/configure-tunnels/tunnel-with-firewall/)。临时隧道只适合短期试用。长期运行建议按下方方式一使用固定域名。

## 本机试用

**Windows x64 免安装服务端**　先完整解压，再双击 `启动中心服务器.cmd`。在这台电脑上打开 [本机大厅](http://127.0.0.1:5173)。可用两个独立浏览器配置文件注册两个账号测试。关闭控制台会停止中心服务。

**从源码启动**　使用 Node.js 26，开发与联机测试使用 v26.15.0。在仓库目录运行下面两条命令。仓库已包含构建好的游戏页面。修改客户端后先执行 `npm run build` 再重新启动。

```shell
npm ci
npm start
```

默认只监听本机回环地址。部署给其他设备时请选择下列一种 HTTPS 方式。不要把 `127.0.0.1` 发给其他玩家，也不要把本机试用库当作多人共用的数据库。

## 方式一 · Docker Compose 和 Caddy

适用于有域名的独立主机。将域名解析到这台服务器，确保 TCP 80 和 443 可达。Caddy 通过 [自动 HTTPS](https://caddyserver.com/docs/automatic-https) 管理证书，使用 [反向代理](https://caddyserver.com/docs/caddyfile/directives/reverse_proxy) 转发游戏页面、账号接口和 WebSocket 升级请求。

1. 在包含 `compose.yaml` 的目录，把 `.env.example` 复制为 `.env`。
2. 把 `GAME_DOMAIN=play.example.com` 改为自己的域名，只填主机名。
3. 在该目录执行下列命令。正式服务器只需对外提供 Caddy 的端口，Node 服务留在容器内部网络。

```shell
docker compose config --quiet
docker compose up -d --build
docker compose ps
docker compose logs --tail 40 center web
```

打开 `https://你的域名/healthz` 检查返回 `ok`，再打开首页验证注册和进房。数据库位于命名卷 `accounts` 的 `/data/accounts.sqlite`。更新前先备份，再运行 `docker compose up -d --build`。不要使用删除数据卷的清理选项。

## 方式二 · 直接使用已有证书

将 `server.env.example` 复制为 `server.env`，按实际环境修改。证书需与域名匹配，且受玩家设备信任。以下是 Windows 路径示例，Linux 可换为绝对路径。

```dotenv
PORT=5173
BREAKLINE_HOST=0.0.0.0
BREAKLINE_DATA_DIR=D:/BreaklineData
BREAKLINE_ORIGIN=https://play.example.com:5173
BREAKLINE_TLS_CERT=D:/Certificates/fullchain.pem
BREAKLINE_TLS_KEY=D:/Certificates/privkey.pem
```

重新启动服务，向玩家提供 `BREAKLINE_ORIGIN` 中的完整地址。只放行实际使用的端口。若证书由上层反向代理管理，应省略两个 TLS 文件选项，把监听地址设为 `127.0.0.1`，将 `BREAKLINE_ORIGIN` 设为外部 HTTPS 网址。代理必须保留外部 Host，转发 `/signal` 的 WebSocket 升级请求。仅当可信代理在转发前覆盖 `X-Breakline-Client` 且后端不对外开放时，才可启用 `BREAKLINE_TRUST_PROXY=1`。

## 账号与结算

- 登录用户名按规范化后的文本比较，不区分大小写。昵称可在头像菜单中修改。修改密码后，其他设备需重新登录。当前支持自助注册，未接入邮箱或短信找回。
- 好友申请与确认关系保存在账号库中，单账号最多 100 名好友、40 条待处理申请。好友或房间列表打开时每 4 秒更新，连续无变化后降至每 8 秒、12 秒。大厅仅每 20 秒更新角标数字，隐藏页面暂停轮询，回到前台会刷新。对战时由战局本身证明在线，关闭好友面板就不再轮询好友。超过约 30 秒没有更新的大厅标签页会过期。只列出主动设为公开的战局。未公开战局的完整房间码可以直接加入，请妥善分享。
- 新客户端使用 `X-Breakline-View: compact`，登录、入场和结算不自动读取 20 场历史与 30 条流水。旧客户端仍可使用原接口。在战绩页通过 `/api/history?view=summary` 查询分页摘要，通过 `/api/history?game=场次ID` 查询本人参与的单场战报。掉线后重新入场只补回本场已支付的小局收据，避免重复扣费。
- 服务端只缓存已鉴权账号的战绩和流水查询，按账号、版本、页码或场次隔离。每个函数实例最多 256 条、4 MiB，最长 120 秒。客户端内存最多 24 页、最长 60 秒，切换账号或版本递增时清除。房间列表的共享快照最长 750 毫秒。登录校验、实际入场、好友权限、席位续期、付费操作与结算均查实时数据。
- 密码使用逐账号随机盐和 Argon2id。登录凭据放在 HttpOnly、SameSite=Strict 的会话 Cookie 中，HTTPS 入口额外设置 Secure，数据库仅保存令牌摘要。会话有效期为 7 天。参数参考 [OWASP 密码存储建议](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html) 和 [会话管理建议](https://cheatsheetseries.owasp.org/cheatsheets/Session_Management_Cheat_Sheet.html)。
- 每个新联机账号只获一次 16,000 金币。消费在本局内预扣，结束后中心服务按统一价格重新核算，校验本人的换装授权。收入等于敌方本局损失的战力。各参与账号的余额、交易和战绩在同一数据库事务中写入。重复提交按账号、场次和小局去重。
- 已直连的房间在中心服务短暂中断时可继续游玩。客户端仅暂存已结束小局的待提交记录，联网后重试。若状态为待同步，请保留本设备站点数据，恢复连接后在金币页面刷新。未完成的战局不会写入数据库。
- 服务器保存临时入场授权和结算所需的校验信息。整场入账时释放授权，未结束的临时授权最长保留 7 天。账号、流水、小局结果和整场战绩持续保留。免登录局域网版（包括 v1.3.2）的本机联机余额不会自动导入。
- P2P 判定玩家负责战斗和比分。中心服务优先接收判定端的结果，接管时也能由两名独立参赛者提交一致结果。若中心服务中断期间仅剩一名在线玩家，其他席位均由 AI 暂代且原判定端确已离线，可由幸存客户端补交。中心服务无法通过结算单独立重演每一次命中或排除参与方合谋。请仅在信任的玩家群体中使用虚拟金币。
- 若服务明确拒绝一笔过期或不合规的结算，可在联机金币页面核对原因，再选择「按服务器余额继续」。这会停止重试被拒绝的那一笔，不删除服务器上的账目。短时断网仍会自动重试。

## SQLite 备份与恢复

以下步骤适用于本机和 Docker 版。云端库请使用 Neon 控制台或 PostgreSQL 备份工具。本机服务默认将数据库写入项目的 `.breakline/center`。独立主机建议将 `BREAKLINE_DATA_DIR` 设在程序目录之外，使用持久磁盘，并限制目录访问权限。SQLite 版运行单个 Node 实例，房间发现依赖进程内的短期在线名单。

1. Windows 免安装包双击 `备份联机账号.cmd`，源码运行 `npm run backup`。容器运行 `docker compose exec center npm run backup`。工具使用 [SQLite 在线备份](https://nodejs.org/api/sqlite.html#sqlitebackupsourceDb-path-options)，将独立副本写入数据目录下的 `backups` 并检查完整性。
2. 将通过校验的副本安全转存到另一块磁盘或另一台主机。容器示例为 `docker compose cp center:/data/backups ./saved-backups`。备份中有用户名、密码校验信息、金币和战绩，切勿放进公开网页或 Git 仓库。
3. 恢复时先停止服务并保留原目录。把选定副本复制到一个新的空数据目录，命名为 `accounts.sqlite`。确认服务用户对新目录有读写权限，更新数据目录配置后重启。不要混入旧库的 WAL 或 SHM 文件。容器部署可将准备好的目录绑定到 `/data`。
4. 用测试账号核对余额、最近流水和战绩后再开放入口。恢复副本不会复活旧会话和入场授权，玩家需要重新登录。备份之后尚未转存的变更无法从这份副本恢复。

## 验收

运行 `npm run test:waiting` 验证等待房间、退出、换房主和手动开始。运行 `npm run test:waiting:timeout` 可按真实时间验证 3 分钟自动开局。十人满员自动开始由 `npm run test:cloud` 和 `npm run test:accounts-full` 验证。

运行 `npm run test:mesh` 验证 3 人和 10 人房在仅剩一对连接未打通时禁止开局。运行 `npm run test:mesh:timeout` 实测 3 分钟后继续等待、补齐连接再自动开始。测试只在隔离浏览器中暂缓一对队员的信令，不修改主机网络。

运行 `npm run test:start-sync` 对比不同本机时钟、连接延迟和地图加载速度下各浏览器的入场时刻，并验证短片失败、最后倒计时中断线的恢复。测试采集的是网页开放操作和绘制的时间，显示器的实际刷新时间还会受硬件影响。

仓库已包含静音循环短片 `assets/loading.mp4`。重新生成时安装 Chrome 和 FFmpeg，再运行 `node scripts/render-loading.mjs`。可用 `FFMPEG` 指定可执行文件路径。云端使用带内容哈希的静态视频，独立 HTML 内嵌该视频。视频不参与开战条件。

开发环境安装 Chrome 和完整依赖后，依次运行 `npm run build`、`npm test`、`npm run test:online`、`npm run test:direct` 和 `npm run test:accounts-full`。覆盖单元与接口、三人好友搜索、跳过增量帧后的恢复、无法直连时继续等待和主动退出、十人直连结算和服务重启。均使用独立临时数据库。

测试云端架构时运行 `npm run test:cloud`。脚本用 Docker 自动创建仅监听回环地址的临时 PostgreSQL，在两个独立的服务实例间轮流分配每次 HTTP 请求和 WebSocket 连接，检查信令换线、休眠房间的好友加入和搜索加入、AI 暂代期间再次休眠和重连、十人满房、结算、重启和判定接管。完成后停止并移除该临时容器。无需配置任何生产密钥。

估算流量可运行 `npm run measure:cloud`。用环境变量 `QA_SEATS` 指定 2 至 10 名玩家，默认 10。设置 `QA_RECOVER=1` 时还会模拟一名队员断线、其余玩家重新休眠、原队员重返原场的流程。脚本使用临时 PostgreSQL，计算一场 5 分钟、玩家全部直连且已有 20 场记录时的数据库出站数据量。重复心跳按采样次数折算，包含入场、协商和结算，查看摘要与详细战报的冷、热缓存开销单列。数值不包含 TLS 额外开销，也不等同于 Neon 控制台账单。估算游玩时长时还需检查 Vercel 请求数、活动 CPU、内存、CDN 下载及 Neon 计算时间和实际剩余存储。

### 公网测试与自动清理

先运行 `npm run test:cleanup-guards`。它使用临时 PostgreSQL，模拟已存在的普通玩家、好友关系、混合战局、注册失败、部分完成和清理重试，核对受保护数据不变。

下列公网命令会临时注册账号、产生流量并在所选站点结算。优先使用独立测试环境。在正式站运行时，脚本会先核对 HTTPS 域名所属的 Vercel 项目和团队，再检查该项目的数据库权限。默认使用 `.qa/vercel-stage/.vercel/project.json` 的绑定和已登录的 Vercel CLI。可用 `QA_VERCEL_DIR` 指向已绑定的目录，`QA_VERCEL_BIN` 指定 CLI 可执行文件。未通过检查就不会注册。数据库凭据只供本机清理进程使用，不会写入游戏网页、Docker 客户端或测试报告。

自管 PostgreSQL 环境可通过本机的秘密管理工具为测试进程提供 `QA_DATABASE_URL`，同时设置 `QA_DATABASE_ORIGIN` 为与测试网址完全一致的来源。这两个变量会替代 Vercel 自动识别，请确保网址和数据库属于同一个环境。不要把连接串写在命令行、代码或 Compose 文件里。

`QA_URL` 使用 HTTPS 地址，末尾不加斜杠。满房测试会建立十一个独立子网，每个子网各有一个 Chromium 和一个 NAT 网关。十名玩家需建立全部 45 对直连，另一人应收到满员提示。汇总日志保存在 `.qa/breakline-full-*.log`。

```powershell
$env:QA_URL='https://替换为试玩地址'
node tests/browser/online.mjs --url=$env:QA_URL
node tests/browser/waiting-room.mjs --url=$env:QA_URL
node tests/browser/mesh-gate.mjs --url=$env:QA_URL
$env:QA_SEATS='10'
npm run test:wan-full
# 以下用不同的测试房间验证未满房时从休眠中加入和掉线重连
$env:QA_RECOVER='1'
foreach ($count in 2,4,6) {
  $env:QA_SEATS=[string]$count
  npm run test:wan-full
  if ($LASTEXITCODE -ne 0) { break }
}
```

**模拟网络边界**　测试浏览器与同一公网中心服务通信，使用独立测试网内只响应 STUN 地址发现的服务。每个浏览器只连接自己的虚拟局域网。网关与客户端的路由命名空间使用容器内的 `NET_ADMIN` 配置测试路由和 UDP 地址转换。不会给浏览器容器该权限，不使用主机网络。浏览器使用真实的 ICE 协商、DTLS 和 SCTP，并检查远端候选为 `srflx` 或 `prflx`。这能复现允许 UDP 打洞的多局域网场景，不代表所有运营商均能打通。若没有足够的机器资源，可改用下面的双网关测试。

```powershell
$env:QA_ROUNDS='1'
npm run test:wan-nat
```

运行 `npm run test:wan` 可通过公网 STUN 测试 Docker 默认的两个隔离子网。若两个子网共用同一外部 NAT 且该网络不允许内部访问自身的映射地址，测试可能无法加入。请使用这些入口启动测试，脚本会生成本轮专属的 Compose 项目、账号和镜像标签。

**清理范围**　正常结束、断言失败或收到可捕获的退出信号时，脚本关闭测试客户端并核验本轮注册回执、账号 ID、时间、初始会话摘要、场次和参与者。确认后在同一事务中清理测试会话、战绩、比分、金币流水、未结算授权和账号。不会用昵称、前缀或注册日期批量清库。测试自建的容器、网络和镜像按本轮标识回收，保留已有数据卷、其他项目和通用基础镜像。

**失败重试**　看到 `QA cleanup verified` 表示本轮数据库清理已核验。若发现外部好友、混合战局、证据缺失或数据库不可用，脚本会报错并保留 `.qa/test-runs/` 下的本轮记录。检查原因后只对该轮运行 `npm run test:cleanup -- 运行编号`。不要自行填入玩家 ID 或修改回执。断电、强制结束进程等情况可能来不及执行收尾。请保留本地运行记录直至核验完成。
