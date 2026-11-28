<div align="center">
  <img src="./assets/logo.svg" alt="Token Tracker Logo" width="84" height="84" />
  <h1>Token Tracker for Antigravity</h1>
  <p>
    <strong>Antigravity 本地实时 Token / 上下文监控 + OpenAI Codex → Antigravity 一键迁移工作台 —— 100% 本地只读，免 <code>npm install</code> 开箱即用。</strong>
  </p>
  <p>
    <a href="./README.md">English</a> &nbsp;|&nbsp; <strong>简体中文</strong>
  </p>
  <p>
    <a href="https://github.com/xzha0637-design/token-tracker/actions/workflows/ci.yml"><img src="https://github.com/xzha0637-design/token-tracker/actions/workflows/ci.yml/badge.svg" alt="CI Status" /></a>
    <a href="https://github.com/xzha0637-design/token-tracker/releases"><img src="https://img.shields.io/github/v/release/xzha0637-design/token-tracker?style=flat-square&color=2563eb" alt="Latest Release" /></a>
    <img src="https://img.shields.io/badge/Codex%20%E2%86%92%20Antigravity-%E4%B8%80%E9%94%AE%E8%BF%81%E7%A7%BB-0ea5e9?style=flat-square" alt="Codex 一键迁移" />
    <img src="https://img.shields.io/badge/Runtime-Zero%20npm%20install-10b981?style=flat-square" alt="免 npm install" />
    <img src="https://img.shields.io/badge/i18n-EN%20%7C%20%E4%B8%AD%E6%96%87-8b5cf6?style=flat-square" alt="中英双语" />
    <img src="https://img.shields.io/badge/Privacy-100%25%20%E6%9C%AC%E5%9C%B0%E5%8F%AA%E8%AF%BB-6366f1?style=flat-square" alt="100% 本地只读" />
  </p>
</div>

---

## 📸 界面预览

### 🔄 OpenAI Codex → Antigravity 对话迁移工作台（顶栏「Codex 迁移」/ `/codex`）

<p align="center">
  <img src="./assets/preview-codex-workbench-zh.png" alt="OpenAI Codex 到 Antigravity 一键迁移工作台" width="100%" />
</p>

### 🖥️ 全屏宽屏 Token & 上下文监控看板（自动适配深 / 浅色主题）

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

## 🚀 快速安装（免 `npm install`）

仓库已预打包零依赖纯 JS 产物（前端桥接仅 **9.8–24.8 KB**），开箱支持 **macOS / Linux / Windows**：

### 方式一：一行终端命令安装（免手动 clone，推荐）

**macOS / Linux：**

```bash
curl -fsSL https://raw.githubusercontent.com/xzha0637-design/token-tracker/main/install.sh | bash
```

**Windows (PowerShell)：**

```powershell
irm https://raw.githubusercontent.com/xzha0637-design/token-tracker/main/install.ps1 | iex
```

### 方式二：Antigravity CLI (`agy`) 或直接 Git 克隆

```bash
# 通过 Antigravity CLI 安装
agy plugin install https://github.com/xzha0637-design/token-tracker

# 或直接克隆到全局插件目录
git clone https://github.com/xzha0637-design/token-tracker.git ~/.gemini/config/plugins/token-tracker
```

