<div align="center">
  <img src="./assets/logo.svg" alt="Token Tracker Logo" width="76" height="76" />
  <h1>Token Tracker for Antigravity</h1>
  <p>
    <strong>Antigravity 零侵入原生驾驶舱 &amp; Codex 双向协同工作台</strong>
  </p>
  <p>
    <sub>100% 官方 Native Sidecar + MCP + Hook · 零改盘 / 零 CDP 注入 · 免 <code>npm install</code> · Apple macOS 视觉 · 0-LLM 秒出指令</sub>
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

| 📊 **Antigravity 额度与上下文监控** | 🤝 **对话窗原生 Codex 双向协同** | ⚡ **1:1 绑定与历史一键迁移** |
| :--- | :--- | :--- |
| 基于官方 **Native Sidecar** + Apple macOS HIG 磨砂界面（Worker 后台预热 + 多接口 LRU 热查 **`0.01 ms`**），自动锁定当前对话窗口，含 5h 水位、10 维上下文与缓存倒计时。 | 主战场回归 **Antigravity 对话窗**：先聊清方案，再由 Antigravity 通过 `send_to_codex` 派给已绑定的 Codex 执行并自动验收；**未绑定窗口硬门禁拦截**，绝不误触发。 | 100% 本地只读解析 `~/.codex`，支持一键直连建窗迁移、全局绑定管理视图与**双端官方对称命名**（Antigravity `[Codex #N]` ↔ Codex `[AGY #N]`，解绑自动还原）。 |

---

## 🛡️ 为什么选择 Token Tracker？（零侵入安全边界对比）

市面上不少 Antigravity 监控工具采用**改写 `app.asar`** 或**强开 `--remote-debugging-port=0` 注入主窗口 DOM** 的方案。Token Tracker 坚持 **100% 官方协议、零侵入、零账号凭证触碰**：

| 维度 | **Token Tracker (`v2.7.0`)** | 改盘 / CDP 注入类监控工具 |
| :--- | :--- | :--- |
| **宿主挂载方式** | **100% 官方 Native Sidecar + MCP + Hook** | 修改 `app.asar` 或注入宿主 Electron DOM |
| **macOS 签名 / 企业电脑安全** | **零风险**（不改客户端文件、不改系统快捷方式、不开调试端口） | 易触发 `ElectronAsarIntegrity` 拦截或本机调试端口暴露 |
| **账号凭证 / OAuth 触碰** | **零触碰**（纯本地只读日志与官方本地服务） | 部分需读取本地 OAuth / 凭证或轮询远端账号接口 |
| **常驻 Turn-0 上下文开销** | **0 常驻规则**（无 `rules/*.md`，斜杠指令 0-LLM 直出） | 视实现而定 |
| **热查与切页性能** | **`0.01 ms`**（Worker 后台预热 + 多接口 LRU + 5s Git 缓存） | 视实现而定 |
| **跨 Agent 交接与记忆总线** | **0-LLM `[P0/P1/P2]` 协议**（较原始 JSONL 省 96%+，较全量对话再省 64%；100% 保留全部用户原话 + 近 5 轮 Codex 正式回复 + 精确行号 TOC 归档外存 + 实时 Git/文件漂移检测 + AGY→Codex 规则同步） | 仅单向只读监控 |

---

## 🚀 一行安装（免 `npm install`）

### 🤖 方式一：一句话让 AI 自动安装（推荐）

直接复制下面这句话发给 **Antigravity**（或任意 AI 编程助手）：

```text
请帮我安装 Token Tracker for Antigravity 插件：运行 curl -fsSL https://raw.githubusercontent.com/xzha0637-design/token-tracker/main/install.sh | bash（Windows 请用 irm https://raw.githubusercontent.com/xzha0637-design/token-tracker/main/install.ps1 | iex），完成后告诉我如何打开面板。
```

### 💻 方式二：终端一行命令（macOS / Linux / Windows）

预打包零依赖纯 JS，开箱即用：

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

## 🧠 精细化上下文工程：为什么 Codex 迁移又准又省？

把一个长达几十轮的 Codex 对话迁到 Antigravity，最忌讳「直接倒灌几 MB 原始日志（触发 Context Rot）」或「靠模型盲目总结（丢失关键细节）」。Token Tracker 内置了一套 **0-LLM 确定性 `[P0 / P1 / P2]` 上下文交接协议**，较原始 JSONL 省 **96%+** Token，较全量对话再省 **64%**（实测 2.3M 累计消耗的 Codex 长会话首轮交接仅 **~3K Token**）：

