<div align="center">
  <img src="./assets/logo.svg" alt="Token Tracker Logo" width="84" height="84" />
  <h1>Token Tracker for Antigravity</h1>
  <p>
    <strong>实时可视化监控 Antigravity 本地各模型 Token 消耗、提示词缓存命中率、等效 API 价值与会话归因</strong>
  </p>
  <p>
    <a href="./README.md">English</a> &nbsp;|&nbsp; <strong>简体中文</strong>
  </p>
  <p>
    <img src="https://img.shields.io/badge/Antigravity-Plugin%20%2B%20MCP%20App-2563eb?style=flat-square" alt="Antigravity MCP App" />
    <img src="https://img.shields.io/badge/Runtime-Zero%20npm%20install-10b981?style=flat-square" alt="Zero Runtime Deps" />
    <img src="https://img.shields.io/badge/Privacy-100%25%20Local%20Read--Only-6366f1?style=flat-square" alt="100% Local Read-Only" />
    <img src="https://img.shields.io/badge/Platform-macOS%20%7C%20Linux%20%7C%20Windows-64748b?style=flat-square" alt="Cross Platform" />
  </p>
</div>

---

## 📸 界面预览

### 全屏宽屏双栏看板（自动适配深 / 浅色主题）

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="./assets/preview-dashboard-dark.png" />
    <source media="(prefers-color-scheme: light)" srcset="./assets/preview-dashboard-light.png" />
    <img src="./assets/preview-dashboard-light.png" alt="Token Tracker 全屏看板预览" width="100%" />
  </picture>
</p>

### 深色模式、内嵌汇总卡片与实时上下文监控（`/context`）

| 全屏深色模式（今日 24 小时分布） | 聊天内嵌统计卡片（`show_token_summary`） | 上下文窗口监控（`aux_pane` / `/context`） |
| :---: | :---: | :---: |
| <img src="./assets/preview-dashboard-dark.png" alt="深色模式 24 小时分布" width="420" /> | <img src="./assets/preview-inline-card.png" alt="对话内嵌交互卡片" width="240" /> | <img src="./assets/preview-context-monitor.png" alt="实时上下文窗口监控" width="240" /> |

---

## ✨ 为什么用 Token Tracker？

在 Antigravity 中高频使用多模型和 Subagent 时，很难直观知道：*当前对话的上下文窗口还剩多少？System Prompt / Skills / MCP / 工具返回各占多大比例？具体哪一步掉了缓存？哪些工具和思考等级最吃 Token？*

**Token Tracker** 以 **100% 本地只读**方式扫描 Antigravity 日志（`~/.gemini/*/brain/*/.system_generated/logs/transcript.jsonl`），通过单一零依赖 **MCP App** 无缝接入 Antigravity 全部原生界面入口——**装完即用，无需重启、无需 `npm install`、无需 CDP/DOM 注入**。

### 原生多端入口，无需离开 Chat 即可看

| 入口位置 | 打开方式 | 适用场景 |
| :--- | :--- | :--- |
| **🖥️ 左侧栏全屏看板** (`global`) | 左侧栏 **Plugins → Token Tracker** | 双栏全屏查看热力图、趋势、上下文诊断、工具/思考占比与项目账单 |
| **🧭 Chat 右侧同屏上下文监控** (`aux_pane`) | Chat 右侧面板 **`+` → Context Monitor**（可右键 **Pin Tab** 固定） | **不离开对话界面**，边聊边实时查看剩余上下文、10 类占比与掉缓存曲线 |
| **💬 Chat 秒出 `/context` & 交互卡片** (`hook` + `inline`) | 输入 **`/context`**（~70ms、0 模型调用、0 Token 秒出！）或 **`/context card`** / **`/token-usage`** | 无需等待模型思考即可在聊天流秒看剩余上下文与 10 类占比，需要交互折线图时随时呼出卡片 |

---

## 🚀 快速安装（免 `npm install`）