> 也可以直接从 [Releases](https://github.com/xzha0637-design/token-tracker/releases/latest) 下载 `token-tracker-v1.9.0.zip`（约 395 KB）解压至 `~/.gemini/config/plugins/token-tracker`。安装后 Antigravity 自动发现插件，在 **左侧栏 → Plugins → Token Tracker** 或对话右上角侧栏 **`+` → `Codex Migrate`** 直接打开。

---

## 🔄 核心亮点：OpenAI Codex → Antigravity 无缝切换与一键迁移

从 **OpenAI Codex**（桌面端或 Codex CLI）切换到 **Antigravity** 时，最头疼的是把几十轮长对话的设计结论、改过的文件和终端进度重新讲一遍。

Token Tracker 以 **100% 本地只读**方式解析 `~/.codex/` 历史数据——原生双引擎兼容新版 Codex SQLite（`state_*.sqlite` + `thread_history_*.sqlite`，零依赖 `node:sqlite`）与旧版 Codex CLI JSONL（`~/.codex/sessions/**/*.jsonl`）——提供 **3 种零摩擦迁移方式**：

### 1. 可视化「Codex 迁移工作台」（对话右上角侧栏「`+ → Codex Migrate`」免复制直发，或 `/codex ui`）

- **免剪贴板一键后台直发 + 工作区自动匹配**：在任意对话右上角展开侧栏，点击 **`+` → `Codex Migrate`**（或在聊天框输入 `/codex ui`）打开迁移台，点 **`⚡ 一键迁移`** 即可通过 Antigravity 官方 `target: "new"` 能力在后台无打扰拉起迁移会话（不污染当前正在聊的窗口），根据 Codex 会话的 `cwd` 自动关联 Antigravity 对应项目工作区（`✓ 📁 <工作区>`），调用 `ConversationService/CreateConversation` 幂等建窗。*（从左侧栏全屏页打开时受宿主视图隔离限制，按钮自动切换为复制迁移指令并附直达提示。）*
- **多轮关键进展保真 + Shell 改文件识别**：自动提取最多 **5 个多轮问答里程碑**，长对话不再丢失中间决策；除 Codex 原生 `fileChange` 外，还能自动从 Shell 命令（`cat >>`、`>`、`tee`、`sed -i`、`Path(...)`、`writeFileSync`、`open(..., 'w')`）识别修改过的代码与文档，并自动脱敏密钥。
- **迁移前完全可控**：
  - **指定启动模型**：直接选择 Antigravity 具体模型（`Gemini 4 Neon / Carbon / Hydrogen`、`Claude Opus 5.5`、近期用过的模型或官方档位别名）。
  - **接手模式（`仅熟悉(不干活)` / `直接续做`）**：默认「仅熟悉」模式会严格要求新窗口先消化历史上下文、**暂不改文件也不开始干活**，等你发出下一句指示再动手。
  - **打包深度（`深度多轮` / `精简摘要`）**：一键切换完整多轮进展时间线或紧凑摘要（16 条 LRU 缓存，`0.74 ms` 秒切预览）。
  - **高效筛选**：支持 `3天 / 7天 / 14天 / 30天 / 全部`、点击 **工作区胶囊**（`📁 api-gateway (14)`）、精确轮次数展示与 **`去短聊`（`>=3 轮`）**、`仅未迁移`、`去临时`。
- **只读 Codex Skills / `AGENTS.md` 同步体检**：顶栏显示 `✓ Skills 12/12`（或待同步项）胶囊，点击展开查看哪些 `~/.codex/skills` 或 `AGENTS.md` 规则尚未同步到 Antigravity，纯只读绝不改动任何本地文件。

### 2. 对话框内免复制快捷指令（`/codex`）

| 指令 | 模型消耗 | 作用 |
| :--- | :---: | :--- |
| **`/codex`** | **0 Token**（~36 ms） | 本地 Hook 秒出最近 10 条 Codex 会话清单（`#1..#10`，含工作区、模型与轮次） |
| **`/codex 1`** | **0 Token** | 立即输出脱敏交接摘要（初始目标、多轮进展、修改文件、执行命令与报错） |
| **`/codex resume 1`** | 1 轮 | **免复制粘贴**，直接在当前 Antigravity 对话中接手第 1 条 Codex 任务继续推进 |
| **`/codex migrate --days 3 --model gemini-4-neon-medium`** | 仅预热 | 按工作区自动批量迁身近 3 天活跃 Codex 对话（支持 `--workspace`、`--min-turns 3`、`--depth deep\|compact`、`--intent warmup\|resume`） |
| **`/codex run <任务>` / `send_to_codex`** | 双向协同 | 由 Antigravity（如 Gemini 4 Neon）担任总控，通过 `codex exec` / `codex exec resume` 派单给本机 Codex 干活并自动回收改动文件与测试结果做 Review |

### 3. 上下文监控面板直接查看 Codex 会话

右侧 **Context Monitor** 与看板「上下文」下拉框内置 `Antigravity` / `Codex` 分组，可随时切换查看 `[Codex]` 会话的上下文构成与一键复制交接词。

---

## ✨ 原生多端入口，无需离开 Chat 即可看

通过单一零依赖 **MCP App** 无缝接入 Antigravity 全部原生入口——**装完即用，无需重启、无需 `npm install`、无需 CDP/DOM 注入**：

| 入口位置 | 打开方式 | 适用场景 |
| :--- | :--- | :--- |
| **🖥️ 左侧栏全屏看板** (`global`) | 左侧栏 **Plugins → Token Tracker** | 全屏 **Codex 迁移工作台**、双栏热力图/趋势、上下文诊断、单步膨胀元凶、工具/思考占比与项目账单 |
| **🧭 Chat 右侧同屏上下文监控** (`aux_pane`) | Chat 右侧面板 **`+` → Context Monitor**（可右键 **Pin Tab** 固定） | 边聊边实时查看剩余上下文、**缓存保鲜倒计时**、10 类占比、单步膨胀 Top 与**一键交接打包** |
| **💬 全指令 0-LLM 秒出** (`hook` + `inline`) | 输入 **`/context`**、**`/context audit`**、**`/context handoff`**、**`/token-usage [7d]`** 或 **`/codex [1]`**（~36–67 ms，0 思考秒出！） | 无需等待模型思考即可秒看用量、上下文与 Codex 列表；加 `card` 渲染交互卡片 |

---

## 🎯 核心功能一览

- **实时上下文窗口监控（`aux_pane` 同屏侧栏 + `/context` 秒出）**：精确显示当前对话已用上下文、距自动压缩线（Gemini 4 约 `512K` / 原生窗口 `1M`）剩余容量、**Prompt Cache 实时保鲜倒计时（5m / 15m）**，以及 **10 类上下文构成占比**。
- **单步上下文膨胀元凶 Top**：自动追踪单步最大上下文跃升并归因到具体工具调用及参数（如 `#510 read_file(app.js) ×2 +40.4K`），在看板 `上下文`（点击直达高亮对应步）、右侧 `Context Monitor` 及 `/context` 0-LLM 卡片同步展示。
- **启动上下文膨胀审计（`--audit` & 面板点击展开）**：点击 `Skills 索引`、`MCP 工具列表` 或 `User Rules / GEMINI.md`（或运行 `--audit`），即可展开逐项固定开销排行与只读 Codex Skills 同步体检。
- **单会话逐轮拆解 & 掉缓存诊断**：查看逐轮上下文增长与缓存命中折线，自动标注并一键筛选 **`缓存骤降`**、**`静默超时`**、**`中途切模型`**、**`上下文压缩`** 与 **`报错`** 节点。
- **工具调用 & 思考占比分析**：统计 Top 内置工具 / MCP / 子代理调用频次与关联消耗，并将模型输出拆解为 **思考 (Thinking) / 工具调用参数 / 正文回复**。
- **30 天 `Token 活动` 热力图 & 主对话/Subagent 任务树**：支持 **每天点阵 / 每周柱状 / 30 天累计曲线** 与 24 小时下钻；自动归集 Subagent / Swarm 分片，自动折叠 ≥3 条同模板跑批短会话为 `批量 ×N`，支持 `全部 | 主会话 | 子 Agent / 批量` 筛选。
- **自定义模型单价、中英双语（`EN / 中文`）与跨 Agent 聚合**：内置官方参考单价（`${PLUGIN_DATA}/pricing.json` 热改），自动只读聚合 **Antigravity App / IDE / CLI**、**Claude Code**（`~/.claude/projects`）与 **OpenAI Codex**（`~/.codex/`）账本。
- **极致性能工程（v5 无损 Rollup + SQLite WAL/LRU 缓存 + 精简 IPC）**：
  - 历史会话自动压缩为 v5 无损聚合桶（1,250+ 会话冷启 **42 ms**、热筛选 **0.3 ms**）。
  - Codex SQLite `.sqlite + -wal` mtime 缓存与 16 条详情 LRU（切筛选 **`0.52 ms`**、74 轮长会话切深度 **`0.74 ms`**、同步体检 **`0.01 ms`**）。
  - 精简 MCP 通信负载（内嵌卡片 **`4.5–21 KB`**、空闲 5s `etag` 轮询仅 **`0.12 KB`**、Codex 专注模式下自动暂停看板后台轮询），以及 **`~26 ms`** 零导入 24-bit 彩色终端 `statusLine`。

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

> \* Gemini 4 Carbon / Argon 自 2026-12-01 起按标准价 `$4.00 / $0.20 / $20.00` 计费（2026-11-30 前尝鲜价为 `$2.00 / $0.10 / $10.00`）。点击看板右上角 **「定价」** 或编辑 `~/.gemini/antigravity/plugin_data/token-tracker/pricing.json` 即可随时覆盖并热生效。

---

## 💻 CLI 命令行用法与 `agy` 底部 `statusLine`

```bash
# 查看本机 OpenAI Codex 最近会话清单（兼容 SQLite 与 JSONL）
node ~/.gemini/config/plugins/token-tracker/scripts/token_stats.mjs --codex-list

# 0 Token 提取指定 Codex 会话的脱敏交接摘要（支持序号 1 或 ID 前缀）
node ~/.gemini/config/plugins/token-tracker/scripts/token_stats.mjs --codex-handoff 1

# 按工作区一键批量迁移近 3 天活跃 Codex 对话（可加 --dry-run 先预览）
node ~/.gemini/config/plugins/token-tracker/scripts/token_stats.mjs --codex-migrate \
  --days 3 --model gemini-4-neon-medium --depth deep --intent warmup --min-turns 3

# Antigravity CLI (agy) 单行 24-bit 彩色状态条（支持 pill / bar / compact）
node ~/.gemini/config/plugins/token-tracker/scripts/statusline.mjs --style pill

# 查看当前会话上下文窗口、单步膨胀 Top 与掉缓存诊断（支持 --lang zh|en）
node ~/.gemini/config/plugins/token-tracker/scripts/token_stats.mjs --context

# 审计 Turn-0 启动上下文固定开销（Skills / MCP / 常驻规则 + Codex Skills 同步体检）
node ~/.gemini/config/plugins/token-tracker/scripts/token_stats.mjs --audit

# 0 Token 本地提取当前 Antigravity 会话交接摘要（自动脱敏密钥）
node ~/.gemini/config/plugins/token-tracker/scripts/token_stats.mjs --handoff

# 查看今日各模型消耗 / 按工具来源筛选 / 导出 CSV
node ~/.gemini/config/plugins/token-tracker/scripts/token_stats.mjs --today
node ~/.gemini/config/plugins/token-tracker/scripts/token_stats.mjs --days 7 --source codex-cli
node ~/.gemini/config/plugins/token-tracker/scripts/token_stats.mjs --all --csv
```

在 **Antigravity CLI（`agy`）** 中开启底部常驻状态栏：将以下配置加入 `~/.gemini/antigravity-cli/settings.json`：

```json
{
  "statusLine": {
    "type": "command",
    "command": "node ~/.gemini/config/plugins/token-tracker/scripts/statusline.mjs --style pill"
  }
}
```

---

## 🏗️ 项目结构与二次开发

```text
token-tracker/
├── plugin.json                     # Antigravity 插件清单
├── hooks.json                      # 0-LLM 秒出 PreInvocation Hook（/context /token-usage /codex）
├── mcp_config.json                 # MCP App 服务配置（指向预打包单文件）
├── assets/                         # 插件图标与 README 预览图
├── ui/                             # 看板、Codex 迁移工作台、右侧监控与内嵌卡片前端源码
│   ├── index.html                  # 全屏看板 + 独立 Codex 迁移工作台
│   ├── styles.css                  # 深浅主题与响应式双栏布局
│   ├── app.js                      # 交互图表、Codex 工作台、单步膨胀与定价编辑器
│   ├── context-card.html           # 右侧同屏 Context Monitor 模板
│   └── inline-card.html            # 聊天内嵌交互卡片模板
├── mcp/                            # MCP App 服务端与零依赖 iframe 桥接
│   ├── server.mjs                  # MCP Server（11 个工具 + 3 个 ui:// 资源）
│   ├── mcp-app-lite.mjs            # 零依赖 MCP Apps 客户端协议桥接
│   ├── bridge.mjs                  # 全屏看板与 Codex 工作台桥接
│   ├── context-card-bridge.mjs     # 右侧同屏 Context Monitor 桥接
│   ├── inline-bridge.mjs           # 聊天内嵌卡片客户端逻辑
│   └── dist/                       # 预打包零依赖运行产物（无需 npm install）
├── scripts/
│   ├── token_stats.mjs             # 统计引擎、Codex SQLite/JSONL 读取与批量迁移器
│   ├── context_hook.mjs            # 0-LLM 指令拦截脚本
│   ├── statusline.mjs              # ~26 ms 零导入终端状态条
│   └── verify_ci.mjs               # 隔离环境端到端 CI 验证套件
├── skills/
│   ├── codex-handoff/SKILL.md      # /codex resume 与 /codex migrate 技能定义
│   ├── context/SKILL.md            # /context 上下文诊断技能
│   └── token-usage/SKILL.md        # /token-usage 用量统计技能
└── sidecars/daily_token_report/    # 每日 9:00 自动日报定时任务配置
```

修改源码后重新构建并运行全量隔离 CI 校验：

```bash
cd mcp && npm install && npm run build && cd ..
node scripts/verify_ci.mjs
```

---

## 🔒 隐私与安全说明

- **100% 本地运行**：不发送任何外部网络请求，不上传任何对话内容或统计数据。
- **严格只读扫描**：永不修改 `~/.codex/`、Antigravity 客户端程序或历史日志；批量迁移严格调用 Antigravity 官方本地 `ConversationService` 接口，并对 API Key / Token（`sk-...`、`Bearer ...`、`ghp_...` 等）自动脱敏。
- **独立插件数据目录**：仅向 `${PLUGIN_DATA}` 写入增量解析缓存与可选的 `pricing.json`。
