# 越界行动 · 独立中心服务器

适用于 `main` 和 `codex/p2p-accounts` 的联机账号版。每个游戏社区部署一台中心服务器，所有房间共用同一网址和数据库。请使用同一版本的网页和服务端。

## 玩家入口

- **联机**　打开管理员提供的 HTTPS 地址。首次注册填写用户名、昵称和密码，以后可在另一台设备登录。选择「P2P 联机」并输入相同的房间码。玩家电脑无需安装 Node.js。
- **人机**　双击 `index.html` 可离线游玩。人机钱包与战绩保存在当前浏览器，和联机账号分开。
- **网络条件**　中心服务器提供网页、账号、房间发现、连接协商和小局结算。游戏使用 WebRTC 数据通道，玩家之间必须能够互访。本版本没有新增 STUN 或 TURN 服务。即使能打开登录页面，访客网络隔离、NAT 或防火墙仍可能阻止玩家直连。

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

打开 `https://你的域名/` 验证注册和进房。数据库位于命名卷 `accounts` 的 `/data/accounts.sqlite`。更新前先备份，再运行 `docker compose up -d --build`。不要使用删除数据卷的清理选项。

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
- 密码使用逐账号随机盐和 Argon2id。登录凭据放在 HttpOnly、SameSite=Strict 的会话 Cookie 中，HTTPS 入口额外设置 Secure，数据库仅保存令牌摘要。会话有效期为 7 天。参数参考 [OWASP 密码存储建议](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html) 和 [会话管理建议](https://cheatsheetseries.owasp.org/cheatsheets/Session_Management_Cheat_Sheet.html)。
- 每个新联机账号只获一次 16,000 金币。消费在本局内预扣，结束后中心服务按统一价格重新核算，校验本人的换装授权。收入等于敌方本局损失的战力。各参与账号的余额、交易和战绩在同一 SQLite 事务中写入。重复提交按账号、场次和小局去重。
- 已直连的房间在中心服务短暂中断时可继续游玩。客户端仅暂存已结束小局的待提交记录，联网后重试。若状态为待同步，请保留本设备站点数据，恢复连接后在金币页面刷新。未完成的战局不会写入数据库。
- 服务器保存临时入场授权和结算所需的校验信息。整场入账时释放授权，未结束的临时授权最长保留 7 天。账号、流水、小局结果和整场战绩持续保留。免登录局域网版（包括 v1.3.2）的本机联机余额不会自动导入。
- P2P 判定玩家负责战斗和比分。中心服务优先接收判定端的结果，接管时也能由两名独立参赛者提交一致结果。若中心服务中断期间仅剩一名在线玩家，其他席位均由 AI 暂代且原判定端确已离线，可由幸存客户端补交。中心服务无法通过结算单独立重演每一次命中或排除参与方合谋。请仅在信任的玩家群体中使用虚拟金币。
- 若服务明确拒绝一笔过期或不合规的结算，可在联机金币页面核对原因，再选择「按服务器余额继续」。这会停止重试被拒绝的那一笔，不删除服务器上的账目。短时断网仍会自动重试。

## 备份与恢复

服务默认将数据库写入项目的 `.breakline/center`。正式环境建议将 `BREAKLINE_DATA_DIR` 设在程序目录之外，使用持久磁盘，并限制目录访问权限。运行单个 Node 实例，房间发现依赖进程内的短期在线名单。

1. Windows 免安装包双击 `备份联机账号.cmd`，源码运行 `npm run backup`。容器运行 `docker compose exec center npm run backup`。工具使用 [SQLite 在线备份](https://nodejs.org/api/sqlite.html#sqlitebackupsourceDb-path-options)，将独立副本写入数据目录下的 `backups` 并检查完整性。
2. 将通过校验的副本安全转存到另一块磁盘或另一台主机。容器示例为 `docker compose cp center:/data/backups ./saved-backups`。备份中有用户名、密码校验信息、金币和战绩，切勿放进公开网页或 Git 仓库。
3. 恢复时先停止服务并保留原目录。把选定副本复制到一个新的空数据目录，命名为 `accounts.sqlite`。确认服务用户对新目录有读写权限，更新数据目录配置后重启。不要混入旧库的 WAL 或 SHM 文件。容器部署可将准备好的目录绑定到 `/data`。
4. 用测试账号核对余额、最近流水和战绩后再开放入口。恢复副本不会复活旧会话和入场授权，玩家需要重新登录。备份之后尚未转存的变更无法从这份副本恢复。

## 验收

开发环境安装 Chrome 和完整依赖后可运行 `npm run test:accounts`。若要检查 10 个浏览器账号同房结算，运行 `npm run test:accounts-full`。测试使用独立的临时数据库。检查正式部署时，确认不同设备能登录、同房进局、完成一小局、换设备查看记录，并在中心服务重启后保留余额。