仓库已预打包纯 JS 产物（`< 1 MB`），开箱支持 **macOS / Linux / Windows**：

### 方式一：Antigravity CLI 一键安装（推荐）

```bash
agy plugin install https://github.com/xzha0637-design/token-tracker
```

### 方式二：直接克隆到 Antigravity 全局插件目录

```bash
git clone https://github.com/xzha0637-design/token-tracker.git ~/.gemini/config/plugins/token-tracker
```

> 安装完成后 Antigravity 会自动发现插件并启动 `token-tracker_dashboard`，无需重启应用，直接在 **左侧栏 → Plugins → Token Tracker** 点击即可打开。

---

## 🎯 核心功能一览

- **实时上下文窗口监控（`aux_pane` 同屏侧栏 + `/context` 内联卡片）**：精确显示当前对话已用上下文、距自动压缩线（Gemini 4 约 `512K` / 原生窗口 `1M`）剩余容量，以及 **10 类上下文构成占比**（工具返回结果 [支持细分到 `read_file` / `run_command` / MCP]、System Prompt & 内置工具、Skills 索引、MCP 列表、User Rules、压缩摘要 Checkpoint、模型回复与调用、用户输入、系统/子代理消息、报错）。
- **单会话逐轮拆解 & 掉缓存诊断**：点击任意会话即可查看逐轮上下文增长曲线与缓存命中率折线，自动标注并支持一键筛选 **`缓存骤降`**、**`静默超时`**、**`中途切模型`**、**`上下文压缩`** 与 **`报错`** 节点。
- **工具调用 & 思考占比分析**：统计 Top 内置工具 / MCP / 子代理调用频次与关联消耗，并将模型输出拆解为 **思考 (Thinking) / 工具调用参数 / 正文回复**，支持按模型横向对比思考占比。
- **Codex 风格 30 天 `Token 活动` 热力图**：支持 **每天点阵 / 每周柱状 / 30 天累计曲线** 三视图，点击任意日期下钻该日 24 小时每小时分布。
- **主对话 + Subagent 任务树 & 工作区归因**：自动汇总后台 Subagent / Swarm 分片到所属主会话下，按工作区目录统计消耗与缓存命中率，点击任一项目、模型或日期柱条即可联动筛选。
- **自定义模型参考单价（按模型族去重 & 价格降序）**：内置 Google AI Studio / Anthropic 官方标准参考价，点击顶栏 **「定价」** 即可可视化修改并热生效至 `${PLUGIN_DATA}/pricing.json`。
- **高性能增量磁盘缓存 + O(1) 轮询**：持久化增量缓存至 `${PLUGIN_DATA}/transcript-cache-v2.json`，仅重扫变动文件；未变更时 5 秒轮询 `O(1)` 毫秒级返回。
- **内置每日 9:00 早报 Automation & 零依赖 CLI**：自带定时任务 `Token Tracker 每日早报`、一键 CSV 导出与全功能 CLI（`--today` / `--days 7` / `--context` / `--daily-digest`）。

---

## 📊 指标口径与官方参考单价

| 指标 | 计算方式 | 说明 |
| :--- | :--- | :--- |
| **总 Token** | `input_tokens + cache_read_tokens + output_tokens` | 含提示词缓存读取的总吞吐量 |
| **新增 Token (Fresh)** | `input_tokens + output_tokens` | 不含缓存读取的新增输入 + 输出 Token |
| **缓存命中率** | `cache_read_tokens / (input_tokens + cache_read_tokens)` | 提示词缓存复用效率，同时估算缓存节省的等效费用 |
| **等效 API 价值** | 按官方公开 API 标准单价折算（USD / 1M Tokens） | 仅作参考估算，可在面板「定价」弹窗或 `pricing.json` 自定义覆盖 |

### 默认官方参考单价（USD / 1M Tokens，标准计费档）

