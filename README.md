# LianLianBot

LianLianBot 是一套基于 `Koishi + NapCat + OneBot` 的 QQ Bot 工作区。它把 QQ 连接、AI 对话、Agent 工具、Dashboard 运维、Windows 本地部署器、Linux 服务器部署、群聊工具和插件化维护放在同一个仓库里。

本 README 是项目统一入口，按使用路径介绍模块、功能边界、部署、配置、常用命令和维护方式。Windows 部署器专项说明见 [local-deployer/README.md](local-deployer/README.md)，传统 Linux 手工步骤见 [部署教程.txt](部署教程.txt)。

[莲莲控制台 Android 客户端](android-client/README.md)支持扫码、粘贴和手动配对。已有 Dashboard 的用户可直接查看[无域名 HTTPS 部署、换证和恢复](android-client/deployment.md)。自行构建和派生发行请查看[发行复核清单](android-client/release.md)。

---

## 目录

- [项目定位](#项目定位)
- [最快选择路线](#最快选择路线)
- [界面截图](#界面截图)
- [整体架构](#整体架构)
- [模块与功能总表](#模块与功能总表)
- [核心功能详情](#核心功能详情)
- [部署前准备](#部署前准备)
- [部署方式一：Windows EXE 部署器](#部署方式一windows-exe-部署器)
- [部署方式二：本地 Dashboard 部署工具](#部署方式二本地-dashboard-部署工具)
- [部署方式三：Dashboard 远程 Linux 更新部署](#部署方式三dashboard-远程-linux-更新部署)
- [部署方式四：Linux setup.sh 一键部署](#部署方式四linux-setupsh-一键部署)
- [部署方式五：传统 Linux 手动部署](#部署方式五传统-linux-手动部署)
- [部署方式六：单插件脚本部署](#部署方式六单插件脚本部署)
- [部署方式七：开发者辅助脚本](#部署方式七开发者辅助脚本)
- [启动、重启与守护](#启动重启与守护)
- [配置文件与运行数据](#配置文件与运行数据)
- [常用指令速查](#常用指令速查)
- [本地开发与测试](#本地开发与测试)
- [Dashboard 接口调用清单](#dashboard-接口调用清单)
- [常见问题](#常见问题)
- [维护约定](#维护约定)
- [仓库入口索引](#仓库入口索引)

---

## 项目定位

LianLianBot 当前主要服务三类场景：

| 场景 | 推荐入口 | 说明 |
|---|---|---|
| Windows 新用户本机跑 Bot | `local-deployer/` 打包出来的部署器，或根目录 `启动本地部署器.bat` | 图形化完成 Node/npm、NapCat、Koishi 配置、扫码登录、健康检查 |
| 已有 Linux 服务器，想更新或维护 | Dashboard 的“部署”页 | 唯一远程生产更新入口；发布必须经过清单、预览、发布锁、基线复核和自动回滚 |
| 维护者/开发者本地准备与排错 | `setup.sh`、`scripts/*.sh`、`deploy.bat` | 只用于本地目录、初次准备或开发排错，不得用于绕过 Dashboard 更新远程生产环境 |

项目名对外统一称为 LianLianBot。历史包名里仍保留 `dongxuelian-*`，这是为了兼容 Koishi 插件名、数据文件和已有部署。

---

## 最快选择路线

如果你是普通 Windows 用户：

1. 解压 `LianLianBOT-Deployer-Portable-v版本号.zip`。
2. 运行 `莲莲Bot部署器.exe`。
3. 在部署页填机器人 QQ，点击一键部署。
4. 到等待扫码阶段，用机器人 QQ 扫 NapCat 登录码。
5. 打开 Dashboard 的「AI模型与API配置」，导入供应商 Key，再配置各项能力的模型优先级。

如果你在源码目录里调试 Windows 本地部署器：

```powershell
启动本地部署器.bat
```

或：

```powershell
cd local-deployer
npm install
npm run start
```

如果你已有一台 Linux 服务器，并且 Dashboard 已经能打开：

1. 打开 `http://服务器IP:5150/dashboard/`。
2. 进入“部署”页。
3. 填 `root@服务器IP` 和目标目录，默认 `<YOUR_APP_DIR>`。
4. 先生成部署预览，核对冻结发布物及目标基线，再确认执行；Dashboard 校验文件清单与内容哈希后激活发布，失败自动回滚。
5. 如果需要视频功能，在目标机 Dashboard 上传 B 站 `cookies.txt`，或由已授权运维人员将文件迁移到目标机标准路径并设置权限 `0600`。远程代码发布不会携带 Cookie。

如果你要从零部署 Linux：

```bash
QQ_NUMBER=机器人QQ ADMIN_QQ=管理员QQ bash setup.sh
```

如果你在本地测试目录或初次安装环境中准备单个插件（远程生产更新仍使用 Dashboard）：

```bash
KOISHI_APP_DIR=<YOUR_APP_DIR> sh scripts/ai.sh
KOISHI_APP_DIR=<YOUR_APP_DIR> sh scripts/name.sh
KOISHI_APP_DIR=<YOUR_APP_DIR> sh scripts/vedio.sh
```

---

## 界面截图

安全组端口配置：

![安全组端口配置示意图](./image/image3.png)

Dashboard 首页：

![Dashboard 页面示意图](./image/image.png)

QQ 管理与 NapCat 操作：

![QQ 管理示意图](image/QQ管理.png)

密码设置：

![密码配置示意图](image/密码.png)

模型配置：

![模型配置示意图](image/模型配置.png)

API Key 配置：

![API Key 配置示意图](image/API.png)

---

## 整体架构

```text
LianLianBot
├─ Koishi                         # Bot 运行框架
├─ NapCat + OneBot WS             # QQ 登录与消息连接
├─ packages/
│  ├─ koishi-plugin-dongxuelian-ai     # AI 主插件
│  ├─ koishi-plugin-dashboard          # Dashboard 后端与 Web 控制台
│  ├─ agent-console                    # React Agent Console
│  ├─ koishi-plugin-daily-report       # 群聊日报
│  ├─ koishi-plugin-group-name-at      # 昵称、集合、批量 at
│  ├─ koishi-plugin-local-video-sender # B 站视频解析发送
│  ├─ koishi-plugin-dongxuelian-help   # 帮助菜单
│  ├─ koishi-plugin-dongxuelian-poke   # 戳一戳响应
│  ├─ koishi-plugin-group-leave-notice # 退群提醒
│  ├─ koishi-plugin-defense            # 输入防护
│  └─ koishi-plugin-pet-bridge         # 桌宠 WebSocket 桥
├─ android-client/                # 莲莲控制台原生 Android 客户端
├─ local-deployer/                # Electron Windows 部署器
├─ scripts/                       # Linux/远程/单插件部署脚本
├─ setup.sh                       # Linux 一键部署脚本
├─ data/                          # 本地运行数据
└─ runtime/                       # Windows 本地运行环境、日志、下载缓存
```

运行链路：

```text
QQ 消息
  ↓
NapCat
  ↓ OneBot WebSocket ws://127.0.0.1:8080/onebot/v11/ws
Koishi
  ↓
本仓库 Koishi 插件
  ↓
AI API / Agent 工具 / 群工具 / Dashboard / 日报 / 视频 / 图集
```

核心端口：

| 端口 | 默认用途 | 说明 |
|---|---|---|
| `5150` | Dashboard 独立控制台 | 浏览器访问 `/dashboard/`，也是部署面板入口 |
| `5140` | Koishi server | Koishi 自身服务端口 |
| `8080` | NapCat OneBot WebSocket | Koishi 连接 NapCat 的核心通道 |
| `6099` | NapCat WebUI | QQ 登录、Token、NapCat 管理 |
| `9600` | pet-bridge WebSocket | 仅监听 `127.0.0.1`，给桌宠或本机客户端使用 |
| `22` | SSH | Dashboard 远程部署 Linux 时使用 |

---

## 模块与功能总表

| 模块 | 路径 | 当前作用 |
|---|---|---|
| Windows 部署器 | `local-deployer/` | Electron 外壳，启动 Dashboard 后端和 Web 前端，支持本机一键部署、便携 Node/npm、NapCat 安装、打包 release |
| Dashboard 后端 | `packages/koishi-plugin-dashboard/` | 独立 HTTP 服务，提供鉴权、配置、部署、Bot 控制、NapCat 代理、图集、Agent、日志和环境检查 API |
| Dashboard 前端 | `packages/koishi-plugin-dashboard/frontend/` | Vue 控制台，管理部署、QQ、模型、人格、图集和日志。侧栏的「Agent 控制台」打开独立工作台 |
| Android 客户端 | [android-client](android-client/README.md) | 设备配对、资源与用量、日志、控制操作和内置网页工具 |
| Agent Console | `packages/agent-console/` | React/Vite Agent 控制台，构建后通过 `/agent/` 访问 |
| AI 主插件 | `packages/koishi-plugin-dongxuelian-ai/` | AI 对话、模型供应商、人格、记忆、视觉、语音、搜索、Agent、敏感检测、白名单、黑名单、复读、反击等核心能力 |
| Agent 能力层 | `packages/koishi-plugin-dongxuelian-ai/src/agent/` | 多轮工具调用、会话、队列、统计、计划、定时任务、Skill 市场、工作区技能、记忆整理 |
| Agent 工具 | `packages/koishi-plugin-dongxuelian-ai/src/agent/tools/` | 时间、计算器、网页搜索、浏览器动作、读写文件、查找文件、grep、执行 JS、Shell、日志查询、图片分析、计划和记忆工具 |
| 帮助菜单 | `packages/koishi-plugin-dongxuelian-help/` | `help东雪莲`、`helpAI`、`help集合`、`指令速查` 等帮助入口 |
| 昵称与集合 | `packages/koishi-plugin-group-name-at/` | 昵称绑定、集合管理、集合运算、批量 at |
| B 站视频发送 | `packages/koishi-plugin-local-video-sender/` | 自动识别 B 站链接，或用 `bvidl` 下载并发送视频；输出文件名保留完整 BV 及大小写，收到的视频属性中已携带 BV 号时仅回复编号 |
| 群聊日报 | `packages/koishi-plugin-daily-report/` | 基础日报、详细日报、HTML 模板渲染、AI 分析 |
| GitHub 链接查询 | `packages/koishi-plugin-dongxuelian-ai/src/github-preview/` | Issue 正文卡片；PR 首图看板详情、后接原工业风正文长截图；仓库 / 用户官方信息卡片；独立群白名单默认关闭 |
| 退群提醒 | `packages/koishi-plugin-group-leave-notice/` | 监听成员退群事件并在群里提示 |
| 戳一戳响应 | `packages/koishi-plugin-dongxuelian-poke/` | 调用 NapCat OneBot 扩展接口回戳 |
| 对话防护 | `packages/koishi-plugin-defense/` | 拦截常见提示词套话、角色覆盖、格式控制类输入 |
| 桌宠桥接 | `packages/koishi-plugin-pet-bridge/` | 在本机 `127.0.0.1:9600` 开 WebSocket，给桌宠查询状态、切模型、切人格、聊天、发群消息 |
| 部署脚本 | `scripts/` | 单插件复制、语法检查、注册 `koishi.yml`、重启、守护、数据目录封口 |
| Linux 一键部署 | `setup.sh` | 安装系统依赖、Node.js、NapCat、Koishi、配置文件、数据目录并启动 |
| Windows 批处理 | `启动本地部署器.bat` 等 | 启动、构建、卸载本地部署器；保留传统本地部署入口 |

---

## 核心功能详情

### Dashboard 控制台

Dashboard 是当前项目的运维核心，默认地址：

```text
http://服务器IP:5150/dashboard/
```

主要能力：

- 访问密码和管理员密码都没有固定默认值。非本地模式首次启动时，未配置的密码会随机生成，明文只在启动日志中显示一次。敏感操作需要管理员复核。
- 本地 Electron 模式：由 Windows 部署器打开时自动绕过 Web 密码页，适合普通用户本地部署。
- Bot 控制：查看状态、启动/停止 Koishi、本地停止、维护模式、每群总开关、全局私聊开关、节流配置、日志配置。
- QQ 管理：展示 NapCat Token、代理 NapCat WebUI、查看或修改机器人 QQ 号、重启 NapCat。
- Linux 协议切换：QQ 协议菜单和启停入口仅在“终端控制”页顶部显示。菜单只切换 NapCat 或 SnowLuma (SL) 的查看面板，不启停服务；点击“启动 / 重启”后才完整停止当前协议并启动所查看协议，systemd 门禁同时阻止旧入口与开机自启产生双登录。SL 使用 v2.4.2 独立运行时与 QQ 数据目录，控制台内完成协议确认、远程桌面扫码、账号核对、OneBot 配置和机器人重连。安装脚本为 `scripts/install-snowluma-service.sh`；运行时和 noVNC 静态文件需先准备在 `/root/SnowLuma/`，不覆盖现有 NapCat 安装与登录数据。
- Linux 缓存维护：发布时安装每日 04:00（随机延后 0～10 分钟）的 QQ 缓存清理任务，同时扫描 `/root/.config/QQ` 与 `/root/SnowLuma/home/.config/QQ`。只清账号目录内 `nt_data/{Pic,Emoji,Video,log}` 的超期文件，保留数据库和 Bot 数据；手动运行 `sh scripts/qq-cache-cleaner.sh` 默认仅统计。日志轮转同时覆盖 Koishi、NapCat 与 `snowluma.log`，每份超过 50 MB 时轮转，保留 14 份。
- Linux 发布包回收：发布成功并通过稳定性检查后，只保留当前版本和上一份有成功回执、清单校验通过的版本；清理其他旧发布目录，以及早于本次成功发布且已搁置一小时的上传残留。回收使用同一把发布锁，失败只记录维护错误。手动预览使用 `node scripts/cleanup-dashboard-releases.js /root/koishi-app`，增加 `--apply` 才实际删除。
- 现有 Linux 发布入口可运行 `KOISHI_APP_DIR=/root/koishi-app sh scripts/install-release-retention.sh` 安装成功回收钩子；`lian-release-*.service` 成功结束后触发独立的 `lian-package-retention.service`，无需重启现有应用。正常版本更新也会同步该钩子；回收服务使用不同名称前缀，避免循环触发。
- 在「AI模型与API配置」的「模型优先级调整」中，选择能力，将目标模型移到第 1 项并保存。支持内置和自定义供应商。
- 在同一页面管理 OpenAI、OpenCode、DeepSeek、DashScope、GLM、小米 MiMo 等供应商的 Key。
- 模型用量：按文字、识图、语音识别、语音合成分别查询，支持当天、昨天、近 7/14/30 天、全部记录和自定义日期区间；汇总、趋势、供应商/模型分布及每日明细共用同一区间。起止日期按北京时间整天统计，包含起止当天；历史记录仅有每日汇总，不提供小时或分钟筛选。
- 在「人格实验室」编辑人格、世界观和语音，预览或管理克隆声音。
- 白名单和黑名单：群聊主动回复、静默白名单、高级功能白名单、用户黑名单、视频黑名单。
- 图集：上传图片，按 16:9 / 4:3 / 9:16 展示，支持 A-G 闪卡样式并按图片持久化。
- 从侧栏进入独立的 [Agent Console](packages/agent-console/src/main.tsx)，在 `/agent/` 管理聊天、工具审批、队列、文件和计划。
- 部署面板：环境检测、Windows 本地部署、NapCat 下载、便携 Node/npm、npm install、远程 Linux 更新部署、前端重建、卸载预览。

### AI 主插件

“终端控制”底部提供全局私聊开关和每群总开关，每群总开关卡片位于页面最下方，均需管理员验证。输入群号后点击“添加”加入管理列表，新群总开关默认关闭；列表中的“编辑”按钮打开群详情，可修改群备注、总开关、嘴臭、主动回复、复读、视频搬运、昵称集合、敏感内容检测、解除上限白名单、群人格和回复/语音概率，详情设置一次保存并在失败时整体回滚。开关通过 UI 表示状态，不再显示“已开启/已关闭”文字。详情底部的“删除群”须二次确认，删除后从列表移除并停止该群参与，保留原有功能配置供重新添加使用。群和私聊总开关持久保存在共享 `data/bot-participation.json`，保存后立即生效、重启保留。

首次开启某群时，保留已有的主动回复、复读、视频搬运和集合设置，包括使用 NapCat 时保存的配置；仅在该群没有复读配置时补齐开启默认值，不修改主动回复白名单、视频黑名单或集合禁用名单。没有旧配置的新群默认不主动回复，开启复读并允许视频搬运、被动回复和集合；主动回复继续由原有 AI 群白名单独立控制。关闭群后不处理该群消息、戳一戳或退群通知，也不向该群发送排队任务后续结果；重新开启保留已经调整的功能配置。全局私聊关闭时不处理私聊，也不向私聊发送结果或通知。已有用户黑名单和其他权限限制仍生效。

AI 主插件负责 QQ 群聊和私聊里的智能行为：

- @ 机器人触发对话。
- 私聊触发对话。
- 群聊白名单内按概率主动插话。
- 上下文记忆、会话摘要、用户画像。
- 用户级人格、群级人格、世界观 lore、系统模式 modes。
- 支持联网搜索和思考模式开关。
- 支持 fallback 模型链和自定义 provider。
- 支持视觉模型、图片分析、贴纸素材、表情渲染。
- 支持 ASR/TTS、声音配置、TTS 预览和克隆管理入口。
- 支持敏感话题检测、处理者通知、事件抓取、消息定位。
- 支持复读、反击、输出泄漏防护、越狱输入/输出防护。
- 支持 AI 工具模式，让 Agent 在可控范围内调用工具。

内置供应商来自 AI 插件的 `src/core/constants.ts`（构建后为 `lib/core/constants.js`）：

| Provider | 默认 Base URL | 说明 |
|---|---|---|
| `opencode` | `https://opencode.ai/zen/go/v1` | OpenCode Go，内置多模型列表 |
| `dashscope` | `https://dashscope.aliyuncs.com/compatible-mode/v1` | 阿里云 DashScope 兼容模式 |
| `deepseek` | `https://api.deepseek.com` | DeepSeek 官方 |
| `glm` | `https://open.bigmodel.cn/api/paas/v4` | 智谱 GLM |
| `mimorium` | `https://token-plan-cn.xiaomimimo.com/v1` | 小米 MiMo |
| 自定义 | 写入 `ai-providers-custom.json` | 由 Dashboard 自定义供应商页管理 |

### Agent 能力

Agent 能力在 QQ 和 Dashboard 两个渠道中可独立配置工具开关。工具注册器会按渠道过滤工具，危险工具默认需要谨慎开启。

工具大类：

- 信息工具：`get_current_time`、`calculate`、`web_search`、`query_logs`、`get_token_usage`。
- 文件工具：读文件、列文件、找文件、grep、写文件、追加文件、编辑文件、发送文件给用户。
- 执行工具：Shell、执行 JavaScript、浏览器动作。
- 图片工具：读取图片 URL、分析图片。
- Skill 工具：读取 Agent Skill、扫描工作区技能、Skill 市场和 GitHub Hub。
- 计划工具：创建计划、更新任务状态、完成/放弃计划。
- 记忆工具：记住、遗忘、读取记忆等。

Agent Console 提供以下操作。

- 会话列表和队列状态。
- 工具总览和渠道开关。
- 工作区文件浏览、预览、下载和上传。
- 计划管理与定时任务。
- 推送日志、运行统计和 Shell guard 状态。
- 在长聊天中向上滚动，距离底部超过 200 像素时，点击「↓ 底部」返回最新消息。

**一次性文字提醒默认关闭。** 关闭时，`create_reminder`、`list_reminders` 和 `cancel_reminder` 不出现在工具列表中。聊天回退和通用定时任务入口也不能新建一次性文字提醒。已有任务和周期调度仍保留。需要启用时，在 Koishi、Dashboard 和 Agent 工作进程的启动环境中设置 `DONGXUELIAN_REMINDER_API_ENABLED=1`，重启相关进程。QQ 和 Dashboard 仍分别遵守各自的工具权限。

### 群工具

| 功能 | 说明 |
|---|---|
| 帮助菜单 | 帮助用户查看 AI、集合、速查等指令 |
| 昵称绑定 | 给群成员绑定昵称，用昵称查人或 at |
| 集合管理 | 创建集合、增删成员、清空/删除二次确认、重命名、复制、合并 |
| 集合运算 | 交集、并集、差集 |
| 批量 at | `at昵称`、`at集合名` |
| 日报 | 基础群聊日报和 AI 详细日报 |
| 谁艾特我 | 查看近 5 天群里 @ 你的消息，最多显示最近 30 条图文，可按编号定位原消息 |
| B 站视频 | 自动解析 B 站链接或手动 `bvidl` 下载发送 |
| 戳一戳 | 收到戳一戳后通过 NapCat 回戳 |
| 退群提醒 | 成员退群后群内提醒 |
| 对话防护 | 拦截提示词注入、角色覆盖和格式操控 |

### 杂项菜单：GitHub 链接查询

发送“杂项功能”可查看入口。机器人指定管理员使用 `GitHub查询群添加 <群号>` 开启、`GitHub查询群删除 <群号>` 关闭，使用 `GitHub查询群查看` 查看配置；普通成员可用 `GitHub查询状态` 查看当前群。首次所有群关闭，配置独立保存在运行数据目录的 `github-preview-groups.json`，重启保留。

开启群直接发送公开的 GitHub Issue、PR、仓库或用户根链接即可，无需艾特。Issue 按官方正文生成工业风卡片。PR 同一条消息先发一张看板详情卡片，展示状态、作者、标签、统计、评审、CI 与正文摘要，再发送现有 bot 生成的黄色工业风 PR 正文长截图，最后附原文链接。正文保留原有文字、表格、代码及内嵌图片，沿用原来的连续切片，最多 3 张正文图；加上看板最多 4 张。单个目标最多处理 30 秒，附件下载共用 10 秒预算；图片未载入会明确提示并在后续查询重试，图片生成失败或资源不足时返回文字和原链接。

PR 看板默认暗色，指定管理员可在群内使用 `GitHub群主题 明亮|暗色` 切换，使用 `GitHub群主题查看` 查看；主题保存在 `github-preview-themes.json`，重启保留。正文内嵌图片支持 GitHub 上传附件及 `raw.githubusercontent.com`，保持原位置和比例；最多下载 8 个不同图片 URL，单张下载上限 2 MiB、附件下载合计上限 8 MiB、整条图片输出上限 10 MiB。重复 URL 只下载一次，正文中的重复图片位置保留。动画展示首帧，截图生成失败时通过文字与原文链接降级。

发送前按本次请求实际生成的图片合计数选择形式：1～3 张直接发送，4 张及以上放进一条消息记录（合并转发）。同一条消息中的多个 GitHub 链接及缓存图片一起计数；记录内部每个链接各占一条消息，将该链接的提示、看板、全部正文切片和原文链接放在一起。两条链接各 2 张图片时，外层是一条消息记录，内部是两条消息。整条任务仍最多 45 秒，最后 5 秒预留给发送；发送结果未知或失败时不自动重发图片。

指定管理员在群内发送 `GitHub群项目导入 <公开仓库链接>` 可绑定该群的项目，每群最多一个；再次导入会替换并显示原、新项目。`GitHub群项目查看` 查看本群绑定，`GitHub群项目删除` 删除本群绑定。绑定独立保存在 `github-preview-repositories.json`，重启保留，不会自动开启查询白名单。在已开启且已绑定的群中，整条消息为 `#123` 时查询该仓库的编号，官方接口识别到 PR 则自动输出 PR 图；带其他文字、提及、图片或多个编号的消息不触发。更换、删除绑定会取消该群尚未发送的查询。

仓库 / 用户按官方描述与公开字段生成固定卡片，全流程不调用文字或绘图模型。每条消息最多 3 个链接，同群同目标冷却 120 秒；浏览器串行运行并与日报共用资源门控。可选环境变量 `GITHUB_PREVIEW_TOKEN` 仅用于官方接口额度，浏览器使用匿名页面，不向群输出私有仓库信息。

### pet-bridge 桌宠桥

`koishi-plugin-pet-bridge` 默认监听：

```text
ws://127.0.0.1:9600
```

它是可选模块。当前 `koishi.example.yml` 和 Dashboard 本地生成配置默认不会启用 `pet-bridge`；需要桌宠桥接时，在 `koishi.yml` 里手动增加：

```yaml
pet-bridge: {}
```

如果要改端口，可按 Koishi 插件配置传入 `port`。

它不改 Koishi 消息中间件，只提供本机 WebSocket 协议给桌宠或桌面客户端：

- 查询 AI provider、model、base URL、联网、思考状态。
- 查询人格列表、当前人格、用户记忆摘要。
- 切换模型、联网、思考、维护模式。
- 管理主动回复白名单。
- 切换桌面用户人格。
- 向群发送文本消息。
- 直接发起桌宠聊天请求。

---

## 部署前准备

### 通用材料

- 一个机器人 QQ 号，建议不要使用主号。
- 可选：Linux 服务器，推荐 Ubuntu 22.04，2 核 2G 起步。
- 可选：AI 供应商 API Key。
- 可选：B 站 `cookies.txt`，用于更稳定的视频下载。

### Windows 本地要求

- 推荐 Windows 10/11。
- Node.js 18+ 或由部署器安装便携 Node/npm。
- 端口 `5140`、`5150`、`8080`、`6099` 未被占用。
- NapCat 首次启动需要扫码登录。

### Linux 服务器要求

- 能通过 SSH 登录，例如 `ssh root@服务器IP`。
- Node.js 18+。
- `git`、`curl`、`wget`、`unzip`、`screen`、`xvfb`、`ffmpeg` 等基础工具。
- NapCat / LinuxQQ 可运行。
- 云安全组至少放行 `22` 和 `5150`。排错阶段可临时放行 `6099`、`8080`、`5140`，稳定后按实际需要收紧。

### 安全组建议

| 端口 | 是否建议公网开放 | 原因 |
|---|---|---|
| `22` | 必须能从你的电脑访问 | SSH 部署和维护 |
| `5150` | 需要浏览器访问时开放 | Dashboard |
| `6099` | 可选 | NapCat WebUI，可用 SSH 隧道替代 |
| `8080` | 一般不建议公网开放 | OneBot WS 通常只需本机访问 |
| `5140` | 一般不建议公网开放 | Koishi 自身服务 |

---

## 部署方式一：Windows EXE 部署器

适合普通 Windows 用户，也是项目当前最友好的安装路线。

### 发行包使用

1. 下载 release 里的便携版 `LianLianBOT-Deployer-Portable-v版本号.zip`。
2. 完整解压，不要在压缩包预览窗口里直接双击。
3. 运行 `莲莲Bot部署器.exe`。
4. 在部署页填机器人 QQ。
5. 点击一键部署，部署器会按流程完成：

```text
环境检测
→ 安装便携 Node/npm
→ 安装 NapCat
→ 生成 Koishi 配置
→ npm install
→ 启动 NapCat
→ 等待扫码
→ 启动 Koishi
→ 健康检查
```

便携版首次发生写入动作时，会在 EXE 同级创建：

```text
LianLianBOT/
├─ data/
├─ runtime/
│  ├─ node/
│  ├─ napcat/
│  ├─ downloads/
│  └─ logs/
├─ packages/
├─ scripts/
├─ koishi.yml
└─ start-local.bat
```

如果你需要开始菜单或桌面快捷方式，下载并运行安装版 `LianLianBOT-Deployer-Setup-v版本号.exe`。安装版只把应用本体放在安装目录，运行数据默认写入：

```text
%USERPROFILE%\Documents\LianLianBOT\
```

如果文档目录不可写，会回退到 Electron 用户数据目录。

### 源码运行部署器

```powershell
cd local-deployer
npm install
npm run start
```

也可以在仓库根目录双击：

```text
启动本地部署器.bat
```

源码模式会打开 Dashboard，本地地址通常是：

```text
http://127.0.0.1:5150/dashboard/
```

### 构建 Windows 部署器

```powershell
cd local-deployer
npm install
npm run build:win
```

或在根目录双击：

```text
构建Windows部署器.bat
```

根目录构建脚本会先构建 Dashboard 前端，再执行部署器 release 打包。发布产物统一整理到：

```text
local-deployer/release/
├─ LianLianBOT-Deployer-Portable-v版本号.zip
├─ LianLianBOT-Deployer-Setup-v版本号.exe
├─ README.txt
└─ README-安装版.txt
```

Release 建议同时上传便携版 zip 和安装版 setup exe。普通用户优先下载便携版 zip；需要系统安装和快捷方式时再下载安装版 setup exe。不要把 setup exe 重命名成普通运行 exe，也不要在压缩包预览窗口里直接运行便携版。

### 卸载与清理

根目录：

```text
卸载本地部署器.bat
```

默认保留 `data/` 和 `runtime/`，避免误删 API Key、记忆、日志、NapCat 和 cookies。用户明确确认后才会彻底清理。

---

## 部署方式二：本地 Dashboard 部署工具

适合你在源码目录里打开 Dashboard，再用 Web 页面完成 Windows 本地部署或远程 Linux 更新。

安装依赖：

```bash
npm install
```

启动 Dashboard：

```bash
cd packages/koishi-plugin-dashboard
node standalone.js
```

访问：

```text
http://localhost:5150/dashboard/
```

如果修改过 Dashboard 前端：

```bash
cd packages/koishi-plugin-dashboard/frontend
npm install
npm run build
```

本地部署页可以做：

- 检测 Node.js、npm、项目依赖、中文路径写入和端口占用。
- 安装便携 Node/npm 到 `runtime/node/`。
- 下载并安装 NapCat Windows 包到 `runtime/napcat/`。
- 生成 `koishi.yml`、`start-local.bat` 和本地部署清单。
- 写入 provider、model、base URL、API Key、管理员 QQ。
- 执行或引导执行 `npm install`。
- 启动 NapCat、启动 Koishi、停止本地 Bot。
- 预览和删除部署器生成的 Koishi 配置。
- 预览和执行本地卸载。

---

### 从自己的 Windows 电脑免密打开控制台

如果这台电脑已能通过密钥 SSH 登录 Linux 服务器，可以给它开一个只监听本机的浏览器入口。Dashboard 会逐请求核验 SSH 私有套接字，授权主控制台和 Agent 工作台。部署预览、发布确认和 Agent 操作审批继续生效。

1. 在服务器的应用数据目录创建 `dashboard-trusted-access.json`，用服务用户或 root 持有文件，权限设为 `0600`。首次启用 SSH 模式后重启 Dashboard，使它创建私有目录 `dashboard-tunnel/` 和 `console.sock`。
2. 在 Windows 仓库根目录运行 `.\scripts\open-dashboard-tunnel.ps1`。默认读取本地部署配置的服务器和应用目录，打开 `http://127.0.0.1:15150/dashboard/`。重复运行会复用同一隧道。也可用 `-Server user@host -AppDir /opt/koishi-app` 显式指定目标。SSH 服务须允许 Unix 套接字转发。
3. 「退出登录」在该标签页暂停来源授权。登录页的重新验证按钮可恢复。服务器将配置改为 `{"version":1,"enabled":false}` 或移除文件后，下一次请求即恢复口令门禁。

SSH 模式配置示例

```json
{"version":1,"enabled":true,"mode":"ssh","address":"127.0.0.1","origin":"http://127.0.0.1:15150"}
```

已有加密入口的部署也支持 `direct` 与 `proxy`。前者要求实际 TLS 对端等于 `address`，后者额外要求 `proxy` 是能独占后端连接的唯一可信反代地址。两者的 `origin` 都填浏览器实际使用的完整 HTTPS 来源，`address` 填已核实的设备独享地址。反代覆盖 Host、X-Real-IP 和 X-Forwarded-Proto，移除 Forwarded 与 X-Forwarded-For。保持默认关闭即可沿用密码登录。凭据变更、第三方管理入口和桌面启动票据使用各自的身份校验。

## 部署方式三：Dashboard 远程 Linux 更新部署

这个方式适合已有服务器，也是唯一远程生产更新入口。它使用“当前 Dashboard 后端所在机器”的代码构建冻结发布物，不从 GitHub 拉取代码；浏览器所在电脑不是发布源。

先生成预览并核对目标基线，再确认发布。预览显示实际的压缩包大小。远程更新默认只上传新增或内容变化的文件和新版本清单。服务器在独立目录中从当前版本复制未变文件，已删除的文件随版本切换下线。完整清单校验通过后获取发布锁、复核基线并切换版本，健康检查失败时自动回滚。发布源和目标机均使用系统 `tar`。

入口：

```text
Dashboard → 部署 → 远程 Linux 部署
```

默认目标目录：

```text
<YOUR_APP_DIR>
```

部署前确认：

- 本机能直接 SSH 到服务器。
- 远端已有基本 Koishi/NapCat 环境，或至少已有可识别的 Koishi 安装。
- 远端安全组放行 `5150`。
- 机器人 QQ 已能在 NapCat 登录。
- 如果要用 B 站视频，请在目标机 Dashboard 上传 `bilibili-cookies.txt`，或由已授权运维人员迁移到目标机标准路径并设置权限 `0600`。

远程更新会同步：

- AI、帮助、昵称集合、防护、视频、退群、戳一戳、桌宠桥接、日报等插件的 `lib/` 和 `package.json`。
- Dashboard 后端 `standalone.js`。
- Dashboard 前端源码、public、构建后的 `dist/`。
- 发布激活、清单校验、重启、守护、数据目录封口和服务安装脚本。
- 远端激活冻结发布物后重启服务，并做健康检查。

远程代码发布明确排除 B 站 Cookie、API Key、`deploy-config.json` 和其他运行数据，继续使用目标服务器已有的共享 `data/`（包括 `ai-skills/`）。目标服务器的标准 Cookie 路径是 `/root/koishi-app/data/bilibili-cookies.txt`。

注意：

- 发布物包含 `pet-bridge` 代码；它仍是可选模块，启用时需要在 `koishi.yml` 注册。
- “重建前端”只在当前 Dashboard 后端所在机器构建本地 `dist/`。
- 要把新页面同步到服务器，需要构建成功后再执行远程部署。
- Dashboard 会记录发布 ID、清单哈希和目标基线，供预览复核和发布结果追踪。

---

## 部署方式四：Linux setup.sh 一键部署

适合从零部署 Linux 服务器，或重建一台干净服务器。

当前脚本读取环境变量：

```bash
QQ_NUMBER=机器人QQ ADMIN_QQ=管理员QQ bash setup.sh
```

可覆盖路径：

```bash
QQ_NUMBER=机器人QQ \
ADMIN_QQ=管理员QQ \
KOISHI_DIR=<YOUR_APP_DIR> \
DATA_DIR=<YOUR_DATA_DIR> \
NAPCAT_DIR=/root/Napcat \
bash setup.sh
```

脚本会做：

- 安装 Node.js 18。
- 安装系统依赖。
- 下载并运行 NapCat 官方安装器。
- 写入 NapCat WebUI 配置，默认端口 `6099`，默认 token `123`。
- 写入 OneBot WebSocket，默认 `127.0.0.1:8080`。
- 准备 `<YOUR_APP_DIR>`。
- 安装 npm 依赖。
- 创建 `data/`、`ai-skills/`、会话、用户画像等目录。
- 复制随包 AI Skills 种子。
- 写入 `koishi.yml`。
- 启动 NapCat，等待扫码。
- 启动 Koishi。

成功后看日志：

```bash
tail -f <YOUR_APP_DIR>/koishi.log
```

---

## 部署方式五：传统 Linux 手动部署

适合需要一步步排错的服务器。

### 1. 安装基础依赖

```bash
curl -fsSL https://deb.nodesource.com/setup_18.x | bash -
apt-get install -y nodejs
apt-get update
apt-get install -y curl wget git unzip jq xvfb screen procps \
  tesseract-ocr tesseract-ocr-chi-sim ffmpeg python3 python3-pip
pip3 install yt-dlp
```

### 2. 克隆仓库并安装 npm 依赖

```bash
git clone https://github.com/qiongtu2077/dongxuelian-qqbot.git <YOUR_APP_DIR>
cd <YOUR_APP_DIR>
npm install
```

### 3. 安装 NapCat

```bash
curl -k -L -# -o napcat.sh "https://nclatest.znin.net/NapNeko/NapCat-Installer/raw/main/install.sh"
bash napcat.sh --docker n --cli y --proxy 0 --force
```

### 4. 写入 Koishi 配置

示例：

```yaml
plugins:
  server:emicam:
    port: 5140
    selfUrl: http://localhost:5140
  adapter-onebot:xtqqgv:
    protocol: ws
    selfId: '机器人QQ'
    endpoint: ws://127.0.0.1:8080/onebot/v11/ws
  group-name-at:nyxxfd: {}
  dongxuelian-help:rlmpxx: {}
  dongxuelian-ai:hdi04m: {}
  dongxuelian-poke:nxf8l0: {}
  koishi-plugin-defense:xlyp9f: {}
  local-video-sender:k2w0u7: {}
  group-leave-notice:h6lfrz: {}
  daily-report: {}
```

项目根目录里也有 `koishi.example.yml` 可参考。

### 5. 准备数据目录

```bash
cd <YOUR_APP_DIR>
mkdir -p data/ai-skills/core data/ai-skills/personas data/ai-skills/modes data/ai-skills/lore
mkdir -p data/user-profiles data/conversations data/ai-event-dumps data/political-handlers
cp -rn packages/koishi-plugin-dongxuelian-ai/data/ai-skills/. data/ai-skills/
```

写入基础 AI 配置：

```bash
echo "opencode" > data/ai-provider.txt
echo "deepseek-v4-flash" > data/ai-model.txt
echo "https://opencode.ai/zen/go/v1" > data/ai-base-url.txt
echo "[]" > data/ai-random-whitelist.json
echo "[]" > data/ai-user-blacklist.json
echo "{}" > data/ai-repeat-enabled.json
echo "off" > data/ai-enable-search.txt
echo "off" > data/ai-enable-thinking.txt
```

### 6. 启动 NapCat 并扫码

```bash
screen -dmS napcat bash -c \
  "xvfb-run -a /root/Napcat/opt/QQ/qq --no-sandbox -q 机器人QQ"
screen -r napcat
```

看到二维码后扫码，按 `Ctrl+A` 再按 `D` 退出 screen 附着。

### 7. 启动 Koishi

```bash
cd <YOUR_APP_DIR>
KOISHI_DIR=<YOUR_APP_DIR> DONGXUELIAN_AI_DATA_DIR=<YOUR_DATA_DIR> \
nohup node node_modules/koishi/bin.js start >> koishi.log 2>&1 &
```

---

## 部署方式六：单插件脚本部署

`scripts/deploy-package.sh` 是本地目录、初次安装和开发排错使用的共享部署工具。各插件脚本会调用它，把代码复制到目标 Koishi 的 `node_modules`，执行 `node -c` 语法检查，并在 `koishi.yml` 中注册插件。远程生产更新使用 Dashboard 的部署预览与不可变发布流程。

默认目标目录：

```text
<YOUR_APP_DIR>
```

可覆盖：

```bash
KOISHI_APP_DIR=/你的/koishi目录 sh scripts/ai.sh
```

脚本表：

| 脚本 | 部署内容 | Koishi key |
|---|---|---|
| `scripts/ai.sh` | AI 主插件和 AI Skills | `dongxuelian-ai` |
| `scripts/help.sh` | 帮助菜单 | `dongxuelian-help` |
| `scripts/name.sh` | 昵称和集合 | `group-name-at` |
| `scripts/vedio.sh` | B 站视频发送 | `local-video-sender` |
| `scripts/defense.sh` | 对话防护 | `koishi-plugin-defense` |
| `scripts/poke.sh` | 戳一戳 | `dongxuelian-poke` |
| `scripts/leave.sh` | 退群提醒 | `group-leave-notice` |
| `scripts/message-reader.sh` | AI 插件内消息读取能力 | 实际转调 `ai.sh` |
| `scripts/restart-bot.sh` | 服务器重启脚本 | 通常部署为 `<YOUR_APP_DIR>/restart.sh` |
| `scripts/watchdog.sh` | Dashboard 守护 | 监听 `5150`，崩溃后拉起 |
| `scripts/seal-data-dir.sh` | 数据目录封口 | 合并包内 data 并软链到根 `data` |

示例：

```bash
cd <YOUR_APP_DIR>
KOISHI_APP_DIR=<YOUR_APP_DIR> sh scripts/ai.sh
bash <YOUR_APP_DIR>/restart.sh
```

---

## 部署方式七：开发者辅助脚本

### `deploy.bat`

传统 Windows 本地部署脚本，会把 `packages/koishi-plugin-*` 复制到目标目录的 `node_modules`，创建 `koishi.yml`、`data/` 和 `start-local.bat`。

```powershell
deploy.bat
deploy.bat D:\Some\KoishiApp
```

它是保留的 Windows 本地目录部署方案，不用于远程生产发布。远程生产更新只能使用 Dashboard 的“部署”页。

### `setup.bat`

准备 Windows 本地源码目录：

- 检查 Node.js/npm。
- 创建 `runtime/downloads`、`runtime/logs`、`runtime/napcat`、`data`。
- 提示使用 Dashboard 生成 `koishi.yml`。

### 已停用的旧远程直传脚本

`scripts/deploy-frontend.bat` 与 `scripts/deploy-and-restart.bat` 已停用并固定返回失败。它们曾经直接上传前端或日报文件后重启，会绕过发布清单、预览、发布锁、远端基线复核和自动回滚。

Dashboard 的“部署”页是唯一远程生产更新入口；完整不可变发布物已经同时包含 Dashboard 前端与日报插件，不再支持单文件直传更新。

---

## 启动、重启与守护

### 服务器重启 Bot

```bash
bash <YOUR_APP_DIR>/restart.sh
```

`restart.sh` / `scripts/restart-bot.sh` 会：

1. 执行 `seal-data-dir.sh`，确保运行数据统一在根 `data/`。
2. 杀掉旧 Koishi worker。
3. 检查 `5140` 是否释放。
4. 确保 Dashboard `5150` 正在运行。
5. 启动 Koishi。
6. 轮询日志，等待 `adapter connect to server`。

### Dashboard 守护

```bash
nohup bash <YOUR_APP_DIR>/scripts/watchdog.sh \
  > <YOUR_APP_DIR>/packages/koishi-plugin-dashboard/watchdog.log 2>&1 &
```

它每 10 秒检查 Dashboard 端口，发现 `5150` 没有监听时自动拉起 `standalone.js`。

### 查看日志

```bash
tail -f <YOUR_APP_DIR>/koishi.log
```

常见成功信号：

```text
LianBoard running on http://localhost:5150/dashboard/
adapter connect to server
dongxuelian-ai 1.1.6 loaded
```

---

## 配置文件与运行数据

运行数据由 `DONGXUELIAN_AI_DATA_DIR` 控制。默认规则：

| 环境 | 默认数据目录 |
|---|---|
| 服务器部署 | `<YOUR_DATA_DIR>` |
| 源码本地运行 | `<项目根目录>/data` |
| Windows 便携版部署器 | EXE 同级 `LianLianBOT/data` |
| Windows 安装版部署器 | `%USERPROFILE%\Documents\LianLianBOT\data`，不可写时回退到 Electron 用户数据目录 |

`scripts/seal-data-dir.sh` 会把以下包内 data 目录封成软链：

```text
packages/koishi-plugin-dongxuelian-ai/data
packages/koishi-plugin-group-name-at/data
packages/koishi-plugin-local-video-sender/data
```

这样 AI、Dashboard、昵称集合、视频插件都写同一个根 `data/`，避免数据分裂。包内 `ai-skills/` 仅作为随包技能种子，不作为独立运行数据目录。

如果部署后包内目录形态异常，执行：

```bash
cd <YOUR_APP_DIR>
KOISHI_DIR=<YOUR_APP_DIR> DONGXUELIAN_AI_DATA_DIR=<YOUR_DATA_DIR> sh scripts/seal-data-dir.sh
```

该脚本会非覆盖合并旧数据，将原目录备份到 `deploy-backups/`，再恢复软链接。重启、守护和初始化脚本也会调用它。

### 常用数据文件

| 文件或目录 | 作用 |
|---|---|
| `ai-provider.txt` | 当前 AI 供应商 |
| `ai-model.txt` | 当前模型 |
| `ai-base-url.txt` | OpenAI 兼容 API 地址 |
| `ai-openai-key.txt` | OpenAI/OpenCode 兼容 Key |
| `ai-deepseek-key.txt` | DeepSeek Key |
| `ai-dashscope-key.txt` | DashScope Key |
| `ai-glm-key.txt` | GLM Key |
| `ai-mimorium-key.txt` | 小米 MiMo Key |
| `ai-providers-custom.json` | 自定义供应商 |
| `ai-fallback-chains.json` | fallback 模型链 |
| `ai-skills/` | core、personas、modes、lore、docs 等 Skill |
| `ai-persona-users.json` | 用户级人格绑定 |
| `ai-persona-groups.json` | 群级人格绑定 |
| `ai-random-whitelist.json` | 群聊主动回复白名单 |
| `ai-silence-whitelist.json` | 群聊 AI 静默白名单 |
| `ai-random-rate.json` | 主动回复概率配置 |
| `ai-user-blacklist.json` | 用户黑名单 |
| `video-blacklist.json` | 视频解析黑名单 |
| `group-name-at-disabled-groups.json` | 群聊昵称黑名单 |
| `summary-whitelist.json` | 日报、谁艾特我、缓存等高级功能白名单 |
| `dashboard-access-pwd.txt` | Dashboard 访问密码哈希 |
| `dashboard-admin-pwd.txt` | Dashboard 管理员密码哈希 |
| `today-cache-*.json` | 当日群聊缓存 |
| `conversations/` | 对话上下文和摘要 |
| `user-profiles/` | 用户画像和长期记忆 |
| `ai-voices/` | TTS 声音资源 |
| `gallery/` 或图集相关目录 | Dashboard 图集图片与元数据 |

### 常用环境变量

| 变量 | 默认值 | 作用 |
|---|---|---|
| `KOISHI_DIR` | 当前目录或部署目录 | Koishi 工作目录 |
| `KOISHI_APP_DIR` | `<YOUR_APP_DIR>` | 部署脚本使用的 Koishi 目录 |
| `DONGXUELIAN_AI_DATA_DIR` | `KOISHI_DIR/data`，未设置时为当前工作目录 `data` | AI 与相关插件共享数据目录 |
| `DONGXUELIAN_REMINDER_API_ENABLED` | 未设置 | 仅值为 `1` 时启用一次性文字提醒工具，见 [Agent 能力](#agent-能力) |
| `DASHBOARD_HOST` | 直接启动为 `127.0.0.1` | Dashboard 监听地址。`scripts/install-dashboard-service.sh` 默认设置为 `0.0.0.0` |
| `DASHBOARD_PORT` | `5150` | Dashboard 端口 |
| `DASHBOARD_PASSWORD` | 空 | 首次设置访问密码，已有密码文件优先 |
| `DASHBOARD_ADMIN_PASSWORD` | 空 | 首次设置管理员密码，已有密码文件优先 |
| `KOISHI_PORT` | `5140` | Koishi 服务端口 |
| `NAPCAT_HOST` | `127.0.0.1` | Dashboard 代理 NapCat 的地址 |
| `NAPCAT_PORT` | `6099` | NapCat WebUI 端口 |
| `NAPCAT_TOKEN` | 从数据或配置读取 | NapCat WebUI token |
| `NAPCAT_SERVICE_NAME` | 空 | 已安装的 NapCat systemd unit，例如 `lian-napcat.service`；重启进程组并验证 WebUI，原本运行的 Koishi 会同步重启并验证实际 OneBot 连接，原本停止的机器人保持停止 |
| `BILI_YTDLP` | `/usr/local/bin/yt-dlp` | 视频下载工具路径 |
| `BILI_COOKIES_FILE` | `${DONGXUELIAN_AI_DATA_DIR}/bilibili-cookies.txt` | B 站 cookies；生产标准为 `/root/koishi-app/data/bilibili-cookies.txt` |
| `BILI_WORKDIR` | `/root/koishi-bili-downloads` | 视频临时下载目录 |
| `BILI_MAX_SIZE_BYTES` | `60000000` | 单视频默认上限为 60 MB，按十进制计算 |
| `AI_RANDOM_TRIGGER_RATE` | `0.008` | 主动回复基础概率 |
| `AI_REQUEST_TIMEOUT_MS` | `40000` | AI 请求超时 |

---

## 常用指令速查

Dashboard 的「功能与指令」可同时搜索功能说明和分组命令。终端控制顶部可查看机器人、当前供应商和模型。

### 帮助菜单

| 指令 | 说明 |
|------|------|
| `help东雪莲` / `帮助东雪莲` | 查看总帮助 |
| `helpAI` / `AI帮助` | 查看 AI 帮助 |
| `help集合` / `帮助集合` | 查看昵称与集合帮助 |
| `指令速查` / `help速查` | 查看一页版速查 |
| `/help 关键词` | 在帮助文本里模糊搜索 |

### AI 常用

| 指令 | 说明 |
|------|------|
| `@东雪莲 你的问题` | 直接触发 AI 回复 |
| `AI状态` | 查看模型、联网、人格、白名单等状态 |
| `AI诊断` | 检查供应商状态，仅 bot 管理员可用 |
| `AI重载` | 重载配置、Skills、人格缓存 |
| `东雪莲联网开` / `东雪莲联网关` / `东雪莲联网查看` | 管理联网搜索 |
| `东雪莲帮我选 A 还是 B` | 随机二选一 |
| `东雪莲吐槽我` | 基于记忆或最近上下文生成简短吐槽 |
| `东雪莲帮我说话 <内容>` | 让 AI 按当前人格替你组织一句话 |
| `今日情绪` | 分析当天群聊情绪，需要群消息缓存 |

### 人格与记忆

| 指令 | 说明 |
|------|------|
| `东雪莲我的人格` / `东雪莲人格查看` | 查看当前用户人格 |
| `东雪莲人格列表` | 查看可用人格 |
| `东雪莲人格切换 <名称>` | 切换个人专属人格 |
| `东雪莲人格重置` | 重置个人专属人格 |
| `东雪莲群人格` | 查看群级人格，群管理员/群主可用 |
| `东雪莲群人格切换 <名称>` | 设置群级人格，群管理员/群主可用 |
| `东雪莲群人格重置` | 重置群级人格 |
| `记住xxx` | 写入用户记忆 |
| `东雪莲忘记我` → `确认忘记我` | 清空当前用户记忆 |
| `东雪莲清空群记忆` | 清空本群记忆，群管理员/群主可用 |
| `东雪莲群记忆定时 <小时>` | 设置群记忆定时清空 |

### 群聊控制和白名单

| 指令 | 说明 |
|------|------|
| `东雪莲群聊AI概率查看` | 查看本群主动回复基础概率 |
| `东雪莲群聊AI概率设置5%` | 设置本群主动回复概率 |
| `东雪莲群聊AI概率重置` | 恢复默认主动回复概率 |
| `群聊AI白名单添加 <群号>` / `删除 <群号>` / `查看` | 管理允许主动回复的群 |
| `群聊AI静默白名单添加 <群号>` / `删除 <群号>` / `查看` | 管理只记录不回复的群 |
| `解除上限群白名单添加 <群号>` / `删除 <群号>` / `查看` | 管理日报、谁艾特我、消息缓存等高级功能白名单 |
| `用户黑名单添加 <QQ号>` / `删除 <QQ号>` / `查看` | 管理不被 AI 处理的用户 |
| `视频黑名单添加群 <群号>` / `删除群 <群号>` / `查看` | 管理不自动解析视频的群 |
| `群聊昵称黑名单添加 <群号>` / `删除 <群号>` / `查看` | 管理禁用昵称绑定和批量艾特的群 |

### 昵称、集合和批量艾特

| 指令 | 说明 |
|------|------|
| `@A 昵称 名称A` | 给用户 A 绑定昵称 |
| `删除昵称 名称A` / `删除昵称 名称A @A` | 删除昵称绑定 |
| `查看昵称 名称A` / `谁是 名称A` | 查看昵称对应成员 |
| `@A 查看昵称` / `查看昵称 @A` | 查看某人的昵称和集合 |
| `查看全部昵称` / `nicklist` | 查看本群全部单人昵称 |
| `创建集合 集合A @A @B` | 创建多人集合 |
| `集合添加 集合A @A` / `集合删除 集合A @A` | 增删集合成员 |
| `查看集合 集合A` / `查看全部集合` / `集合列表` | 查看集合 |
| `清空集合 集合A` → `确认清空集合 集合A` | 二次确认清空集合 |
| `删除集合 集合A` → `确认删除集合 集合A` | 二次确认删除集合 |
| `重命名集合 A B` / `复制集合 A B` / `合并集合 A B` | 集合维护 |
| `集合交集 A B` / `集合并集 A B` / `集合差集 A B` | 集合运算 |
| `at名称A` / `at集合A` | 批量艾特昵称或集合成员 |
| `群聊昵称黑名单添加 <群号>` / `删除 <群号>` / `查看` | 黑名单群内不响应昵称、集合和 `at名称` 指令 |

### 日报、视频和事件工具

有据日报新链默认关闭。启用时同时设置 `DAILY_REPORT_GROUNDED_ENABLED=1`、`DAILY_REPORT_GROUNDED_PROVIDER=<已配置供应商ID>` 和 `DAILY_REPORT_GROUNDED_MODEL=<已配置型号>`；节点必须已存在于文字模型池，不会改动全局聊天路由。关闭新链开关恢复原分析流程。新链单次请求最多90秒，整份任务最多30分钟，失败会保留诊断，不发送半份分析。

完整分析及来源审计保存在当前任务目录的 `analysis.json`，`result.json` 保存路径、SHA256校验值、快照和缓存身份。可信完整来源且有永久消息身份时才使用跨任务缓存；旧记录完整性未知时仍分析当前输入。后台预分析还需 `DAILY_REPORT_PREANALYSIS_ENABLED=1` 及显式初始化用量账本，默认不启动、不自动建账、不发送通知。

| 指令 | 说明 |
|------|------|
| `群聊日报` | 生成基础统计日报，需要解除上限群白名单 |
| `群聊详细日报` | 调用 AI 生成详细分析日报 |
| `谁艾特我` / `谁@我` | 查看近 5 天群里 @ 你的消息，最多显示最近 30 条。编号独占每条消息的第一行，下一行起显示原文和图片。1 为最新。每条记录按原发送时间设置到分钟，日期和时间由 QQ 显示 |
| `定位消息 <编号>` | 按上次查询的编号引用原消息，点击引用即可跳转。发送 `定位消息 1` 可定位列表中的第一条。无法引用时显示缓存的上下文 |
| `bvidl <B站链接或BV号>` | 手动下载并发送 B 站视频 |
| 直接发送 B 站链接 | 自动解析并发送视频，受视频黑名单控制 |
| `sendtestvideo` | 发送本地测试视频 |
| `AI抓事件` / `AI抓事件查看` / `AI抓事件取消` | 抓取下一条原始事件，维护调试用 |

### 敏感检测和调试开关

| 指令 | 说明 |
|------|------|
| `敏感话题检测开` / `敏感话题检测关` / `敏感话题检测查看` | 管理本群敏感话题检测 |
| `敏感话题处理者添加 <QQ号>` / `删除 <QQ号>` / `查看` | 管理检测通知人 |
| `东雪莲复读开` / `东雪莲复读关` / `东雪莲复读状态` | 管理连续复读功能 |
| `东雪莲测试开` / `东雪莲测试关` | 管理员测试模式 |
| `东雪莲嘴臭开` / `东雪莲嘴臭关` | 管理高强度反击人格开关 |
| `东雪莲思考开` / `东雪莲思考关` | 管理思考调试开关 |

---

## 本地开发与测试

CI 使用 Node.js 22。首次安装时，在仓库根目录分别安装工作区和 Dashboard 前端的依赖。

```bash
npm ci
npm ci --prefix packages/koishi-plugin-dashboard/frontend
```

修改插件时编辑 `src/`，测试会加载编译后的 `lib/`。先构建受影响的包，再跑对应回归。跨包改动可直接运行 `npm run build:all`。开发服务器用 `npm run dev --prefix packages/koishi-plugin-dashboard/frontend` 启动。

| 目标 | 在仓库根目录运行 |
|---|---|
| 构建 AI、Dashboard 后端 | `npm run build:ai`、`npm run build:plugins:dashboard-backend` |
| 构建两个前端 | `npm run build:plugins:dashboard-frontend`、`npm run build:agent-console` |
| 语法、类型和结构契约 | `npm run check`、`npm run typecheck:all`、`npm run test:quick` |
| 检查客户端 API 的静态引用 | `node scripts/audit-src-metrics.js client-api --include-untracked` |
| 检查模块依赖环 | `node scripts/audit-src-metrics.js dynamic-require --include-untracked`，查看各源码目录的 `staticCycles` |
| 聊天、命令和辅助插件 | `npm run test:scenario`、`npm run test:plugins` |
| 定时任务和提醒开关 | `node packages/koishi-plugin-dongxuelian-ai/test/module-test.js agent-phase3 chat` |
| 调度、资源锁、媒体和日报任务 | `npm run test:resource --prefix packages/koishi-plugin-dongxuelian-ai` |
| Dashboard、移动协议和 Agent | `npm run test:dashboard`、`npm run test:agent-console` |
| Vue 单元、组件和接口测试 | 首次运行 `npm ci --prefix Jest_AND_Cypress`，随后运行 `npm test --prefix Jest_AND_Cypress` |
| Cypress 主控制台浏览器测试 | `npm run test:e2e --prefix Jest_AND_Cypress`，使用本机隔离页面和模拟接口 |
| 本机 Chrome 或 Edge 点击测试 | `npm run test:dashboard-click`、`node scripts/agent-console-admin-smoke.js` |
| 提交和发布前的完整检查 | `npm test`，完成后运行 `git diff --check` |

Windows 上移动认证测试需要能读取配置的 OpenSSL，部署测试需要能运行 `sh` 和 WSL 的 `bash`。测试使用临时身份和模拟服务，运行完整检查无需登录 QQ。

如果 Windows 找不到 `sh` 或无法生成测试证书，且 Git for Windows 安装在默认目录，可在本次 PowerShell 会话中使用以下设置。将 Git 的 `usr\bin` 放在末尾，以便 `bash` 仍指向 WSL。

```powershell
$env:Path = 'C:\Program Files\Git\mingw64\bin;' + $env:Path + ';C:\Program Files\Git\usr\bin'
$env:OPENSSL_CONF = 'C:\Program Files\Git\usr\ssl\openssl.cnf'
Get-Command openssl, sh, bash
```

各包的 TypeScript 检查会报告未使用的局部声明和不可达代码。删除源码模块时，同步移除对应的 `.js` 和 `.d.ts`。运行 `npm run verify:generated-artifacts` 可查出没有源码的编译文件，并比对重建前后的插件产物、Dashboard 包入口和两个前端的 `dist/`。发布包仍需携带这些生成物。临时排查材料放在 `tmp/workspace/`，临时发布包放在 `tmp/releases/`。

更多测试规范见 [测试文件维护指南](测试文件维护指南.md)。

---

## Dashboard 接口调用清单

[路由表](packages/koishi-plugin-dashboard/src/lib/router.ts) 按请求方法和路径分发。维护时同时核对 [Vue 请求层](packages/koishi-plugin-dashboard/frontend/src/api.ts)、[Agent 请求层](packages/agent-console/src/api/client.ts)、[Android 数据访问](android-client/app/src/main/java/app/lian/mobile/data/BoardRepository.kt)、[移动设备协议](packages/koishi-plugin-dashboard/mobile-protocol.md) 和部署脚本。相同方法和路径只能注册一次。

排查网页中失去调用方的代码时，运行上表中的 `client-api` 命令。它从两个前端的实际入口沿静态导入检查请求模块。结果中 `unused` 列出未找到引用的导出函数和 `api` 方法，`unmounted` 列出未从入口到达的 Vue 或 TSX 文件。动态方法名等需要人工核对的位置列在 `review`。测试文件和已脱离入口的旧页面不会被计为调用方。

**删除客户端封装前先核对调用链，停用服务端接口还需要单独核对外部用户。** 例如 `GET /resource/mode` 没有独立的网页读取入口，但同路径的 `POST` 仍用于切换策略。

截至 2026-12-27，以下 **25 个接口** 在这些运行入口中未找到直接调用。表中省略统一前缀 `/dashboard/api`。清单来自静态核对，无法判断仓库外脚本和旧客户端的访问量，因此所有路由均保留。

| 用途 | 未找到直接调用的方法和路径 |
|---|---|
| 旧配置与模式 | `GET /config`、`PUT /config`、`GET /providers`、`GET /modes` |
| 密钥、供应商与回退 | `GET /keys`、`PUT /keys`、`GET /providers/custom`、`PUT /providers/custom`、`PUT /api-config/transaction`、`GET /fallback`、`PUT /fallback` |
| 管理员列表 | `GET /admin-ids`、`PUT /admin-ids` |
| 本地进程与协议 | `GET /bot/local-status`、`POST /bot/local-stop`、`GET /napcat/status` |
| 单项资源查询 | `GET /resource/workers`、`GET /resource/media`、`GET /resource/precompute`、`GET /resource/mode` |
| 工具管理与审批 | `GET /tools`、`PUT /tools/:name/enabled`、`POST /tools/pending/:id/approve` |
| 计划与会话详情 | `GET /agent/plans/:id`、`GET /agent/sessions/:id` |

资源中心从 `GET /resource/status` 读取汇总。模型用量由 [ai-model-api.ts](packages/koishi-plugin-dashboard/src/lib/routes/ai-model-api.ts) 统一处理 `GET /keys/usage`，按能力和日期区间查询。部署脚本会调用 `GET /release-status`，旧设备迁移也有独立调用方。

---

## 常见问题

### Dashboard 打不开

检查：

```bash
ss -tlnp | grep 5150
tail -f <YOUR_APP_DIR>/koishi.log
```

常见原因：

- 安全组没有放行 `5150`。
- `DASHBOARD_PORT` 被改过。
- `packages/koishi-plugin-dashboard/frontend/dist/` 不存在。
- `watchdog.sh` 没有运行。
- 端口被旧进程占用。

### Koishi 连不上 NapCat

检查：

```bash
ss -ltnp | grep 8080
```

常见原因：

- NapCat 没有登录机器人 QQ。
- NapCat 没启用正向 WebSocket。
- `koishi.yml` 的 `endpoint` 和 NapCat 端口不一致。
- `selfId` 不是机器人 QQ。
- Access Token 两边不一致。

### AI 不回复

优先检查：

- `AI状态` 是否正常。
- provider、model、base URL 是否匹配。
- 对应 API Key 文件是否存在。
- 当前群是否在主动回复白名单。
- 当前群是否在静默白名单。
- 当前用户是否在黑名单。
- 是否开启维护模式。
- 供应商是否支持当前能力，例如视觉、联网或思考。

### 日报没有数据

检查：

- 群号是否在 `summary-whitelist.json`。
- 当天是否已有足够聊天记录。
- Chrome/Chromium 或图片渲染依赖是否可用。
- 详细日报需要 AI 配置可用。

### B 站视频发不出来

检查：

- `yt-dlp --version` 是否可用。
- `BILI_COOKIES_FILE` 是否存在。
- 视频是否超过 `BILI_MAX_SIZE_BYTES`。
- 当前群是否在视频黑名单。
- 服务器是否有 `ffmpeg`。

### Windows 本地部署页显示 Linux 路径

说明你访问的是远程 Linux 上的 Dashboard，不是 Windows 本机部署器。Windows 本地部署必须让 Dashboard 后端运行在 Windows 本机，推荐使用 `莲莲Bot部署器.exe` 或 `启动本地部署器.bat`。

### 5141 或 80 是本项目端口吗

当前主线没有使用 `5141` 或 `80` 作为业务端口。如果防火墙里有这两个端口，多半是旧规则、其他服务或反向代理。

---

## 维护约定

- 插件业务逻辑维护在 `packages/*/src/`；构建后的 `lib/` 和前端 `dist/` 按当前发布契约随源码提交。
- 部署脚本只做部署，不把大段业务 JS 内嵌进 Markdown。
- 修改 Dashboard 前端后，记得在 `packages/koishi-plugin-dashboard/frontend/` 里重新 `npm run build`。
- 修改 AI 主插件前，先看 `AI协作规则.md`、`教训总结.md`、`测试文件维护指南.md`。
- 修改端口、数据目录、部署路径时，同步检查 `README.md`、`setup.sh`、`scripts/restart-bot.sh`、`packages/koishi-plugin-dashboard/standalone.js`。
- 改插件后至少跑 `npm run check` 和相关领域测试；提交、发布前必须跑完整 `npm test` 与 `git diff --check`。
- 服务器数据统一以根 `data/` 为准，包内 `data` 只作为随包种子或软链入口。
- 通用开发规范统一维护在 `AI协作规则.md`；个人编辑器和 AI 工具设置留在本地，临时计划与排查记录放入已忽略的 `tmp/workspace/`。
- 已完成的维护经验写入 `开发总结.md`、`教训总结.md` 或对应专题文档。
- Release 附件上传 `local-deployer/release/LianLianBOT-Deployer-Portable-v版本号.zip` 和 `local-deployer/release/LianLianBOT-Deployer-Setup-v版本号.exe`。

---

## 仓库入口索引

| 入口 | 用途 |
|---|---|
| `README.md` | 项目统一入口、部署与使用说明 |
| `local-deployer/README.md` | Windows 部署器专项说明 |
| `部署教程.txt` | 传统 Linux 部署备份教程 |
| `测试文件维护指南.md` | 测试说明 |
| `开发总结.md` | 维护记录 |
| `教训总结.md` | 排错经验 |
| `AI协作规则.md` | AI 主插件协作约束 |
