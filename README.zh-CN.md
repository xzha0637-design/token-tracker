<div align="center">
  <img src="./assets/logo.svg" alt="Token Tracker Logo" width="76" height="76" />
  <h1>Token Tracker for Antigravity</h1>
  <p>
    <strong>Antigravity 本地驾驶舱：实时额度与上下文监控 + OpenAI Codex 双向协同与一键迁移。</strong>
  </p>
  <p>
    <sub>100% 本地运行 · 免 <code>npm install</code> · 0-LLM 秒出指令 · 中英双语自动同步</sub>
  </p>
  <p>
    <a href="./README.md">English</a> &nbsp;·&nbsp; <strong>简体中文</strong>
  </p>
  <p>
    <a href="https://github.com/xzha0637-design/token-tracker/actions/workflows/ci.yml"><img src="https://github.com/xzha0637-design/token-tracker/actions/workflows/ci.yml/badge.svg" alt="CI Status" /></a>
    <a href="https://github.com/xzha0637-design/token-tracker/releases"><img src="https://img.shields.io/github/v/release/xzha0637-design/token-tracker?style=flat-square&color=2563eb" alt="Latest Release" /></a>
    <img src="https://img.shields.io/badge/Antigravity%20%E2%86%94%20Codex-%E5%8F%8C%E5%90%91%E5%8D%8F%E5%90%8C-0ea5e9?style=flat-square" alt="Codex 双向协同" />
    <img src="https://img.shields.io/badge/Runtime-%E9%9B%B6%E4%BE%9D%E8%B5%96%E5%BC%80%E7%AE%B1%E5%8D%B3%E7%94%A8-10b981?style=flat-square" alt="零依赖" />
  </p>
</div>

<br />

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="./assets/preview-dashboard-dark.png" />
    <source media="(prefers-color-scheme: light)" srcset="./assets/preview-dashboard-light.png" />
    <img src="./assets/preview-dashboard-light.png" alt="Token Tracker 全屏监控看板" width="100%" />
  </picture>
</p>

## 核心能力

| 📊 **Antigravity 额度与上下文监控** | 🤝 **Antigravity ↔ Codex 双向协同** | ⚡ **Codex 历史一键迁移** |
| :--- | :--- | :--- |
| 默认**仅统计 Antigravity 额度**（1,200+ 会话冷启 `51 ms` / 热查 `0.2 ms`），含 5h 滚动水位、10 维上下文占用、缓存保鲜倒计时与单步膨胀元凶 Top。 | 对话框里直接说 **「跟 Codex 协同工作…」**，由 Antigravity 拆任务与验收，本机 Codex 原生执行（Codex 桌面端实时可见 + 推流刷新 + 同工作区持续续聊）。 | 100% 本地只读解析 `~/.codex` SQLite 与 JSONL，自动匹配 Antigravity 工作区，支持「仅熟悉不干活」预热模式与 `/codex resume` 免复制接手。 |

---

## 🚀 一行安装（免 `npm install`）

预打包零依赖纯 JS，开箱支持 **macOS / Linux / Windows**：

**macOS / Linux：**
```bash
curl -fsSL https://raw.githubusercontent.com/xzha0637-design/token-tracker/main/install.sh | bash
```

**Windows (PowerShell)：**
```powershell
irm https://raw.githubusercontent.com/xzha0637-design/token-tracker/main/install.ps1 | iex
```

**或通过 Antigravity CLI / Git：**
```bash
agy plugin install https://github.com/xzha0637-design/token-tracker
# 或直接克隆：
git clone https://github.com/xzha0637-design/token-tracker.git ~/.gemini/config/plugins/token-tracker
```

> 安装后无需重启：在左侧栏打开 **Plugins → Token Tracker**，或在对话右上角侧栏 **`+` → `Context Monitor` / `Codex Migrate`** 固定同屏使用。

---

## 🤝 Antigravity ↔ Codex 双向协同工作流

