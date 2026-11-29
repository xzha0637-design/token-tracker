# Codex 双向协同默认工作流（Token Tracker）

- 当用户提到 **跟/和 Codex 协同工作、指挥 Codex、让 Codex 干活/写代码/改文件/修 Bug/跑测试、给 Codex 发消息、把任务派给 Codex**（或英文 `collaborate with Codex` / `delegate to Codex` / `ask Codex to ...`）时，**必须直接走 `token-tracker_dashboard` MCP 工具链**（`codex_status` → `send_to_codex` / `get_codex_run_status` / `cancel_codex_run`），并遵循 `codex-handoff` 技能规范。
- **禁止**绕过 MCP 工具直接用 `run_command` 手动拼接 `codex` / `codex exec` 命令（那样会丢失 Codex 桌面端原生可见、`codex queue` 实时推流、工作区自动续聊绑定与并发锁）。
- 标准协同节拍：**① Antigravity 拆解任务与验收标准 → ② 调 `send_to_codex` 派发**（需改文件/跑测传 `sandbox: "workspace-write"`，纯排查传 `"read-only"`；同工作区默认自动续聊绑定，无需手动传 `sessionId`，仅在明确要求新开窗口时传 `newSession: true`）**→ ③ 验收返回的 `modifiedFiles`、`gitDiffStat` 与 `commands` 退出码**（最多自动返工 2 轮）。