| 模型系列 | 未缓存输入 | 缓存读取 | 模型输出（含思考） |
| :--- | ---: | ---: | ---: |
| **Claude Opus 5.5** | $4.00 | $0.20 | $20.00 |
| **Gemini 4 Carbon / Argon**\* | $4.00 | $0.20 | $20.00 |
| **Gemini 4 Neon / Orchestrator** | $3.00 | $0.15 | $15.00 |
| **Gemini 3.1 Pro** | $2.00 | $0.20 | $12.00 |
| **Claude Sonnet 5.5** | $2.00 | $0.10 | $10.00 |
| **Gemini 4 Hydrogen** | $1.50 | $0.075 | $7.50 |
| **Gemini 3.8 Flash** | $0.75 | $0.075 | $3.75 |
| **Gemini 3.5 Flash-Lite** | $0.30 | $0.03 | $2.50 |

> \* Gemini 4 Carbon / Argon 自 2026-12-01 起按标准价 `$4.00 / $0.20 / $20.00` 计费（2026-11-30 前尝鲜价为 `$2.00 / $0.10 / $10.00`）。点击看板右上角 **「定价」** 或直接编辑 `~/.gemini/antigravity/plugin_data/token-tracker/pricing.json` 即可随时覆盖任意模型单价并热生效：

```json
{
  "version": 1,
  "models": {
    "gemini-4-carbon": { "input": 2.0, "cacheRead": 0.1, "output": 10.0 },
    "my-future-model": { "input": 1.0, "cacheRead": 0.1, "output": 4.0 }
  }
}
```

---

## 💻 CLI 命令行用法

```bash
# 查看今日各模型消耗
node ~/.gemini/config/plugins/token-tracker/scripts/token_stats.mjs --today

# 查看最近 7 天（按日 × 模型明细）
node ~/.gemini/config/plugins/token-tracker/scripts/token_stats.mjs --days 7

# 生成昨日日报（含环比前日变化与 Top 5 会话）
node ~/.gemini/config/plugins/token-tracker/scripts/token_stats.mjs --daily-digest

# 指定日期导出结构化 JSON
node ~/.gemini/config/plugins/token-tracker/scripts/token_stats.mjs --date 2026-11-27 --json

# 导出全部历史 CSV
node ~/.gemini/config/plugins/token-tracker/scripts/token_stats.mjs --all --csv
```

---

## 🏗️ 项目结构与二次开发

```text
token-tracker/
├── plugin.json                     # Antigravity 插件清单
├── mcp_config.json                 # MCP App 服务配置（指向预打包单文件）
├── assets/                         # 插件图标与 README 预览图
├── ui/                             # 看板与聊天内嵌卡片前端源码
│   ├── index.html                  # 完整看板（左侧栏全屏 + 右侧边栏）
│   ├── styles.css                  # 深浅主题与宽屏双栏样式
│   ├── app.js                      # 交互逻辑与定价编辑器
│   └── inline-card.html            # 聊天内嵌交互卡片模板
├── mcp/                            # MCP App 服务端与桥接源码
│   ├── server.mjs                  # MCP Server（tools + ui:// resources）
│   ├── bridge.mjs                  # 完整看板 MCP Apps SDK 桥接
│   ├── inline-bridge.mjs           # 聊天内嵌卡片客户端逻辑
│   └── dist/                       # 预打包零依赖运行产物（无需 npm install）
├── scripts/token_stats.mjs         # 只读日志解析器、增量磁盘缓存与单价引擎
├── skills/token-usage/SKILL.md     # /token-usage 聊天技能说明
└── sidecars/daily_token_report/    # 每日 9:00 自动日报定时任务配置
```

修改 `mcp/` 源码后重新构建预打包产物：

```bash
cd mcp
npm install
npm run build
```

---

## 🔒 隐私说明

- **100% 本地运行**：不发送任何网络请求，不上传任何对话内容或统计数据。
- **严格只读扫描**：仅读取 Antigravity 本地日志与摘要数据库，仅向插件独立数据目录（`${PLUGIN_DATA}`）写入增量解析缓存与自定义单价配置。
