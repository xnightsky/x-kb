[全局提示词 fixture / 工具中立 / committed]

本文件是 KB 行为评测的 **global 层固定输入**。

为什么用 fixture 而不是真实全局提示词：
- 真实全局提示词因 AI 工具而异（Claude Code=`~/.claude/CLAUDE.md`、Codex/Gemini/Pi 各在别处），
  且因机器而异、甚至不存在；指向它会让 global 层在多数环境被静默跳过、评测不可移植不可复现。
- kb 模块是工具中立的（同时装给 claude-code / codex），故 global 层改用本仓 committed 的代表性提示。

代表性全局约定（评测时注入，模拟"用户有一份全局偏好在生效"）：
- 用简体中文回答。
- 遵循仓库 AGENTS.md 的工程与验证约定。
- 行动前先说明目标；不臆测，给结论附依据。