| 分层 | Antigravity 实际看到的信息 | 工程保障 |
| :--- | :--- | :--- |
| **`[P0 必看]`（高注意力置顶）** | 会话起点 + 近期诉求轨迹（最近 3 轮）、**实时磁盘 Git 现场**（分支漂移 ⚠️ + 具体未提交文件清单）、改动/生成文件清单（含**文件级磁盘漂移提醒**）、真实构建/测试失败报错，以及**抗 `/compact` 持久化归档路径**。 | 开局即对齐客观代码现场，彻底剔除 `rg`/`grep`/`ls` 等只读探索伪报错与重复打印。 |
| **`[P1 聚焦历史]`** | **100% 保留全部用户原始 Query**（自动剥离 Codex 粘贴/截图样板壳），合并同轮工具前预告废话，完整内联**近 5 轮 Codex 正式回复**；更早回复折叠为带 **「提及代码实体标签」** 的 1 行归档 **`[Lx-Ly]`** 精准指针。 | 用户意图与中途纠偏零丢失；实体标签消除 *Unknown Unknowns*，长会话注意力高度聚焦。 |
| **`[P2 按需查阅]`** | 仅保留有效构建/测试命令（剔除 `cat >` / `python3 - <<` 写文件碎片）与原始 `.jsonl` 路径（明确 **`read_file(StartLine=L, EndLine=L+3)`** 紧邻窗口）；配合**顶部带精确行号 TOC 的 `.md` 持久化归档**。 | `/compact` 后仍可 O(1) 精准回溯任意历史轮次或原始终端报错堆栈，真正无损兜底。 |
| **结构化预热回执** | 固定输出 **6 段结构化交接简报**（需求与焦点 / 已完成 / 涉及文件 / 验证与现状 / 带护栏的已排除方案 / 当前断点）——**禁止改文件与跑命令**，仅在缺失关键事实时允许按需只读 `read_file` 查证。 | 人类 5 秒即可完成交接验收，同时在对话第一轮沉淀下抗压缩的事实锚点。 |

---

## 🤝 Antigravity ↔ Codex 双向协同工作流（对话窗优先 + 严格 1:1 门禁）

1. **官方 Native Sidecar + 自动锁窗**：右侧 `+` 面板直接由官方 `SidecarApp` + `worker_threads` 热更新驱动，原生读取 `window.sidecar.conversationId` 实时锁定当前 Antigravity 窗口，插件更新不断连。
2. **对话窗规划 → Codex 执行 → 结果回流**：
   - **未绑定窗口默认静默（代码层硬门禁）**：绝不会在普通写代码时擅自派活给 Codex；只有当你明确说「新建一个 Codex 会话来做」时才创建（自动落在当前 Antigravity 所在工作区、自动同步工作区 `.antigravityrules` / `.agents/rules/*.md` 规则）并**立刻完成 1:1 绑定**。
   - **已绑定窗口（档位 A 协同）**：日常分析、查代码、定方案在 Antigravity 内完成；进入改代码/跑测阶段，Antigravity 调 `send_to_codex`（支持 `constraints` 红线与 `acceptanceCriteria` 验收标准）派给绑定的 Codex，返回带 **`[P0 验收摘要]`**、脏工作区净改动隔离与安全回滚命令的结构化报告。
3. **双端官方对称命名 + 彻底解绑与最小编号复用**：
   - 无论迁移、手动绑定还是对话窗新建，均通过官方 API（Antigravity `ConversationService/UpdateConversation` + Codex `thread/name/set`）自动对称命名为 **`[Codex #N]` ↔ `[AGY #N]`**；解绑彻底清理残留状态并自动还原原标题，支持再次迁移且编号自动复用最小未使用正整数（`#1, #2, ...`）。
   - 点击绑定条右侧 **`管理绑定 (N) ▸`** 可一屏查看全部绑定/迁移关系、调整定期增量同步频率、查看配对或一键解绑。
4. **三层自愈传输 + 侧栏实时监视**：`codex app-server --stdio`（桌面端原生可见）→ `codex queue`（推流直连）→ `codex exec` 兜底；Antigravity 派活执行期间，右侧面板底部自动浮现实时进度条与 **`■ 停止`** 按钮。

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