在任意 Antigravity 对话中直接用自然语言说 **「跟 Codex 协同工作：你负责拆解和验收，让 Codex 帮我改代码并跑测试」**，内置常驻路由规则（`rules/codex-collab.md`）会自动接管全流程：

1. **拆解与派发**：Antigravity 写清目标与验收命令，通过 `send_to_codex` MCP 工具下发（无需手动敲 CLI）。
2. **三层自愈传输 + 桌面端实时可见**：
   - `codex app-server --stdio` → 原生写入桌面端可见线程（`source = 'vscode'`）
   - `codex queue` → 若该线程已在 Codex 桌面端打开，自动实时推流并回收回复
   - `codex exec` / `resume` → 旧版 CLI 自动兜底（Windows 免 `shell: true` 防注入）
3. **默认同工作区持续同一会话**：自动持久化 `工作区 → codexSessionId`，不明确要求新开窗口就一直在同一会话内推进；若当前对话是从 Codex 迁移而来，首次派活前会主动询问延续老会话还是新开 session。
4. **Live Run 控制台与安全验收**：支持多行输入（`Enter` 发送 / `Shift+Enter` 换行）、实时命令/文件进度、随时 **`■ 停止`**、自动展示 `git diff --stat`，并提供一键 **`⚡ 发给 Antigravity Review`** 与 **`↩ 复制回滚命令`**。

<p align="center">
  <img src="./assets/preview-codex-workbench-zh.png" alt="Codex 迁移与双向协同工作台" width="100%" />
</p>

---

## 💬 0-LLM 秒出快捷指令

由本地 `PreInvocation` Hook 直接拦截执行（**~35–60 ms，0 Token 消耗**），输出语言自动与 Token Tracker 面板保持一致：

| 指令 | 模型消耗 | 作用 |
| :--- | :---: | :--- |
| **`/context`** / **`/ctx`** | **0 Token** | 10 维上下文窗口占用、距自动压缩剩余空间、单步膨胀 Top 与掉缓存诊断 |
| **`/context audit`** | **0 Token** | Turn-0 静态上下文（Skills / MCP / Rules）启动开销体检 |
| **`/context handoff`** | **0 Token** | 生成自动脱敏的会话交接包，复制到新窗口无缝接力 |
| **`/token-usage [7d\|30d\|all]`** | **0 Token** | 秒出 Antigravity 各模型消耗账单（加 `card` 渲染交互图表卡片） |
| **`/codex`** / **`/codex 1`** | **0 Token** | 列出最近 10 条本地 Codex 会话，或导出脱敏交接摘要 |
| **`/codex resume 1`** | 1 轮 | 免复制粘贴，直接在当前 Antigravity 对话接手第 1 条 Codex 任务 |
| **`/codex ui`** / **`/codex migrate`** | — | 打开 Codex 协同工作台，或按工作区批量迁移活跃 Codex 对话 |

<br />

| 对话内嵌统计卡片（`show_token_summary`） | 右侧同屏上下文监控（`aux_pane`） |
| :---: | :---: |
| <img src="./assets/preview-inline-card.png" alt="对话内嵌卡片" width="320" /> | <img src="./assets/preview-context-monitor.png" alt="右侧上下文监控" width="320" /> |

---

<details>
<summary><strong>📊 指标口径与参考单价（支持面板热改 / <code>pricing.json</code>）</strong></summary>

<br />

- **总 Token** = `input_tokens + cache_read_tokens + output_tokens`
- **新增 Token (Fresh)** = `input_tokens + output_tokens`
- **缓存命中率** = `cache_read_tokens / (input_tokens + cache_read_tokens)`

