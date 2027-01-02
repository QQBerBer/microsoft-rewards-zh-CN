# Microsoft Rewards 脚本 + 中文面板

把 [TheNetsky/Microsoft-Rewards-Script](https://github.com/TheNetsky/Microsoft-Rewards-Script) 和 [mgrimace/rewards-dashboard](https://github.com/mgrimace/rewards-dashboard) 放在一起，面板界面翻成了中文，Docker 一条命令一起跑起来。自己用着方便，顺手整理出来。

脚本负责每日搜索、每日任务、打卡这些，跑完后会再补做页面上的其它日常活动（中英文两套都做），最后自动领取待领积分；面板在浏览器里看积分和运行记录，启停、定时、改配置。脚本这边还加了桌面应用的每周任务（`workers.doDesktopAppQuests`，默认开），搜索次数按账号等级算，不多搜。同一天被多个定时或手动重复触发时，脚本按账号、日期和活动类别记账，只补没做完的部分；只有确认成功的项目才会记为完成，失败、零分、dry-run 或计划判断无需执行的搜索都不会标完成，下次触发会继续补。碰到微软的机器人警告会持久化冷却，冷却期内下次运行在登录前就跳过。

个人学习用，遵守微软服务条款，风险自负。

## 先选装在哪：本机直跑 / 本机 Docker / 云服务器

先想清楚脚本跑在哪台电脑上，再往下看。

| 方式 | 适合谁 | 出口 IP | 主要代价 |
| --- | --- | --- | --- |
| 本机直跑（推荐大多数人） | 每天会用这台电脑、能保持开机 | 家里/日常网络的公网 IP，和平时登录微软账号一致 | 电脑休眠、合盖、断网时定时不会执行；需要自己装 Node.js |
| 本机 Docker | 已经在用 Docker Desktop、想一条命令跑两个服务 | 同上（仍是本机网络） | 同样怕休眠；Docker Desktop 要开机并常驻 |
| 云服务器 / VPS | 需要 24 小时开机、能远程处理登录验证 | 机房 IP，和家庭宽带不同 | 机房 IP/代理更容易触发风控；需要自己会看日志、处理验证码或免密登录码；不推荐作为国区账号的首选 |

- **出口 IP**：本机直跑和本机 Docker 都走你日常宽带的公网 IP，和平时在浏览器登录 Bing / 微软账号的出口一致，少一个“IP 地区/机房”的变量。云服务器或代理会换成机房 IP；频繁切换 VPN/代理出口更不稳定，脚本不承诺防封。
- **国区账号的好处与边界**：国内网络直连微软服务延迟低，不需要给账号配代理，和账号日常使用地区一致。国区每天能做的活动、能拿的积分以你账号页面/App 实际显示为准，通常比美区少；脚本会按账号实际地区和语言获取活动，不会伪造地区，也不会为了多分劝你切区。页面没有的活动、0 分活动或接口没返回的活动不会被当作完成，日志会写明原因。
- **国区账号语言/地区示例**：`.env.example` 里已给出 `ACCOUNT_N_GEO_LOCALE=auto`（或显式 `CN`）和 `ACCOUNT_N_LANG_CODE=zh-CN` 的注释示例；不改也能跑，`auto` 会沿用微软档案里的国家，语言默认 `en`。
- **休眠/关机的代价**：脚本靠触发时运行（面板本地定时、容器 cron 或手动点「开始运行」）。电脑休眠、合盖、断网时定时不会执行；建议接电源并把自动休眠调长或关闭，或者开机后到面板点一次「开始运行」补跑。台账只会补当天还没完成的类别，已完成的不重复做（跨天以 `TZ` 时区为准）。
- **云服务器注意**：如果确实要放云上，用固定、干净、和账号地区一致的出口 IP，不要公开 3010/8890 端口；远程登录验证、免密码需要你自己能及时处理。

## 快速开始（Docker）

部署用 Docker，脚本和面板会一起启动。第一次大概需要 10 分钟，主要是等镜像构建；之后日常使用都在浏览器面板里完成。

### 第 1 步：装 Docker

- Windows / Mac：去 [docker.com](https://www.docker.com/products/docker-desktop/) 下载 Docker Desktop，一路下一步装好，打开它，等左下角显示运行中（绿色）再继续。
- Linux 服务器：按 [官方文档](https://docs.docker.com/engine/install/) 装 Docker Engine，Compose 一般会一起装好。

装好后可以在终端里运行 `docker --version` 确认一下，能输出版本号即可。

### 第 2 步：下载这个仓库

可以直接下载 ZIP：本页面右上角 **Code** → **Download ZIP**，解压到任意目录；也可以用 git 克隆：`git clone https://github.com/QQBerBer/microsoft-rewards-zh-CN.git`。

### 第 3 步：填账号

在仓库根目录把 `.env.example` 复制为 `.env`，用任意文本编辑器打开，填好下面几项：

```ini
ACCOUNT_1_EMAIL=你的微软账号邮箱
ACCOUNT_1_PASSWORD=你的密码
API_TOKEN=至少 32 位的随机长字符串
```

模板里密码和两步验证密钥两行默认是注释状态（行首有 `#`），填写时把 `#` 去掉。开了两步验证的账号需要填 `ACCOUNT_1_TOTP_SECRET`；免密码登录的账号可以只填邮箱和两步验证密钥。其余配置保持默认即可，需要调整时再看下面「配置」一节。

### 第 4 步：启动

在仓库根目录打开终端（Windows 可在文件夹空白处右键选择「在终端中打开」，Mac 可右键文件夹选择「新建位于文件夹位置的终端窗口」），执行：

```bash
docker compose up -d --build
```

第一次运行要下载和构建，等几分钟，看到两个容器都启动（`Started`）就好了。以后再启动不用加 `--build`。

### 第 5 步：打开面板

浏览器打开 http://127.0.0.1:8890 进入面板。建议先点控制条的「开始运行」手动跑一次确认账号能正常登录，需要手机确认时面板会有提示；确认无误后在「定时计划」里设置每天自动运行的时间。

面板默认是只读模式（`.env` 里三个 `API_ALLOW_*` 默认 `false`），可以直接看日志和积分；要回网页上改配置、改定时或显示密钥明文，把对应开关改成 `true` 并重启。

想停掉：在同一个文件夹的终端里输入 `docker compose down`。数据都存在文件夹里的 `config/`、`sessions/`、`data/`，停掉不会丢。

遇到问题可以先看下面「使用说明」里的常见问题，解决不了的欢迎到 Issues 提问，附上报错日志会更容易定位。

## 本机直跑（不用 Docker）

下面以 Windows PowerShell 为例，macOS/Linux 把 `Copy-Item` 换成 `cp`、路径分隔符换成 `/` 即可。脚本要求 Node.js 24 或更高（`node -v` 查看），面板要求 Node.js 22.13 或更高，直接装 Node.js 24 最省事。

1. 获取代码并进入目录：

   ```powershell
   git clone https://github.com/QQBerBer/microsoft-rewards-zh-CN.git
   cd microsoft-rewards-zh-CN
   ```

2. 安装并构建脚本：

   ```powershell
   cd microsoft-rewards-script
   npm install
   npx patchright install chromium
   npm run build
   ```

   Linux 如果提示缺少浏览器系统依赖，按 Patchright 的提示安装（或用系统包管理器补齐依赖）。

3. 配置脚本：

   ```powershell
   Copy-Item ..\.env.example .env
   Copy-Item config.example.json config.json
   ```

   编辑 `microsoft-rewards-script\.env`：填 `ACCOUNT_1_EMAIL`、`ACCOUNT_1_PASSWORD`（免密账号可不填密码，改填 `ACCOUNT_1_TOTP_SECRET`）和 `API_TOKEN`（至少 32 个字符的随机字符串，建议用 `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"` 生成）。多个账号复制成 `ACCOUNT_2_*`、`ACCOUNT_3_*` 往后加。国区账号可以按需取消注释 `ACCOUNT_1_GEO_LOCALE=auto`（或显式 `CN`）和 `ACCOUNT_1_LANG_CODE=zh-CN`（默认 `en`），不改也能自动识别档案国家。`API_HOST` 默认 `127.0.0.1`、`API_PORT` 默认 `3010`，不写也可以。`config.json` 里可以按需改任务开关（默认只读状态下先不用动）。

4. 启动控制接口（保持这个终端开着）：

   ```powershell
   npm run api
   ```

   看到 `listening on http://127.0.0.1:3010` 就表示好了。这个服务平时不登录账号，面板点「开始运行」或定时到点时才启动跑分进程。只想手动跑一次、不需要面板时，也可以直接 `npm start`（跑完退出）。

5. 配置并启动面板（新开一个终端，先回到仓库根目录）：

   ```powershell
   cd rewards-dashboard\rewards-dashboard
   Copy-Item env.example .env
   # 编辑 .env：CONTROL_API_URL=http://127.0.0.1:3010
   # CONTROL_API_TOKEN 填和上面脚本 .env 里 API_TOKEN 相同的值
   # TZ 设为 Asia/Shanghai；HOST 保持 127.0.0.1
   npm start
   ```

   面板不需要安装依赖（只用 Node 内置模块）。浏览器打开 `http://127.0.0.1:8890`。

6. 首次运行：在面板控制条点「开始运行」，需要两步验证或免密码确认时按面板提示在手机上操作；跑完在「运行记录」看结果。之后在「定时计划」里设置每天本地定时（本地定时要求控制接口和面板都保持运行，电脑在计划时间附近不休眠）。

7. 开机自启（可选）：Windows 可以用「任务计划程序」创建登录时触发的任务，分别启动上面两条命令（工作目录分别指向 `microsoft-rewards-script` 和 `rewards-dashboard\rewards-dashboard`），或把命令做成启动文件夹快捷方式；macOS 可用 launchd，Linux 可用 systemd 用户服务。只需要保持本机常驻，不要在路由器/云安全组把 3010、8890 映射到公网。

8. 更新代码（在仓库根目录执行）：

   ```powershell
   git pull
   cd microsoft-rewards-script
   npm install
   npm run build
   ```

   然后重启控制接口和面板。登录会话、台账在 `microsoft-rewards-script\sessions\`，配置在 `microsoft-rewards-script\config.json`，面板数据在 `rewards-dashboard\rewards-dashboard\data\`，更新不会动它们。

## 界面演示

| 桌面端 | 移动端 |
| --- | --- |
| ![桌面端](rewards-dashboard/docs/Screenshot-dash.png) | ![移动端](rewards-dashboard/docs/Screenshot-mobile.png) |

面板有总览、账号、日志、运行记录、定时计划、配置、诊断、连接几个页签：总览看积分和趋势，账号页看每个账号的状态，日志和运行记录查每次跑得怎么样，定时计划设每天几点自动跑，配置页改任务开关。

## 使用说明

1. 按上面快速开始启动后，打开面板，先到「连接」页确认脚本已连上（状态正常、能看到账号）。
2. 第一次运行点控制条的「开始运行」，留意日志：需要两步验证或免密登录码时，面板顶部会提示，按提示在手机上确认。
3. 跑完在「运行记录」里看这次得了多少分、哪些任务没完成；「日志」页可以搜关键词排查。
4. 同一天可以放心多次触发（定时、补跑、手动都算）：每个账号当天已经完成的类别会记在 `sessions/run-ledger.json`，重复触发只补没做完的部分，全部做完的账号直接跳过、不再登录。台账只把确认成功的类别记为完成：活动返回失败、不支持或被配置禁用、本次得分为 0、`extraOffersDryRun` 只列清单、或 Daily Set 数据缺失都不会标记完成，下次触发会自动补做。搜索必须重新读取配额并确认剩余为 0 才算完成（只完成一部分、配额复读失败或无法确认都不算）；搜索配额本来就为 0 时则在本次直接记为完成，不会每次重新登录。Read to Earn 按 App 返回的当日剩余积分确认，只读了一部分就中断不算成功；当日剩余为 0 的阅读和 App 签到不再重复发请求。台账写入带文件锁，避免多个触发同时写丢更新；如果 `run-ledger.json` 损坏（不是合法 JSON 或结构不对），脚本会先把原文件备份成 `run-ledger.json.corrupt-<时间戳>`，然后拒绝运行任何账号并以退出码 2 结束，不会悄悄覆盖坏文件——确认备份后把坏文件移走再运行即可重建。确实要整天重跑时，调用控制接口 `POST /start` 并带 `{"forceRerun": true}`，这次强制重跑会记进台账审计。
5. 如果微软给某个账号弹了机器人警告（`Fraud_UserWarning_BotScore_UX`），脚本会把冷却截止时间写到台账里，冷却期内之后的运行在登录前就跳过该账号（默认冷却 3 天，配置项 `botWarningCooldownDays`）。冷却只是止损，并不代表等几天就一定能解除警告或避免封号；确认要恢复时用 `POST /bot-warnings/账号邮箱/clear` 并附上 `{"note":"原因"}`，解除操作会留审计记录。登录遇到验证码、账号锁定或异常验证时，本轮会以 `ACCOUNT-MANUAL-ACTION` 警告和 `ACCOUNT-ERROR` 标记为“需要人工处理”并通知（非零退出码），不会当作普通失败静默重试。App 签到 / App 推广 / Read to Earn 依赖的 token 或 App 面板取数失败时，本轮日志和 `RUN-END` 汇总会给出 `APP-LINE` / `appFailed` 告警，不再静默跳过；多个账号共用同一出口 IP（未配代理）时启动会打印 `MULTI-ACCOUNT-IP` 风险提示（只是提醒，不是防封保证）。
6. 在「定时计划」里设好每天自动运行的时间，之后就不用管了，偶尔看一眼积分涨没涨。面板本地定时每次会在计划时间后随机延迟 0 到「随机延迟上限」分钟（默认 0-15，可设 0-60；填 0 关闭），避免每天固定同一秒登录；机器人容器端对应 `MIN_SLEEP_MINUTES` / `MAX_SLEEP_MINUTES`（默认 5-50）。面板本地定时和机器人端定时（容器 cron / `schedule.json`）只保留一个：启用面板本地定时时，如果机器人端仍在定时，面板会尝试通过控制接口关掉它，没有远程定时权限则拒绝启用并提示。Read to Earn 不再写死美区 offer id，会从 App 返回的促销列表里按地区匹配 `msnreadearn` 活动；找不到就记录警告并跳过，不会拿美区活动硬提交。
7. 想关掉某类任务（比如移动搜索），去「配置」页关对应开关，下次运行生效；「补做其它日常活动」有独立开关 `workers.doExtraOffers`，**新装默认关闭**，需要时在配置页打开；打开后新装 `extraOffersDryRun` 默认 `true`，只把符合条件的活动列在日志里不实际上报（安全模式只列已知类型，未知类型跳过并记日志），也不会把这类活动标成当天已完成；确认要正式上报再改成 `false`，关掉后下次运行仍会补报（已有配置里显式写的值不会被改动）。
8. 更新代码后重新 `docker compose up -d --build` 即可，`config/`、`sessions/`、`data/` 里的数据不会丢，升级前备份一下更稳妥。

常见问题：面板打不开先看两个容器是不是都起来了（`docker compose ps`）；提示连不上控制接口，多半是 `API_TOKEN` 两边不一致；保存配置被拒绝，检查 `.env` 里 `API_ALLOW_CONFIG_WRITE=true`；积分换日时间不对，把 `TZ` 设成你所在时区后重启。

## 配置

都在根目录 `.env` 里，模板 `.env.example` 有注释。常用的：

- `ACCOUNT_1_EMAIL` / `ACCOUNT_1_PASSWORD` / `ACCOUNT_1_TOTP_SECRET`：账号，多个账号复制成 `ACCOUNT_2_*` 往后加。免密码账号可以只填邮箱和两步验证密钥。
- `API_TOKEN`：面板和脚本共用的令牌，自己生成一串随机字符串，至少 32 个字符（建议 32 字节随机十六进制）；非回环监听时少于 32 位、重复子串、连续顺序字符或常见弱口令都会被拒绝启动，回环地址只告警。升级提醒：旧 `.env` 里不足 32 位的令牌在非回环监听（如 Docker 容器内或设了非本机 `API_HOST`）升级后会拒绝启动，请先换成长随机串并同步面板的 `CONTROL_API_TOKEN`。
- `TZ`：时区，默认 `Asia/Shanghai`，影响积分结算和定时。
- `CRON_SCHEDULE`：脚本自带定时，默认每天 9 点。在面板里改过定时之后以面板为准。
- `DASHBOARD_USERNAME` / `DASHBOARD_PASSWORD`：面板登录保护，两个都填才启用；监听非本机地址时必须设置。Docker 部署时若 `DASHBOARD_BIND_IP` 不是 `127.0.0.1` 又没设置登录，面板会直接拒绝启动。
- `DASHBOARD_BIND_IP`：面板在宿主机上绑定的地址，默认 `127.0.0.1`（只有本机能访问）。需要局域网访问时显式设为 `0.0.0.0`，并同时设置 `DASHBOARD_USERNAME` / `DASHBOARD_PASSWORD`。
- `API_ALLOW_CONFIG_WRITE`、`API_ALLOW_SCHEDULE_WRITE`、`API_ALLOW_CONFIG_REVEAL`：是否允许面板改配置、改机器人端定时、查看配置里的密钥明文。三个默认都是 `false`（面板只读、不显示密钥），需要时再在 `.env` 里显式改成 `true` 并重启。旧版 `.env` 里仍然开着这些开关的，控制接口启动时会打印一条 WARN 提醒核对，不会自动改你的配置。
- `API_CORS_ORIGIN`：控制接口允许的跨站来源，默认留空（不发送跨域响应头，仅同源访问）；只有确实需要别的网页直接调用控制接口时才填写具体来源，填 `*` 会在启动时告警。

脚本本身的任务开关（每日任务、搜索、打卡等）在面板「配置」页，或者直接改 `config/config.json`。完整说明看 `microsoft-rewards-script/README.md`。常用的新配置项：

- `continueOnBotWarning`（默认 `false`）：检测到机器人警告后即使仍在冷却期也继续跑，不建议开；旧拼写 `contintueOnBotWarning` 仍能读取，但会提示改名。
- `botWarningCooldownDays`（默认 `3`）：检测到警告后冷却多少天，冷却期内该账号的运行在登录前就会被跳过。
- `workers.doExtraOffers`（新装默认 `false`）：每天任务之外再扫一遍 `/earn` 页上的其它可上报活动；需要时在配置页打开；安全模式下只处理已知类型（11 = url 奖励），未知类型跳过并记录，不会猜类型。
- `extraOffersDryRun`（新装默认 `true`）：只把符合条件的活动列在日志里不实际上报；确认要正式上报再改成 `false`（已有配置里显式写的值保持不变）。打开 `workers.doExtraOffers` 后默认仍先走 dry-run。注意抓取页面本身仍要登录账号，不是零风险操作。

### 强制重跑与解除 Bot 警告冷却

这两个操作面板上还没有按钮，需要在本机调用控制接口（请求头带 `API_TOKEN`）：

```bash
# 强制今天整天重跑（会在 sessions/run-ledger.json 留下审计记录）
curl -X POST http://127.0.0.1:3010/start \
  -H "Authorization: Bearer 你的API_TOKEN" -H "Content-Type: application/json" \
  -d '{"forceRerun": true}'

# 查看各账号的 Bot 警告冷却状态
curl http://127.0.0.1:3010/bot-warnings -H "Authorization: Bearer 你的API_TOKEN"

# 手动解除某个账号的冷却（note 会写进审计记录）
curl -X POST "http://127.0.0.1:3010/bot-warnings/账号邮箱/clear" \
  -H "Authorization: Bearer 你的API_TOKEN" -H "Content-Type: application/json" \
  -d '{"note": "人工确认账号状态正常"}'
```

## 目录

- `microsoft-rewards-script/` 脚本源码，基于上游 4.3.2
- `rewards-dashboard/` 面板源码，基于上游 2.4.1，中文界面
- `docker-compose.yml` 一键部署
- `config/`、`sessions/`、`data/` 首次启动自动生成，存配置、登录会话和面板数据库（`sessions/run-ledger.json` 是每日完成台账与 Bot 警告状态）
- 本机直跑的数据位置：`microsoft-rewards-script/config.json`、`microsoft-rewards-script/sessions/`、`rewards-dashboard/rewards-dashboard/data/`，不需要 Docker

本机直跑步骤见上面「本机直跑（不用 Docker）」一节；控制接口只监听 `127.0.0.1:3010`，面板的 `CONTROL_API_URL` 指向它，两边 `API_TOKEN` 一致即可。

## 安全

- `.env`、`config/`、`sessions/`、`data/` 里有账号、密码、令牌和登录状态，不要提交到仓库，也不要发给别人；`data/dashboard.sqlite` 里的连接令牌未加密保存，备份同样要妥善保管。
- 面板默认只监听 `127.0.0.1`（直接 `npm start` 时默认 `HOST=127.0.0.1`；Docker 部署默认只把宿主机 `127.0.0.1:8890` 映射进去）。局域网或公网访问必须显式开启：设置 `DASHBOARD_BIND_IP=0.0.0.0` 并同时设置 `DASHBOARD_USERNAME` 和 `DASHBOARD_PASSWORD`；Docker 里开放非回环地址却没设登录时面板会拒绝启动，不再只是打印警告。`sample-stack-compose.yaml` 的端口映射和容器环境变量使用同一个 `DASHBOARD_BIND_IP`，不会出现只改一处的情况。
- 同一 Docker 网络里的其他容器、或宿主机上的反向代理，可以绕过宿主机端口绑定直接访问面板容器的 8890 端口；这类部署必须自己给面板设置登录用户名和密码，并限制同网络容器/反代访问。如果反向代理对外终止 HTTPS，反代到面板这一段通常是明文 HTTP（Basic 登录凭据和令牌都会明文经过这一段），请让反代和面板在同一台机器或可信内网内通信，不要跨不可信网络。
- 面板的三个敏感权限（改配置、改定时、看密钥明文）默认关闭；配置接口的脱敏改成了白名单式（默认拒绝），只有明确列出的非敏感字段才会明文返回，以后新增的未知字段会默认打码。
- 面板登录（基础认证）默认有失败限速：同一来源（只认 TCP 连接来源 IP，不信任可伪造的转发头）10 分钟内连续失败 5 次会临时锁定 15 分钟并返回 429 + `Retry-After`；锁定期间**正确密码也会被拒绝**，而且经反向代理或 NAT 后多个访问者共用同一来源 IP，一人连续输错五次会让所有人一起锁 15 分钟。建议在反向代理层另做访问控制/限速；重启面板会清空内存中的失败记录，分布式慢速爆破也不在它的防护范围内。所有响应带 CSP、`X-Frame-Options: DENY`、`X-Content-Type-Options: nosniff`、`Referrer-Policy: no-referrer` 和 `Permissions-Policy` 等安全头；图标样式与字体已本地化到 `public/vendor/phosphor/`，CSP 现在只允许本站资源（样式仍允许内联样式属性）。`frame-ancestors 'none'` 会阻止把面板嵌进 Home Assistant 等第三方页面，需要嵌入请单独部署一层受控代理并自行评估风险。主题文件路径只允许合法的 `*Theme.ts` 文件名并做真实路径校验。
- 出站地址拦截：面板保存的控制接口地址和实际请求前都会拦截云元数据/链路本地地址（如 `169.254.169.254`、`100.100.100.200`、`metadata.google.internal`、`fd00:ec2::254`），解析校验后会把解析到的 IP 固定给本次连接，避免校验后 DNS 被换成元数据地址；客户端不跟随 HTTP 重定向（收到 3xx 直接报错），本机、Docker 服务名和常规私网控制接口地址仍然允许。脚本的 Discord/ntfy/Telegram Webhook 同样做地址拦截，发送时禁止跟随重定向，失败会重试 3 次，最终失败只打印状态码不泄露 Webhook 凭据。
- 面板导出的单服务器数据库快照（`POST /api/connections/:id/export`）文件权限为 0600，但包含该连接的访问令牌，按密码级别保管，不要上传或分享。
- 脚本控制接口默认只绑定本机 `127.0.0.1:3010`，别暴露到公网。没设置 `API_TOKEN` 或 `API_TOKEN` 过短/是弱口令时，接口拒绝监听任何非回环地址（启动即退出）；`API_CORS_ORIGIN` 默认留空，不向其他网站开放跨域调用。需要临时强制整天重跑或手动解除 Bot 警告冷却，请通过本机带令牌的接口操作，操作都会写入 `sessions/run-ledger.json` 的审计记录。回环地址且没设置令牌时，本机其他进程也能调用接口，只适合可信的单人电脑。
- 从旧版本升级：旧模板里 `API_ALLOW_*` 默认是 `true`、面板端口是 `0.0.0.0:8890`、面板无登录。新模板已改为默认关闭/仅本机；已存在的 `.env` 不会被静默改动，控制接口启动时如果发现 `API_ALLOW_*` 仍为 `true` 会打印 WARN 提醒（同时写入面板「日志」页的控制器日志），请核对一遍并按需显式开启。旧 compose 里全网卡且无登录的面板升级后会拒绝启动，请把绑定改回 `127.0.0.1` 或设置面板登录；`API_CORS_ORIGIN=*` 建议删掉或改成具体来源。容器启动脚本现在会校验 `TZ` 必须是系统存在的时区、`CRON_SCHEDULE` 必须是合法的 5 段表达式，非法值直接报错退出——升级前先核对 `.env`，存量部署里写错的时区或 cron 会导致容器起不来。面板镜像改为以 `node` 用户（UID 1000）运行；Linux 上旧的 `./data` 若由 root 创建，升级后可能报数据库只读/无法写入，请先执行 `sudo chown -R 1000:1000 ./data` 再启动（Windows Docker Desktop 一般不需要）。基础镜像已固定到 Node 24 slim 的 digest，GitHub Actions 已全部钉到提交哈希；合并仓与独立面板仓各自 CI 会运行 `scripts/check-dashboard-source.js` 校验 `SOURCE_MANIFEST.json`，防止两仓面板源码漂移。依赖审计覆盖全部依赖并拦截中危及以上，当前为 0 个已知漏洞（仍建议定期复查）。

## 致谢

- 脚本原项目 [TheNetsky/Microsoft-Rewards-Script](https://github.com/TheNetsky/Microsoft-Rewards-Script)，GPL-3.0
- 面板原项目 [mgrimace/rewards-dashboard](https://github.com/mgrimace/rewards-dashboard)，MIT

版权归各自原作者，遵循相同许可。面板单独的仓库在 [rewards-dashboard-zh-CN](https://github.com/QQBerBer/rewards-dashboard-zh-CN)。

## 许可证

- 根目录 `LICENSE` 为 GPL-3.0-or-later，适用于本合并仓库整体及 `microsoft-rewards-script/` 目录。
- `rewards-dashboard/` 目录沿用上游 MIT 许可，详见 `rewards-dashboard/LICENSE`。
- 图标字体 `public/vendor/phosphor/` 来自 Phosphor Icons，MIT 许可，许可证见该目录 `LICENSE`。
