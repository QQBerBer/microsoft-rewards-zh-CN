# Microsoft Rewards 脚本 + 中文面板

把 [TheNetsky/Microsoft-Rewards-Script](https://github.com/TheNetsky/Microsoft-Rewards-Script) 和 [mgrimace/rewards-dashboard](https://github.com/mgrimace/rewards-dashboard) 放在一起，面板界面翻成了中文，Docker 一条命令一起跑起来。自己用着方便，顺手整理出来。

脚本负责每日搜索、每日任务、打卡这些；面板在浏览器里看积分和运行记录，启停、定时、改配置。脚本这边还加了桌面应用的每周任务（`workers.doDesktopAppQuests`，默认开），搜索次数按账号等级算，不多搜。

个人学习用，遵守微软服务条款，风险自负。

## 快速开始

需要 Docker 和 Docker Compose。

```bash
cp .env.example .env   # 填账号邮箱/密码，API_TOKEN 改成一串随机长字符
docker compose up -d --build
```

打开 http://127.0.0.1:8890 就是面板。定时在面板的「定时计划」里设，配置在「配置」页改。

停掉：`docker compose down`

## 配置

都在根目录 `.env` 里，模板 `.env.example` 有注释。常用的：

- `ACCOUNT_1_EMAIL` / `ACCOUNT_1_PASSWORD` / `ACCOUNT_1_TOTP_SECRET`：账号，多个账号复制成 `ACCOUNT_2_*` 往后加。免密码账号可以只填邮箱和两步验证密钥。
- `API_TOKEN`：面板和脚本共用的令牌，自己生成一串随机的。
- `TZ`：时区，默认 `Asia/Shanghai`，影响积分结算和定时。
- `CRON_SCHEDULE`：脚本自带定时，默认每天 9 点。在面板里改过定时之后以面板为准。
- `DASHBOARD_USERNAME` / `DASHBOARD_PASSWORD`：面板登录保护，两个都填才启用。

脚本本身的任务开关（每日任务、搜索、打卡等）在面板「配置」页，或者直接改 `config/config.json`。完整说明看 `microsoft-rewards-script/README.md`。

## 目录

- `microsoft-rewards-script/` 脚本源码，基于上游 4.3.2
- `rewards-dashboard/` 面板源码，基于上游 2.4.1，中文界面
- `docker-compose.yml` 一键部署
- `config/`、`sessions/`、`data/` 首次启动自动生成，存配置、登录会话和面板数据库

不用 Docker 也能本机跑，两个子目录的 README 里有各自的启动方式，记得脚本要开 `API_MODE=true`，面板的 `CONTROL_API_URL` 指向脚本的 3010 端口，令牌两边一致。

## 安全

`.env`、`config/`、`sessions/`、`data/` 里有账号、密码、令牌和登录状态，不要提交到仓库，也不要发给别人。面板默认没开登录保护，只在本机用没问题；要放到公网，先设面板账号密码，再套一层反向代理。脚本的控制接口 3010 端口只绑了本机，别暴露出去。

## 致谢

- 脚本原项目 [TheNetsky/Microsoft-Rewards-Script](https://github.com/TheNetsky/Microsoft-Rewards-Script)，GPL-3.0
- 面板原项目 [mgrimace/rewards-dashboard](https://github.com/mgrimace/rewards-dashboard)，MIT

版权归各自原作者，遵循相同许可。面板单独的仓库在 [rewards-dashboard-zh-CN](https://github.com/QQBerBer/rewards-dashboard-zh-CN)。