| 模型系列 | 未缓存输入 | 缓存读取 | 模型输出（含思考） |
| :--- | ---: | ---: | ---: |
| **Claude Opus 5.5** | $4.00 | $0.20 | $20.00 |
| **Gemini 4 Carbon / Argon** | $4.00 | $0.20 | $20.00 |
| **Gemini 4 Neon / Orchestrator** | $3.00 | $0.15 | $15.00 |
| **Gemini 3.1 Pro** | $2.00 | $0.20 | $12.00 |
| **Claude Sonnet 5.5** | $2.00 | $0.10 | $10.00 |
| **Gemini 4 Hydrogen** | $1.50 | $0.075 | $7.50 |
| **Gemini 3.8 Flash** | $0.75 | $0.075 | $3.75 |
| **Gemini 3.5 Flash-Lite** | $0.30 | $0.03 | $2.50 |

> 点击看板顶栏 **「定价」** 或编辑 `~/.gemini/antigravity/plugin_data/token-tracker/pricing.json` 即可热更新单价。

</details>

<details>
<summary><strong>💻 CLI 命令行与 <code>agy</code> 底部 <code>statusLine</code></strong></summary>

<br />

```bash
# 查看今日 Antigravity 消耗（支持 --days 7 / --all / --csv / --source all|codex-cli|claude-code）
node ~/.gemini/config/plugins/token-tracker/scripts/token_stats.mjs --today

# 上下文诊断、Turn-0 体检与 0-LLM 交接包
node ~/.gemini/config/plugins/token-tracker/scripts/token_stats.mjs --context
node ~/.gemini/config/plugins/token-tracker/scripts/token_stats.mjs --audit
node ~/.gemini/config/plugins/token-tracker/scripts/token_stats.mjs --handoff

# Codex 列表、批量迁移与直接派单
node ~/.gemini/config/plugins/token-tracker/scripts/token_stats.mjs --codex-list
node ~/.gemini/config/plugins/token-tracker/scripts/token_stats.mjs --codex-migrate --days 3
node ~/.gemini/config/plugins/token-tracker/scripts/token_stats.mjs --codex-exec "运行测试" --cwd .

# ~25ms 零导入 24-bit 彩色终端状态条（agy CLI）
node ~/.gemini/config/plugins/token-tracker/scripts/statusline.mjs --style pill
```

在 `~/.gemini/antigravity-cli/settings.json` 中开启 `agy` 底部常驻状态条：
```json
{
  "statusLine": {
    "type": "command",
    "command": "node ~/.gemini/config/plugins/token-tracker/scripts/statusline.mjs --style pill"
  }
}
```

</details>

<details>
<summary><strong>🏗️ 项目结构与二次开发</strong></summary>

<br />

```text
token-tracker/
├── plugin.json / hooks.json / mcp_config.json
├── rules/codex-collab.md           # 自然语言 Antigravity ↔ Codex 协同路由规则
├── mcp/
│   ├── server.mjs                  # MCP App 服务端（18 工具 + 3 个 ui:// 应用）
│   ├── bridge.mjs / inline-bridge.mjs / context-card-bridge.mjs
│   └── dist/                       # 预打包零依赖产物
├── scripts/
│   ├── token_stats.mjs             # v5 聚合统计、上下文诊断与 Codex 读取/迁移引擎
│   ├── codex_runner.mjs            # app-server / queue / exec 传输链 + Live Run 控制台
│   ├── lib/atomic-fs.mjs           # 并发安全原子写 & SemVer/数值排序
│   ├── context_hook.mjs            # 0-LLM 秒出指令 Hook
│   ├── statusline.mjs              # ~25ms 零导入终端状态条
│   └── verify_ci.mjs               # 隔离环境端到端 CI 验证套件
├── ui/                             # 全屏看板、Codex 工作台与侧栏监控模板
└── skills/                         # token-usage / context / codex-handoff 技能
```

修改源码后重新打包并跑全量 CI：
```bash
cd mcp && npm install && npm run build && cd ..
node scripts/verify_ci.mjs
```

</details>

---

<div align="center">
  <sub>MIT License · 100% 本地只读分析 · 为 Antigravity 打造</sub>
</div>
