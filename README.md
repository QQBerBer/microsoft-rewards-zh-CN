# Microsoft Rewards 脚本 + 中文面板

把 [TheNetsky/Microsoft-Rewards-Script](https://github.com/TheNetsky/Microsoft-Rewards-Script) 和 [mgrimace/rewards-dashboard](https://github.com/mgrimace/rewards-dashboard) 放在一起，面板界面翻成了中文，Docker 一条命令一起跑起来。自己用着方便，顺手整理出来。

脚本负责每日搜索、每日任务、打卡这些，跑完后会再补做页面上的其它日常活动（中英文两套都做），最后自动领取待领积分；面板在浏览器里看积分和运行记录，启停、定时、改配置。脚本这边还加了桌面应用的每周任务（`workers.doDesktopAppQuests`，默认开），搜索次数按账号等级算，不多搜。同一天被多个定时或手动重复触发时，脚本按账号、日期和活动类别记账，只补没做完的部分；只有确认成功的项目才会记为完成，失败、零分、dry-run 或计划判断无需执行的搜索都不会标完成，下次触发会继续补。碰到微软的机器人警告会持久化冷却，冷却期内下次运行在登录前就跳过。

个人学习用，遵守微软服务条款，风险自负。

## 快速开始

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
API_TOKEN=随便敲一串长一点的随机字符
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

## 界面演示

| 桌面端 | 移动端 |
| --- | --- |
| ![桌面端](rewards-dashboard/docs/Screenshot-dash.png) | ![移动端](rewards-dashboard/docs/Screenshot-mobile.png) |

面板有总览、账号、日志、运行记录、定时计划、配置、诊断、连接几个页签：总览看积分和趋势，账号页看每个账号的状态，日志和运行记录查每次跑得怎么样，定时计划设每天几点自动跑，配置页改任务开关。

## 使用说明

1. 按上面快速开始启动后，打开面板，先到「连接」页确认脚本已连上（状态正常、能看到账号）。
2. 第一次运行点控制条的「开始运行」，留意日志：需要两步验证或免密登录码时，面板顶部会提示，按提示在手机上确认。
3. 跑完在「运行记录」里看这次得了多少分、哪些任务没完成；「日志」页可以搜关键词排查。
4. 同一天可以放心多次触发（定时、补跑、手动都算）：每个账号当天已经完成的类别会记在 `sessions/run-ledger.json`，重复触发只补没做完的部分，全部做完的账号直接跳过、不再登录。台账只把确认成功的类别记为完成：活动返回失败、本次得分为 0、`extraOffersDryRun` 只列清单、或搜索计划判断无需执行，都不会标记完成，下次触发会自动补做。台账写入带文件锁，避免多个触发同时写丢更新；如果 `run-ledger.json` 损坏（不是合法 JSON 或结构不对），脚本会先把原文件备份成 `run-ledger.json.corrupt-<时间戳>`，然后拒绝运行任何账号并以退出码 2 结束，不会悄悄覆盖坏文件——确认备份后把坏文件移走再运行即可重建。确实要整天重跑时，调用控制接口 `POST /start` 并带 `{"forceRerun": true}`，这次强制重跑会记进台账审计。
5. 如果微软给某个账号弹了机器人警告（`Fraud_UserWarning_BotScore_UX`），脚本会把冷却截止时间写到台账里，冷却期内之后的运行在登录前就跳过该账号（默认冷却 3 天，配置项 `botWarningCooldownDays`）。冷却只是止损，并不代表等几天就一定能解除警告或避免封号；确认要恢复时用 `POST /bot-warnings/账号邮箱/clear` 并附上 `{"note":"原因"}`，解除操作会留审计记录。
6. 在「定时计划」里设好每天自动运行的时间，之后就不用管了，偶尔看一眼积分涨没涨。面板本地定时和机器人端定时（容器 cron / `schedule.json`）只保留一个：启用面板本地定时时，如果机器人端仍在定时，面板会尝试通过控制接口关掉它，没有远程定时权限则拒绝启用并提示。
7. 想关掉某类任务（比如移动搜索），去「配置」页关对应开关，下次运行生效；「补做其它日常活动」有独立开关 `workers.doExtraOffers`（默认开，安全模式只上报已知类型，未知类型跳过并记日志），`extraOffersDryRun=true` 时只列清单不实际上报，也不会把这类活动标成当天已完成，关掉 dry-run 后下次运行仍会补报。
8. 更新代码后重新 `docker compose up -d --build` 即可，`config/`、`sessions/`、`data/` 里的数据不会丢，升级前备份一下更稳妥。

常见问题：面板打不开先看两个容器是不是都起来了（`docker compose ps`）；提示连不上控制接口，多半是 `API_TOKEN` 两边不一致；保存配置被拒绝，检查 `.env` 里 `API_ALLOW_CONFIG_WRITE=true`；积分换日时间不对，把 `TZ` 设成你所在时区后重启。

## 配置

都在根目录 `.env` 里，模板 `.env.example` 有注释。常用的：

- `ACCOUNT_1_EMAIL` / `ACCOUNT_1_PASSWORD` / `ACCOUNT_1_TOTP_SECRET`：账号，多个账号复制成 `ACCOUNT_2_*` 往后加。免密码账号可以只填邮箱和两步验证密钥。
- `API_TOKEN`：面板和脚本共用的令牌，自己生成一串随机的。
- `TZ`：时区，默认 `Asia/Shanghai`，影响积分结算和定时。
- `CRON_SCHEDULE`：脚本自带定时，默认每天 9 点。在面板里改过定时之后以面板为准。
- `DASHBOARD_USERNAME` / `DASHBOARD_PASSWORD`：面板登录保护，两个都填才启用；监听非本机地址时必须设置。Docker 部署时若 `DASHBOARD_BIND_IP` 不是 `127.0.0.1` 又没设置登录，面板会直接拒绝启动。
- `DASHBOARD_BIND_IP`：面板在宿主机上绑定的地址，默认 `127.0.0.1`（只有本机能访问）。需要局域网访问时显式设为 `0.0.0.0`，并同时设置 `DASHBOARD_USERNAME` / `DASHBOARD_PASSWORD`。
- `API_ALLOW_CONFIG_WRITE`、`API_ALLOW_SCHEDULE_WRITE`、`API_ALLOW_CONFIG_REVEAL`：是否允许面板改配置、改机器人端定时、查看配置里的密钥明文。三个默认都是 `false`（面板只读、不显示密钥），需要时再在 `.env` 里显式改成 `true` 并重启。旧版 `.env` 里仍然开着这些开关的，控制接口启动时会打印一条 WARN 提醒核对，不会自动改你的配置。
- `API_CORS_ORIGIN`：控制接口允许的跨站来源，默认留空（不发送跨域响应头，仅同源访问）；只有确实需要别的网页直接调用控制接口时才填写具体来源，填 `*` 会在启动时告警。

脚本本身的任务开关（每日任务、搜索、打卡等）在面板「配置」页，或者直接改 `config/config.json`。完整说明看 `microsoft-rewards-script/README.md`。常用的新配置项：

- `continueOnBotWarning`（默认 `false`）：检测到机器人警告后即使仍在冷却期也继续跑，不建议开；旧拼写 `contintueOnBotWarning` 仍能读取，但会提示改名。
- `botWarningCooldownDays`（默认 `3`）：检测到警告后冷却多少天，冷却期内该账号的运行在登录前就会被跳过。
- `workers.doExtraOffers`（默认 `true`）：每天任务之外再扫一遍 `/earn` 页上的其它可上报活动；安全模式下只处理已知类型（11 = url 奖励），未知类型跳过并记录，不会猜类型。
- `extraOffersDryRun`（默认 `false`）：只把符合条件的活动列在日志里不实际上报。注意抓取页面本身仍要登录账号，不是零风险操作。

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

不用 Docker 也能本机跑，两个子目录的 README 里有各自的启动方式，记得脚本要开 `API_MODE=true`，面板的 `CONTROL_API_URL` 指向脚本的 3010 端口，令牌两边一致。

## 安全

- `.env`、`config/`、`sessions/`、`data/` 里有账号、密码、令牌和登录状态，不要提交到仓库，也不要发给别人；`data/dashboard.sqlite` 里的连接令牌未加密保存，备份同样要妥善保管。
- 面板默认只监听 `127.0.0.1`（直接 `npm start` 时默认 `HOST=127.0.0.1`；Docker 部署默认只把宿主机 `127.0.0.1:8890` 映射进去）。局域网或公网访问必须显式开启：设置 `DASHBOARD_BIND_IP=0.0.0.0` 并同时设置 `DASHBOARD_USERNAME` 和 `DASHBOARD_PASSWORD`；Docker 里开放非回环地址却没设登录时面板会拒绝启动，不再只是打印警告。
- 面板的三个敏感权限（改配置、改定时、看密钥明文）默认关闭；配置接口的脱敏改成了白名单式（默认拒绝），只有明确列出的非敏感字段才会明文返回，以后新增的未知字段会默认打码。
- 脚本控制接口默认只绑定本机 `127.0.0.1:3010`，别暴露到公网。没设置 `API_TOKEN` 时接口会拒绝监听任何非回环地址（启动即退出）；`API_CORS_ORIGIN` 默认留空，不向其他网站开放跨域调用。需要临时强制整天重跑或手动解除 Bot 警告冷却，请通过本机带令牌的接口操作，操作都会写入 `sessions/run-ledger.json` 的审计记录。
- 从旧版本升级：旧模板里 `API_ALLOW_*` 默认是 `true`、面板端口是 `0.0.0.0:8890`、面板无登录。新模板已改为默认关闭/仅本机；已存在的 `.env` 不会被静默改动，控制接口启动时如果发现 `API_ALLOW_*` 仍为 `true` 会打印 WARN 提醒，请核对一遍并按需显式开启。

## 致谢

- 脚本原项目 [TheNetsky/Microsoft-Rewards-Script](https://github.com/TheNetsky/Microsoft-Rewards-Script)，GPL-3.0
- 面板原项目 [mgrimace/rewards-dashboard](https://github.com/mgrimace/rewards-dashboard)，MIT

版权归各自原作者，遵循相同许可。面板单独的仓库在 [rewards-dashboard-zh-CN](https://github.com/QQBerBer/rewards-dashboard-zh-CN)。
