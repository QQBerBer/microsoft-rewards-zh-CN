# 微软奖励自动化套件

这个仓库把两个项目放在了一起，配好了一套说明和启动方式：

- **微软奖励脚本**：自动完成微软奖励的每日搜索、每日任务、打卡、阅读、签到等任务；
- **奖励控制面板**：在浏览器里查看账号积分、运行记录、每日明细，管理定时计划与配置，启停运行；界面和提示文字均为中文。

脚本这边另外加了「桌面版奖励应用每周专属任务」和更准确的每日搜索次数控制。

> 个人学习用途，请遵守微软服务条款，使用风险自负。

## 目录结构

| 路径 | 说明 |
| --- | --- |
| `docker-compose.yml` | 一条命令同时启动脚本（含控制接口）和奖励控制面板 |
| `.env.example` | 部署用的环境变量模板，复制为 `.env` 后填写 |
| `microsoft-rewards-script/` | 脚本源码（基于上游 4.3.2，含本仓库的定制改动） |
| `rewards-dashboard/` | 奖励控制面板（基于上游 2.4.1，界面文字为中文） |
| `config/`、`sessions/`、`data/` | 首次启动后自动生成，分别存放脚本配置、登录会话、面板数据库（已在忽略列表中，切勿上传） |

> 两个子目录内保留了上游原始文件（含各自的编排文件与说明文档）以便对照；部署时请以根目录的 `docker-compose.yml` 和本说明为准。

## 本仓库的改动

### 一、脚本侧

1. **每日搜索次数上限按 20 次计算**（上游为 100 次），并按账号等级自动确定每日目标搜索次数（5 次、10 次或 20 次），扣除已完成次数后只补差额，避免多搜。
2. **搜索积分读取失败不再中断会话**：单次读取异常时记录警告并继续，最多允许 3 次额外重试。
3. **新增「桌面版奖励应用每周专属任务」**：模拟桌面版奖励应用身份完成每周专属任务，对应配置项 `workers.doDesktopAppQuests`，默认开启。

### 二、面板侧

- 全部 8 个页签：总览、账号、日志、运行记录、定时计划、配置、诊断、连接；
- 页面框架：页头、页脚、控制条（开始运行、停止、重启、强制停止、关闭接口）、主题切换、两步验证码提示、确认弹窗；
- 配置页：全部分组、开关与字段的名称和说明、网页推送通知提示、积分目标提醒、版本兼容标记；
- 服务端：定时规则的中文描述（24 小时制）、定时任务日志与上次结果、接口报错提示；
- 其它：应用名称与描述、图表提示、日期时间格式（中文、24 小时制）、默认主题名。

> 更详细的改动清单和保留原文的内容，见 `rewards-dashboard/README.md` 顶部说明。

### 三、仓库层面的调整

- 根目录一条 `docker compose up -d --build` 同时构建并启动两个服务，网络自动互通；
- 统一根目录环境变量模板与中文说明文档；
- 移除了两个上游项目自带的自动化工作流（自动发布、依赖机器人等），避免在你的仓库里自动运行流水线；
- 在脚本的配置示例中补充了 `doDesktopAppQuests` 开关。

## 快速开始（推荐：Docker 一键部署）

前置条件：已安装 Docker 与 Docker Compose。

1. 复制环境变量模板并填写：

   ```bash
   cp .env.example .env
   ```

   - 至少填写一个账号的邮箱与密码（免密码账号可只填邮箱与两步验证密钥）；
   - 把 `API_TOKEN` 改成一串随机长字符（面板与脚本共用）。

2. 构建并启动：

   ```bash
   docker compose up -d --build
   ```

3. 打开浏览器访问：<http://127.0.0.1:8890>
4. 在面板「配置」页调整各项开关；在「定时计划」页设置每日自动运行时间。

停止服务：

```bash
docker compose down
```

## 不使用容器（本机直接运行）

前置条件：Node.js 24 及以上（面板需要内置数据库模块，需 Node.js 22.13 以上）。

**第一步：启动脚本的控制接口**

```bash
cd microsoft-rewards-script
npm ci
npm run build
# 复制 env.example 为 .env 并填写账号与 API_TOKEN，确认 API_MODE=true
npm run api
```

**第二步：启动控制面板**

```bash
cd ../rewards-dashboard/rewards-dashboard
cp env.example .env
# 在 .env 里填写 CONTROL_API_URL=http://127.0.0.1:3010
# 以及 CONTROL_API_TOKEN（与脚本的 API_TOKEN 相同）
npm start
```

然后浏览器打开 <http://127.0.0.1:8890>。

