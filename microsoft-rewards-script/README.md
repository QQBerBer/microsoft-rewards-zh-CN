[![Discord](https://img.shields.io/badge/Join%20Our%20Discord-5865F2?style=for-the-badge&logo=discord&logoColor=white)](https://discord.gg/8BxYbV4pkj)
[![Latest Build](https://img.shields.io/github/actions/workflow/status/TheNetsky/Microsoft-Rewards-Script/auto-release.yml?branch=v4&style=for-the-badge&label=Latest%20Build)](https://github.com/TheNetsky/Microsoft-Rewards-Script/actions/workflows/auto-release.yml)
[![Docker](https://img.shields.io/badge/Docker-GHCR-blue?style=for-the-badge&logo=docker)](https://github.com/TheNetsky/Microsoft-Rewards-Script/pkgs/container/microsoft-rewards-script)

> [!TIP]
> 本版本**只支持新版 Bing 奖励面板**，**不支持**旧版面板。
> 如果你的账号仍在使用旧版面板，请改用 [v3 分支](https://github.com/TheNetsky/Microsoft-Rewards-Script/tree/v3) 和 v3.x 版本。
>
> 使用风险自负，部分功能可能无法按预期工作。

> 说明：这份文件是脚本部分的使用说明（根据上游原版文档翻译）。想把脚本和控制面板一起部署，请看仓库根目录的 `README.md` 与 `docker-compose.yml`。

> [!IMPORTANT]
> **本仓库相对上游补充的运行行为**
> - **每日完成台账**：每个账号当天已完成的类别记录在 `sessions/run-ledger.json`。同一天被容器 cron、面板定时、补跑、手动等多个入口重复触发时，只补未完成的类别；全部完成则跳过该账号且不再登录。只有确认成功的类别才会记为完成：活动返回失败、不支持或被配置禁用、本次得分为 0、`extraOffersDryRun` 只列清单、或 Daily Set 数据缺失都不会标记完成，下次触发会继续补做（当天改配置启用禁用的活动后也会补做）。搜索必须复读配额确认剩余为 0 才算完成，只完成一部分或复读失败不标记；搜索配额本来就为 0 时直接记为完成，不再每次重新登录。Read to Earn / App 签到按 App 返回的当日剩余积分确认，只读一部分中断不算成功，剩余为 0 时不重复发请求。待领积分 `claimable_points` 字段缺失按未知处理，不作为 0 标记完成，重试只累加本次新增积分。台账写入带文件锁防并发覆盖；如果 `run-ledger.json` 损坏（非法 JSON 或结构异常），原文件会备份为 `run-ledger.json.corrupt-<时间戳>`，脚本拒绝运行任何账号并以退出码 2 结束，不会悄悄重建覆盖。`POST /start`、`POST /restart` 带 `{"forceRerun": true}` 可强制整天重跑，强制操作会写入台账审计。
> - **机器人警告冷却**：收到 `Fraud_UserWarning_BotScore_UX` 后按账号持久化冷却截止时间（`botWarningCooldownDays`，默认 3 天），冷却期内下次运行在登录前就跳过该账号，整轮以非 0 退出码结束并发出 warn 级日志。冷却仅是止损，没有证据表明等待几天就一定能解除警告或避免封号；`POST /bot-warnings/:email/clear`（带 `{"note":"原因"}`）可手动解除并留痕。
> - **补充活动安全模式**：`workers.doExtraOffers` 独立开关，新装默认关闭，需要时显式打开；打开后只上报已知类型（11 = url 奖励）的 `/earn` 活动，缺失或未知类型跳过并记录日志，不再猜测类型；新装默认 `extraOffersDryRun=true`，只列清单不实际上报（仍需登录抓取页面，不是零风险；已有配置里显式写的值不变），确认要上报再改成 `false`；上报后分次复查余额确认到账。
> - **完成判定更严格**：活动必须确认成功才写入当天台账；不支持或被配置禁用的活动不算成功（当天改配置启用后下次触发仍会补做）。搜索必须复读配额确认剩余为 0 才算完成，只完成一部分或复读失败都不标记；配额本来就为 0 时直接记为完成，避免每次重新登录。Read to Earn / App 签到按 App 返回的当日剩余积分确认，读一半中断不算成功，剩余为 0 时不重复发请求。待领积分字段 `claimable_points` 缺失时不再按 0 处理，重试只累加本次新增积分，不重复计数。
> - **配置与接口**：`contintueOnBotWarning` 已改名 `continueOnBotWarning`，旧拼写仍可读取但会提示改名；`GET /config` 的脱敏改为白名单默认拒绝，未知字段一律 `***REDACTED***`；三个 `API_ALLOW_*` 权限默认均为 `false`，需要到 `.env` 里显式开启（旧 `.env` 里仍为 `true` 的，控制接口启动时会打印 WARN 并写入面板日志提醒，不会自动改动配置）；控制接口没设置 `API_TOKEN` 或令牌少于 32 位/含重复子串/连续顺序字符/常见弱口令时拒绝绑定任何非回环地址（启动即退出），回环地址弱令牌只告警；旧 `.env` 里不足 32 位的令牌在非回环监听时升级后会拒绝启动，请先更换并同步面板令牌；`API_CORS_ORIGIN` 默认留空、不发送跨域响应头，只有显式配置来源才开启。

---

## 目录

- 快速设置（本机运行）
- 账号设置
- 配置设置
- Docker
- 控制接口与面板
- Nix 设置
- 配置选项
    - 核心
    - 执行任务
    - 活动
    - 搜索设置（含查询来源）
    - 实验性功能（含活动源码目录结构）
    - 日志
    - 代理
    - 网页推送通知
- 故障排查（手动登录、会话管理）
- 免责声明

---

## 快速设置

### 本机运行

**环境要求：** Node.js 24 及以上，以及 Git。
支持 Windows、Linux、macOS 和 WSL。

#### 获取脚本

```bash
git clone https://github.com/TheNetsky/Microsoft-Rewards-Script.git
cd Microsoft-Rewards-Script
```

或者下载最新发布的压缩包并解压。

## 账号设置

- 把 [`env.example`](env.example) 复制并改名为 `.env`，填入账号信息：

```env
ACCOUNT_1_EMAIL=email@example.com
# ACCOUNT_1_PASSWORD=your_password
```

> [!NOTE]
> `ACCOUNT_N_PASSWORD` 是可选的。需要密码登录时填写；只使用免密码或验证器登录的账号可以不填。
>
> 每个账号添加一组 `ACCOUNT_N_*`，序号不必连续：前面的序号没用到，也可以直接配置 `ACCOUNT_2` 或 `ACCOUNT_4`。账号按序号从小到大依次运行。每个账号的可选字段还包括恢复邮箱、地区、语言、代理、指纹保存等，完整列表见 [`env.example`](env.example)。

`ACCOUNT_N_LANG_CODE` 接受 BCP 47 语言代码，例如 `nl`、`it` 或 `pt-BR`。`ACCOUNT_N_GEO_LOCALE` 接受两位国家代码，默认是 `auto`。所选语言和国家会统一应用到浏览器指纹、`Accept-Language`、微软奖励应用请求头和按市场区分的请求上。`auto` 模式下，首次成功获取面板数据后会缓存微软档案里报告的国家；修改任一地区或语言设置时，会自动替换不匹配的已保存指纹。

> [!TIP]
> 两步验证账号可以设置 `ACCOUNT_N_TOTP_SECRET`，脚本会自动生成并填写 6 位验证码。获取密钥的方法：在微软安全设置里打开「管理登录方式」，添加身份验证器应用，出现二维码时选择「手动输入代码」，把那串代码填到 `.env` 里。

> [!WARNING]
> 修改 `.env` 后必须重新构建脚本。

## 配置设置

> [!WARNING]
> 如果是本机直接运行脚本，**不要**跳过这一步。

- **本机运行：** 把 `config.example.json` 复制或改名为 `config.json`（放在项目根目录），按自己的需要修改。
- **Docker：** 首次运行时会自动生成一份有效的 `config.json` 并保存到本地 `./config/`。也可以参考 `config.example.json` 手动创建 `config.json`（例如需要填写正则表达式时）。

> [!CAUTION]
> 旧版本的 `accounts.json` 和 `config.json` 与当前版本不兼容。

### 构建并运行脚本（本机版）

```bash
npm run pre-build
npm run build
npm run start
```

## Docker

- 复制示例 [`compose.yaml`](compose.yaml)
- 把 [`env.example`](env.example) 复制并改名为 `.env`，填入账号信息：

```env
ACCOUNT_1_EMAIL=email@example.com
# ACCOUNT_1_PASSWORD=your_password
```

`ACCOUNT_N_PASSWORD` 是可选的，免密码或验证器登录的账号可以不填。

- 按需要调整 `compose.yaml` 里的定时、时区和配置项。

> [!NOTE]
> 首次运行时会用默认值自动生成一份有效的 `config.json`，并保存到本地 `./config/`。
> 也可以在 `compose.yaml` 的 `environment:` 里用 `CONFIG_*` 变量自定义选项（例如并发组数、推送通知等）。
> 所有可用选项见下方[配置选项](#配置选项)的表格。
> `CONFIG_*` 变量每次启动都会生效，并且始终优先于 `./config/config.json`。

> [!TIP]
> 如果新镜像增加了配置项而你的配置里没有，容器日志会出现警告。
> 更新方法：删除 `./config/config.json` 后重启，会自动按最新示例重新生成，并重新应用 `compose.yaml` 里的覆盖项。

- 启动容器：`docker compose up -d`

> [!TIP]
> 用 `docker logs microsoft-rewards-script` 查看日志，适合查看免密登录码或排查问题。
> 也可以在 `compose.yaml` 里启用网页推送通知。

---

## 控制接口与面板

可选的控制接口让本地面板或其他受信任的工具通过 HTTP 监控并控制脚本。完整的控制接口文档（安装、认证、所有接口、请求字段、响应示例和安全建议）见 [控制接口文档](scripts/api/README.md)。

常见用法：

- 用 `GET /health` 和 `GET /status` 检查接口健康状态与当前运行状态；
- 读取实时积分、日志、错误、账号摘要、运行历史和错误诊断信息；
- 列出安全的会话元数据，删除某个账号的移动端/桌面端会话；
- 用 `POST /start` 加一个空的 JSON 请求体启动全部账号；
- 用 `POST /start` 加 `{"accountIndex":2}` 只运行一个账号；
- 用 `POST /start` 加 `{"excludedAccountIndexes":[2,4]}` 运行除指定序号外的全部账号；
- 用 `POST /stop` 或 `POST /restart` 停止或重启运行；
- 用 `GET /events` 通过服务器推送事件（SSE）实时接收日志和状态更新；
- 读取当前配置和定时计划；只有显式开启了对应的 `API_ALLOW_*` 选项后，才能修改配置和定时。

例如，用 cURL 只启动 `ACCOUNT_2`：

```bash
curl --request POST \
  --url http://127.0.0.1:3010/start \
  --header 'Authorization: Bearer YOUR_API_TOKEN' \
  --header 'Content-Type: application/json' \
  --data '{"accountIndex":2}'
```

如果想要现成的网页界面，可以使用 [Rewards Dashboard](https://github.com/mgrimace/rewards-dashboard)：它连接本控制接口，用来管理运行、账号、定时计划、日志、积分和相关脚本设置。

---

## Nix 设置

如果使用 Nix：`bash scripts/nix/run.sh`

---

## 配置选项

修改 `config.json` 可以调整行为；用 Docker 时也可以在 `compose.yaml` 里设置 `CONFIG_*` 环境变量。下面是目前所有可用选项。

> [!WARNING]
> 修改完配置后，本机运行需要重新构建脚本，Docker 需要重新创建容器。

### 核心

| 设置 | 类型 | 默认值 | 说明 | Docker 环境变量 |
| --- | --- | --- | --- | --- |
| `sessionPath` | 字符串 | `"sessions"` | 保存浏览器会话的目录 | |
| `headless` | 布尔值 | `false` | 不显示浏览器窗口运行 | Docker 中始终为 `true` |
| `clusters` | 数字 | `1` | 并发处理的账号组数量 | `CONFIG_CLUSTERS` |
| `errorDiagnostics` | 布尔值 | `false` | 把错误和未知登录页面的诊断信息保存到 `diagnostics/` | `CONFIG_ERROR_DIAGNOSTICS` |
| `ensureStreakProtection` | 布尔值 | `true` | 确保连续记录保护已开启 | `CONFIG_ENSURE_STREAK_PROTECTION` |
| `autoClaimPunchcardRewards` | 布尔值 | `false` | 自动领取已完成的打卡奖励 | `CONFIG_AUTO_CLAIM_PUNCHCARD_REWARDS` |
| `continueOnBotWarning` | 布尔值 | `false` | 收到微软机器人评分警告后仍继续（不推荐）；旧拼写 `contintueOnBotWarning` 仍兼容读取并提示改名 | `CONFIG_CONTINUE_ON_BOT_WARNING`（旧 `CONFIG_CONTINTUE_ON_BOT_WARNING` 兼容） |
| `botWarningCooldownDays` | 数字 | `3` | 记录到机器人警告后，冷却期内该账号在登录前就被跳过（1–30 天；仅为止损，不保证解除警告或避免封号） | `CONFIG_BOT_WARNING_COOLDOWN_DAYS` |
| `skipNonPointTasks` | 布尔值 | `true` | 跳过不奖励积分的任务 | `CONFIG_SKIP_NON_POINT_TASKS` |
| `extraOffersDryRun` | 布尔值 | `true`（新装默认） | 只把 `/earn` 页上符合条件的补充活动列进日志，不实际上报；抓取页面仍需登录，不是零风险；已有配置里显式写的值保持不变，确认上报时改成 `false` | `CONFIG_EXTRA_OFFERS_DRY_RUN` |
| `accountDelay.min` | 字符串 | `"1min"` | 开始下一个账号前的最短延迟 | `CONFIG_ACCOUNT_DELAY_MIN` |
| `accountDelay.max` | 字符串 | `"3min"` | 开始下一个账号前的最长延迟 | `CONFIG_ACCOUNT_DELAY_MAX` |
| `searchOnBingLocalQueries` | 布尔值 | `false` | 探索必应（ExploreOnBing）使用本地查询列表 | `CONFIG_SEARCH_ON_BING_LOCAL` |
| `globalTimeout` | 字符串 | `"30sec"` | 所有操作的超时时间 | `CONFIG_GLOBAL_TIMEOUT` |

### 执行任务

| 设置 | 类型 | 默认值 | 说明 | Docker 环境变量 |
| --- | --- | --- | --- | --- |
| `workers.doDailySet` | 布尔值 | `true` | 完成每日任务 | `CONFIG_WORKER_DAILY_SET` |
| `workers.doClaimBonusPoints` | 布尔值 | `true` | 领取奖励积分 | `CONFIG_WORKER_CLAIM_BONUS_POINTS` |
| `workers.doMorePromotions` | 布尔值 | `true` | 完成「更多活动」 | `CONFIG_WORKER_MORE_PROMOTIONS` |
| `workers.doExtraOffers` | 布尔值 | `false`（新装默认） | 每日任务之后再扫一遍 `/earn` 页上的其它日常活动（独立开关，新装默认关闭，需要时显式打开；安全模式只上报已知类型 11，未知类型跳过并记录，不猜类型；已有配置里显式写的值不变） | `CONFIG_WORKER_EXTRA_OFFERS` |
| `workers.doPunchCards` | 布尔值 | `true` | 完成打卡任务 | `CONFIG_WORKER_PUNCH_CARDS` |
| `workers.doAppPromotions` | 布尔值 | `true` | 完成应用推广 | `CONFIG_WORKER_APP_PROMOTIONS` |
| `workers.doDesktopAppQuests` | 布尔值 | `true` | 完成桌面版奖励应用的每周专属任务（本仓库新增） | 无，直接改 `config.json` |
| `workers.doDesktopSearch` | 布尔值 | `true` | 执行桌面搜索 | `CONFIG_WORKER_DESKTOP_SEARCH` |
| `workers.doMobileSearch` | 布尔值 | `true` | 执行移动搜索 | `CONFIG_WORKER_MOBILE_SEARCH` |
| `workers.doBonusSearches` | 布尔值 | `false` | 在达到上限后继续刷额外搜索 | `CONFIG_WORKER_BONUS_SEARCHES` |
| `workers.doDailyCheckIn` | 布尔值 | `true` | 完成每日签到 | `CONFIG_WORKER_DAILY_CHECKIN` |
| `workers.doReadToEarn` | 布尔值 | `true` | 完成「阅读赚积分」 | `CONFIG_WORKER_READ_TO_EARN` |
| `workers.doActivateSearchPerk` | 布尔值 | `true` | 出现「再搜索 N 次」加成时激活（在每日任务后执行） | `CONFIG_WORKER_ACTIVATE_SEARCH_PERK` |
| `workers.doVisualSearch` | 布尔值 | `false` | 激活视觉搜索连续记录并执行视觉搜索 | `CONFIG_WORKER_VISUAL_SEARCH` |

### 活动

| 设置 | 类型 | 默认值 | 说明 | Docker 环境变量 |
| --- | --- | --- | --- | --- |
| `activities.urlReward` | 布尔值 | `true` | 完成链接奖励活动 | `CONFIG_ACTIVITY_URL_REWARD` |
| `activities.searchOnBing` | 布尔值 | `true` | 完成探索必应（ExploreOnBing）任务 | `CONFIG_ACTIVITY_SEARCH_ON_BING` |

### 搜索设置

| 设置 | 类型 | 默认值 | 说明 | Docker 环境变量 |
| --- | --- | --- | --- | --- |
| `searchSettings.scrollRandomResults` | 布尔值 | `false` | 在搜索结果页随机滚动 | `CONFIG_SEARCH_SCROLL_RANDOM` |
| `searchSettings.clickRandomResults` | 布尔值 | `false` | 随机点击搜索结果链接 | `CONFIG_SEARCH_CLICK_RANDOM` |
| `searchSettings.runOnZeroPoints` | 布尔值 | `false` | 即使没有剩余搜索积分也执行搜索 | `CONFIG_SEARCH_RUN_ON_ZERO_POINTS` |
| `searchSettings.maxBonusSearches` | 数字 | `110` | 每次运行的最大额外搜索次数（开启 `doBonusSearches` 时生效） | `CONFIG_SEARCH_MAX_BONUS_SEARCHES` |
| `searchSettings.parallelSearching` | 布尔值 | `true` | 并行执行搜索 | `CONFIG_SEARCH_PARALLEL` |
| `searchSettings.clusterSearch` | 布尔值 | `true` | 将每个主题与必应建议词聚合搜索 | `CONFIG_SEARCH_CLUSTER` |
| `searchSettings.queryEngines` | 字符串数组 | 见[查询来源](#查询来源) | 构建搜索词池的来源 | `CONFIG_SEARCH_QUERY_ENGINES` \* |
| `searchSettings.searchResultVisitTime` | 字符串 | `"10sec"` | 每个搜索结果的停留时间 | `CONFIG_SEARCH_VISIT_TIME` |
| `searchSettings.searchDelay.min` | 字符串 | `"30sec"` | 两次搜索之间的最短延迟 | `CONFIG_SEARCH_DELAY_MIN` |
| `searchSettings.searchDelay.max` | 字符串 | `"1min"` | 两次搜索之间的最长延迟 | `CONFIG_SEARCH_DELAY_MAX` |
| `searchSettings.readDelay.min` | 字符串 | `"30sec"` | 阅读任务的最短延迟 | `CONFIG_SEARCH_READ_DELAY_MIN` |
| `searchSettings.readDelay.max` | 字符串 | `"1min"` | 阅读任务的最长延迟 | `CONFIG_SEARCH_READ_DELAY_MAX` |

桌面端和移动端的搜索配额按面板计数器分别统计。所有 `mobileSearch` 条目合并为移动端配额，所有 `pcSearch` 条目合并为桌面端执行；明确标记为 Edge 的计数器会单独显示用于诊断。脚本只会跳过已完成的平台，所以移动端 `60/60` 已满时，未完成的桌面端配额仍会继续执行。开启 `parallelSearching` 时，两个未完成的配额会各自在独立的浏览器上下文中同时运行。

> [!NOTE]
> \* Docker 里的 `CONFIG_*` 数组值是用逗号分隔的字符串，例如 `"error,warn"`。正则表达式必须直接写在 `config.json` 中。

#### 查询来源

`searchSettings.queryEngines` 控制主要搜索主题从哪里来。可以任选几种组合，所有选中来源的主题会汇总并去重。开启 `searchSettings.clusterSearch` 时，每个主题会按需用必应建议词扩展，打乱顺序搜索完这一簇后，再进入下一个主题。

核心来源：

| 选择器 | 来源 |
| --- | --- |
| `google` | Google 趋势（热门搜索） |
| `wikipedia` | 维基百科最多阅读条目（前一天） |
| `wikirandom` | 维基百科随机条目 |
| `hackernews` | Hacker News 首页文章 |
| `reddit` | Reddit r/popular 帖子标题 |
| `local` | 自带的 `src/functions/search-queries.json` 列表 |

RSS 源用点分路径：`rss` 表示全部源，`rss.<站点>` 表示某个站点的全部源，`rss.<站点>.<端点>` 表示单个源：

| 选择器 | 源 |
| --- | --- |
| `rss.googleTrends` | Google 趋势 RSS（`gb`、`us`） |
| `rss.googleNews` | Google 新闻（`gb`、`us`、`world`、`technology`、`business`） |
| `rss.bbc` | BBC 新闻（`top`、`world`、`technology`、`business`、`science`） |
| `rss.guardian` | 卫报（`international`、`world`、`technology`） |
| `rss.theVerge` | The Verge（`all`） |
| `rss.arsTechnica` | Ars Technica（`all`） |
| `rss.reddit` | Reddit 列表源（`popular`、`worldnews`、`technology`） |

可以在 `src/constants/rssFeeds.ts` 里添加自己的源。

默认值：

```json
[
    "google",
    "wikipedia",
    "wikirandom",
    "hackernews",
    "reddit",
    "local",
    "rss.googleTrends",
    "rss.googleNews",
    "rss.bbc",
    "rss.guardian.world",
    "rss.theVerge.all"
]
```

### 实验性功能

这些是按需开启、可能变动的功能，默认关闭。

| 设置 | 类型 | 默认值 | 说明 | Docker 环境变量 |
| --- | --- | --- | --- | --- |
| `experimental.apiSearch` | 布尔值 | `false` | 用 HTTP 执行必应搜索，不驱动浏览器页面 | `CONFIG_EXPERIMENTAL_API_SEARCH` |
| `experimental.apiSearchOnBing` | 布尔值 | `false` | 用 HTTP 而不是浏览器完成探索必应任务 | `CONFIG_EXPERIMENTAL_API_SEARCH_ON_BING` |
| `experimental.blockMedia` | 布尔值 | `false` | 登录后拦截浏览器的图片和媒体请求以减少流量 | `CONFIG_EXPERIMENTAL_BLOCK_MEDIA` |
| `experimental.edgeBrowsing` | 布尔值 | `false` | 以后台 HTTP 任务上报 30 分钟 Edge 浏览活动 | `CONFIG_EXPERIMENTAL_EDGE_BROWSING` |

开启 `experimental.blockMedia` 后，自动流程只会在完成登录验证并且会话保存之后才启用它。手动登录流程全程保持媒体加载；`npm run open-session` 因为打开的是已保存的会话，会立即套用所配置的拦截。

开启 `experimental.edgeBrowsing` 后，该任务会在正常活动流程之前启动，作为一个独立的 Promise 与每日任务、推广活动、应用活动和搜索并行执行。如果前台任务先完成，账号会保持打开直到这个 Promise 结束。没有相关推广、没有访问令牌或没有剩余 Edge 任务的账号会直接跳过。

#### 活动源码目录结构

常规活动位于 `src/functions/activities`，按职责分组：

- `rewards`：每日任务、更多推广、打卡任务及共享的推广调度
- `api`：单个奖励接口操作
- `app`：单个移动端应用活动及 App Promotions 的调度
- `search`：浏览器搜索流程、搜索跟踪及共享的 SearchOnBing 行为
- `visualSearch`：视觉搜索活动及其浏览器传输层
- `experimental`：API 搜索、API SearchOnBing、Edge 浏览及其支持的传输层

实验性活动与其他活动一起放在 `src/functions/activities/experimental` 下。只在浏览器端使用的媒体拦截器在 `src/browser/MediaBlocker.ts`。`BrowserFunc` 只包含共享的奖励/浏览器/会话传输逻辑，不包含具体的搜索或视觉搜索实现。

> [!NOTE]
> [Playwright 文档](https://playwright.dev/docs/api/class-browsercontext#browser-context-route)说明：请求路由启用期间，浏览器的 HTTP 缓存会被禁用。开启媒体拦截后，图片较多的页面通常能明显减少流量，但缓存较多的网站不保证总流量更少或加载更快。如果某个网站依赖图片/媒体的加载事件，请保持该选项关闭。

> [!NOTE]
> 接口路径更快，但依赖新版面板的接口。如果某次探索必应任务没有入账，可以把 `apiSearchOnBing` 关掉，退回浏览器方式。

无论实验性搜索设置如何，常规奖励操作都使用启动阶段捕获的 Cookie 和操作数据，不会刷新可见页面。浏览器会保持空闲，直到有基于浏览器的搜索开始。URL 奖励请求失败或未确认时，会触发一次上下文刷新并重试一次；成功的请求使用服务器返回的余额。

### 日志

| 设置 | 类型 | 默认值 | 说明 | Docker 环境变量 |
| --- | --- | --- | --- | --- |
| `debugLogs` | 布尔值 | `false` | 启用调试日志 | `CONFIG_DEBUG_LOGS` |
| `consoleLogFilter.enabled` | 布尔值 | `false` | 启用控制台日志筛选 | `CONFIG_LOG_FILTER_ENABLED` |
| `consoleLogFilter.mode` | 字符串 | `"whitelist"` | 筛选模式（白名单/黑名单） | `CONFIG_LOG_FILTER_MODE` |
| `consoleLogFilter.levels` | 字符串数组 | `["error", "warn"]` | 要筛选的日志级别 | `CONFIG_LOG_FILTER_LEVELS` \* |
| `consoleLogFilter.keywords` | 字符串数组 | `["starting account"]` | 要筛选的关键词 | `CONFIG_LOG_FILTER_KEYWORDS` \* |
| `consoleLogFilter.regexPatterns` | 字符串数组 | `[]` | 用于筛选的正则表达式 | |

> [!NOTE]
> \* Docker 里的 `CONFIG_*` 数组值是用逗号分隔的字符串，例如 `"error,warn"`。正则表达式必须直接写在 `config.json` 中。

### 代理

| 设置 | 类型 | 默认值 | 说明 | Docker 环境变量 |
| --- | --- | --- | --- | --- |
| `proxy.queryEngine` | 布尔值 | `true` | 代理查询引擎请求 | `CONFIG_PROXY_QUERY_ENGINE` |
| `proxy.ignoreCertificateErrors` | 布尔值 | `false` | 为抓包代理关闭浏览器的 TLS 证书校验 | `CONFIG_PROXY_IGNORE_CERTIFICATE_ERRORS` |

普通的 HTTP(S)/SOCKS 代理请保持 `proxy.ignoreCertificateErrors` 关闭。开启它会削弱整个浏览器上下文的 TLS 保护，只应在受信任的抓包代理无法提供有效证书时使用。

`proxy.queryEngine` 决定查询来源的 HTTP 请求是否使用账号的 HTTP 代理。要让这些 HTTP 请求走代理，需要把对应的 `ACCOUNT_N_PROXY_HTTP=true` 打开（并配置 `ACCOUNT_N_PROXY_*`）；浏览器流量则独立使用 `ACCOUNT_N_PROXY_URL`。

账号浏览器代理支持 `http://`、`https://`、`socks4://` 和 `socks5://`（只写主机名时按 HTTP 处理）。HTTP(S) 代理可以使用 `ACCOUNT_N_PROXY_USERNAME` 和 `ACCOUNT_N_PROXY_PASSWORD`；Patchright 不支持 SOCKS4/SOCKS5 代理的浏览器认证。无效的协议、端口、不完整的用户名密码以及带认证的 SOCKS 代理配置，都会在启动浏览器前、账号校验阶段被拒绝。

### 网页推送通知

| 设置 | 类型 | 默认值 | 说明 | Docker 环境变量 |
| --- | --- | --- | --- | --- |
| `webhook.discord.enabled` | 布尔值 | `false` | 启用 Discord 通知 | `CONFIG_DISCORD_ENABLED` |
| `webhook.discord.url` | 字符串 | `""` | Discord 通知地址 | `CONFIG_DISCORD_URL` |
| `webhook.telegram.enabled` | 布尔值 | `false` | 启用 Telegram 通知 | `CONFIG_TELEGRAM_ENABLED` |
| `webhook.telegram.botToken` | 字符串 | `""` | Telegram 机器人令牌 | `CONFIG_TELEGRAM_BOTTOKEN` |
| `webhook.telegram.chatId` | 字符串 | `""` | Telegram 会话编号 | `CONFIG_TELEGRAM_CHATID` |
| `webhook.ntfy.enabled` | 布尔值 | `false` | 启用 ntfy 通知 | `CONFIG_NTFY_ENABLED` |
| `webhook.ntfy.url` | 字符串 | `""` | ntfy 服务器地址 | `CONFIG_NTFY_URL` |
| `webhook.ntfy.topic` | 字符串 | `""` | ntfy 主题 | `CONFIG_NTFY_TOPIC` |
| `webhook.ntfy.token` | 字符串 | `""` | ntfy 认证令牌 | `CONFIG_NTFY_TOKEN` |
| `webhook.ntfy.title` | 字符串 | `"Microsoft-Rewards-Script"` | 通知标题 | `CONFIG_NTFY_TITLE` |
| `webhook.ntfy.tags` | 字符串数组 | `["bot", "notify"]` | 通知标签 | `CONFIG_NTFY_TAGS` \* |
| `webhook.ntfy.priority` | 数字 | `3` | 通知优先级（1-5） | `CONFIG_NTFY_PRIORITY` |
| `webhook.webhookLogFilter.enabled` | 布尔值 | `false` | 启用通知日志筛选 | `CONFIG_WEBHOOK_LOG_FILTER_ENABLED` |
| `webhook.webhookLogFilter.mode` | 字符串 | `"whitelist"` | 筛选模式（白名单/黑名单） | `CONFIG_WEBHOOK_LOG_FILTER_MODE` |
| `webhook.webhookLogFilter.levels` | 字符串数组 | `["error"]` | 要发送的日志级别 | `CONFIG_WEBHOOK_LOG_FILTER_LEVELS` \* |
| `webhook.webhookLogFilter.keywords` | 字符串数组 | `["starting account", "select number", "collected"]` | 要筛选的关键词 | `CONFIG_WEBHOOK_LOG_FILTER_KEYWORDS` \* |
| `webhook.webhookLogFilter.regexPatterns` | 字符串数组 | `[]` | 用于筛选的正则表达式 | |

> [!NOTE]
> \* Docker 里的 `CONFIG_*` 数组值是用逗号分隔的字符串，例如 `"error,warn"`。正则表达式必须直接写在 `config.json` 中。

> [!WARNING]
> **ntfy** 用户务必把 `webhookLogFilter` 设为开启，否则**所有**日志都会推送给你。
> 开启后只会推送账号开始、两步验证码和账号完成摘要。
> 可以用 `keywords` 选项自定义要接收哪些通知。

> [!NOTE]
> 配置校验和实际发送前都会拦截指向云元数据/链路本地地址的 Webhook URL（如 `169.254.169.254`、`100.100.100.200`、`metadata.google.internal`、`fd00:ec2::254`），以及解析到这些地址的主机名；请填写正常的公网 Webhook 地址。发送 Webhook 时禁止跟随 HTTP 重定向（3xx 直接视为失败），网络错误、限流和 5xx 自动重试最多 3 次；最终失败只在控制台打印 `[webhook] ... status=...` 状态码，不输出可能包含 botToken / Webhook 密钥的完整 URL。

---

## 故障排查

> [!TIP]
> 大多数登录问题都可以通过删除 `sessions` 文件夹并重新部署脚本来解决。
> 登录遇到验证码、账号锁定或异常验证时，日志会出现 `ACCOUNT-MANUAL-ACTION` 警告（账号统计标记为需要人工处理，非零退出码）；请先人工完成验证或解锁账号，再运行一次。
> 如果日志出现 `APP-LINE` 或 `RUN-END` 的 `appFailed=`，说明 App 活动线（签到 / App 推广 / Read to Earn）的 token 或 App 面板接口失败，本轮对应任务可能被整线跳过；请检查登录状态或稍后重试。多个账号没有配置独立代理时启动会打印 `MULTI-ACCOUNT-IP` 提示，这只是风险提醒，不保证防封。Read to Earn 会按当前账号地区从 App 返回的活动列表里匹配 `msnreadearn`，找不到地区活动时会跳过并记录警告。

### 手动登录

当某个账号需要交互式微软登录时，可以使用手动登录命令。它会以有界面模式打开同一个自带的修补版 Chromium 浏览器，不调用自动登录流程。你完成登录后，命令会等待浏览器在 `rewards.bing.com` 页面连续停留 5 秒，然后保存会话并自动关闭浏览器。

```bash
# 创建或刷新自动运行开始时使用的移动端会话
npm run manual-login -- --email user@example.com

# 只创建或刷新桌面端会话
npm run manual-login -- --email user@example.com --platform desktop

# 依次创建移动端和桌面端会话
npm run manual-login -- --email user@example.com --platform both

# 忽略已有 Cookie，进行全新登录
npm run manual-login -- --email user@example.com --fresh
```

邮箱必须和 `.env` 里的某个 `ACCOUNT_N_EMAIL` 一致。默认会恢复已有 Cookie；加上 `--fresh` 则不使用已有 Cookie，但开启指纹保存时仍会沿用兼容的已保存指纹。命令会使用 `.env` 中该账号的语言、地区、代理、代理账号密码和指纹设置。如果希望手动登录和自动运行的设备身份保持一致，请按所用平台开启 `ACCOUNT_N_SAVE_FINGERPRINT_MOBILE=true` 和/或 `ACCOUNT_N_SAVE_FINGERPRINT_DESKTOP=true`。

会话路径、全局超时、媒体拦截选项和代理 TLS 选项来自 `config.json`。`.env` 加载后也会应用对应的 `CONFIG_GLOBAL_TIMEOUT`、`CONFIG_EXPERIMENTAL_BLOCK_MEDIA`、`CONFIG_PROXY_IGNORE_CERTIFICATE_ERRORS` 环境变量覆盖。手动登录会强制显示浏览器窗口，并在整个交互式登录过程中延后媒体拦截（即使开启了 `experimental.blockMedia`）。自动运行只在登录验证完成并保存会话后才恢复所配置的拦截，因此登录用的验证码图片、二维码和视频不会被拦截。

请在带图形桌面的电脑上运行此命令，并已完整安装 Patchright Chromium。默认 Docker 镜像只含无界面浏览器内核，无法显示这个交互窗口。

### 会话管理

会话工具要求明确给出子命令，不带参数运行只会显示帮助，不会删除任何东西。

```bash
# 列出已保存的移动端和桌面端会话
npm run clear-sessions -- list

# 删除某个账号的会话
npm run clear-sessions -- email user@example.com

# 删除所有已保存的会话
npm run clear-sessions -- all
```

```bash
# 列出安全的会话元数据
curl --request GET \
  --url http://127.0.0.1:3010/sessions \
  --header 'Authorization: Bearer YOUR_API_TOKEN'

# 只删除 user@example.com 的移动端和桌面端会话
curl --request DELETE \
  --url http://127.0.0.1:3010/sessions/user%40example.com \
  --header 'Authorization: Bearer YOUR_API_TOKEN'
```

响应数据、Axios 示例和错误行为见[控制接口会话文档](scripts/api/README.md#session-management)。

---

## 免责声明

使用风险自负。
自动化操作微软奖励可能导致账号被暂停或封禁。
本软件仅供学习用途。
作者不对微软采取的任何行动负责。