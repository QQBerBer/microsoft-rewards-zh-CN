# Microsoft Rewards 脚本 + 中文面板

把 [TheNetsky/Microsoft-Rewards-Script](https://github.com/TheNetsky/Microsoft-Rewards-Script) 和 [mgrimace/rewards-dashboard](https://github.com/mgrimace/rewards-dashboard) 放在一起，面板界面翻成了中文，Docker 一条命令一起跑起来。自己用着方便，顺手整理出来。

脚本负责每日搜索、每日任务、打卡这些；面板在浏览器里看积分和运行记录，启停、定时、改配置。脚本这边还加了桌面应用的每周任务（`workers.doDesktopAppQuests`，默认开），搜索次数按账号等级算，不多搜。

个人学习用，遵守微软服务条款，风险自负。

## 快速开始（小白照着做就行）

整个过程大概 10 分钟，不用懂代码。原理很简单：Docker 是一个能把程序打包好直接运行的工具，你装好它，再把这个仓库下载下来，填上自己的微软账号，一条命令就能跑起来，之后在浏览器里操作。

### 第 1 步：装 Docker

- Windows / Mac：去 [docker.com](https://www.docker.com/products/docker-desktop/) 下载 Docker Desktop，一路下一步装好，打开它，等左下角显示运行中（绿色）再继续。
- Linux 服务器：按 [官方文档](https://docs.docker.com/engine/install/) 装 Docker Engine，Compose 一般会一起装好。

装好后打开终端（Windows 用 PowerShell，Mac 用「终端」），输入 `docker --version`，能显示版本号就说明装好了。

### 第 2 步：下载这个仓库

点本页面右上角绿色的 **Code** 按钮 → **Download ZIP**，下载后解压到一个你找得到的文件夹，比如桌面。会用 git 的也可以 `git clone https://github.com/QQBerBer/microsoft-rewards-zh-CN.git`。

### 第 3 步：填账号

进解压出来的文件夹，找到 `.env.example` 文件，复制一份，把副本改名为 `.env`（注意前面有个点，没有后缀）。用记事本打开它，只改这几行：

```ini
ACCOUNT_1_EMAIL=你的微软账号邮箱
ACCOUNT_1_PASSWORD=你的密码
API_TOKEN=随便敲一串长一点的随机字符
```

注意：密码那行前面有个 `#` 号，要把 `#` 删掉才生效。账号开了两步验证的，再把 `ACCOUNT_1_TOTP_SECRET` 那行的 `#` 删掉，填上两步验证密钥；免密码登录的账号可以不填密码，只填邮箱和两步验证密钥。其他行不用动。

### 第 4 步：启动

在文件夹里打开终端：Windows 在文件夹空白处右键 →「在终端中打开」；Mac 右键文件夹 →「新建位于文件夹位置的终端窗口」。然后输入：

```bash
docker compose up -d --build
```

第一次运行要下载和构建，等几分钟，看到两个容器都启动（`Started`）就好了。以后再启动不用加 `--build`。

### 第 5 步：打开面板

浏览器打开 http://127.0.0.1:8890 ，能看到面板就说明成功了。先点控制条的「开始运行」手动跑一次，留意日志，需要手机确认登录时面板会提示。跑通之后到「定时计划」里设好每天自动运行的时间，之后就不用管了。

想停掉：在同一个文件夹的终端里输入 `docker compose down`。数据都存在文件夹里的 `config/`、`sessions/`、`data/`，停掉不会丢。

卡住了看下面「使用说明」最后的常见问题，或者把报错贴到 Issues 里问。

## 界面演示

| 桌面端 | 移动端 |
| --- | --- |
| ![桌面端](rewards-dashboard/docs/Screenshot-dash.png) | ![移动端](rewards-dashboard/docs/Screenshot-mobile.png) |

面板有总览、账号、日志、运行记录、定时计划、配置、诊断、连接几个页签：总览看积分和趋势，账号页看每个账号的状态，日志和运行记录查每次跑得怎么样，定时计划设每天几点自动跑，配置页改任务开关。

## 使用说明

1. 按上面快速开始启动后，打开面板，先到「连接」页确认脚本已连上（状态正常、能看到账号）。
2. 第一次运行点控制条的「开始运行」，留意日志：需要两步验证或免密登录码时，面板顶部会提示，按提示在手机上确认。
3. 跑完在「运行记录」里看这次得了多少分、哪些任务没完成；「日志」页可以搜关键词排查。
4. 在「定时计划」里设好每天自动运行的时间，之后就不用管了，偶尔看一眼积分涨没涨。
5. 想关掉某类任务（比如移动搜索），去「配置」页关对应开关，下次运行生效。
6. 更新代码后重新 `docker compose up -d --build` 即可，`config/`、`sessions/`、`data/` 里的数据不会丢，升级前备份一下更稳妥。

常见问题：面板打不开先看两个容器是不是都起来了（`docker compose ps`）；提示连不上控制接口，多半是 `API_TOKEN` 两边不一致；保存配置被拒绝，检查 `.env` 里 `API_ALLOW_CONFIG_WRITE=true`；积分换日时间不对，把 `TZ` 设成你所在时区后重启。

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