## 关键配置说明

### 环境变量（根目录 `.env`）

| 变量 | 说明 |
| --- | --- |
| `ACCOUNT_1_EMAIL`、`ACCOUNT_1_PASSWORD`、`ACCOUNT_1_TOTP_SECRET` | 第 1 个微软账号；多个账号复制为 `ACCOUNT_2_*`、`ACCOUNT_3_*`，序号可跳过 |
| `API_TOKEN` | 控制接口访问令牌，面板与脚本必须一致，请使用随机长字符串 |
| `TZ` | 时区，例如 `Asia/Shanghai`（影响每日积分结算与定时计划） |
| `CRON_SCHEDULE` | 脚本容器的定时表达式，例如 `0 9 * * *` 表示每天 9 点 |
| `RUN_ON_START` | 容器启动后是否立即运行一次，填 `false` 为否 |
| `API_ALLOW_CONFIG_WRITE` | 是否允许面板保存配置文件的修改 |
| `API_ALLOW_SCHEDULE_WRITE` | 是否允许面板修改定时计划 |
| `API_ALLOW_CONFIG_REVEAL` | 是否允许面板查看密钥明文 |
| `DASHBOARD_TITLE` | 面板页头标题（可选） |
| `DASHBOARD_USERNAME`、`DASHBOARD_PASSWORD` | 面板登录保护的账号与密码，两项都填才启用（可选） |

### 脚本配置项（可在面板「配置」页修改，或直接改配置文件）

- `workers.doDesktopAppQuests`：桌面版奖励应用每周专属任务，默认开启；
- `workers.doDailySet`、`workers.doMorePromotions`、`workers.doPunchCards`、`workers.doDesktopSearch`、`workers.doMobileSearch`、`workers.doDailyCheckIn`、`workers.doReadToEarn` 等：各类每日任务的开关；
- 完整配置项含义见 `microsoft-rewards-script/README.md` 与 `config.example.json`。

## 升级与回滚

- **同步上游更新**：本仓库是把两个项目合并后的快照，不保留上游提交历史。上游脚本更新较频繁，如需跟进，请把上游新版本代码覆盖到对应子目录，再对照本仓库提交记录重新应用改动。
- **面板单独仓库**：[rewards-dashboard-zh-CN](https://github.com/QQBerBer/rewards-dashboard-zh-CN)，含 `zh-cn-v2.4.1`、`zh-cn-v1.3.7`、`main` 三个分支，可直接对照差异。
- **回滚**：使用本仓库最初的提交即可；替换或删除 `.env`、`config`、`data`、`sessions` 前请先备份其中数据。

## 安全提醒

- 根目录 `.env`、`config/`、`data/`、`sessions/` 含账号邮箱、密码、令牌、登录状态与积分历史，**绝不**要提交到仓库或分享给他人；
- 面板数据库中的令牌未加密保存，请保管好数据目录与备份；
- 面板默认未启用登录保护；如需公网访问，请设置 `DASHBOARD_USERNAME` 与 `DASHBOARD_PASSWORD`，并通过反向代理增加加密访问；
- 控制接口端口 3010 在示例中仅绑定本机（`127.0.0.1`），请勿暴露到公网；若只在本机使用面板，可把三个「允许面板」开关改为 `false` 以缩小权限。

## 常见问题

**面板打不开，或提示无法连接控制接口**
确认脚本容器已正常运行且处于控制接口模式；面板的连接地址应为 `http://microsoft-rewards-script:3010`，令牌要与 `API_TOKEN` 一致。

**保存配置时提示被拒绝**
确认根目录 `.env` 中 `API_ALLOW_CONFIG_WRITE=true`，修改后执行 `docker compose up -d` 重新生效。

**修改了配置却没生效**
配置在下次运行时生效；可在面板控制条点「开始运行」立即触发。

**每日搜索次数不足**
确认运行的是本仓库的脚本源码（容器镜像为本地构建），日志页搜索 `Search plan` 可查看当日目标与已完成次数。

**每日积分统计在错误的时间换日**
在根目录 `.env` 设置 `TZ=Asia/Shanghai` 后重启服务。

## 致谢与许可

- 脚本原项目：[TheNetsky/Microsoft-Rewards-Script](https://github.com/TheNetsky/Microsoft-Rewards-Script)（GPL-3.0，见 `microsoft-rewards-script/LICENSE`）
- 面板原项目：[mgrimace/rewards-dashboard](https://github.com/mgrimace/rewards-dashboard)（MIT，见 `rewards-dashboard/LICENSE`）
- 本项目为个人学习用途，版权归各自原作者所有，遵循相同许可。