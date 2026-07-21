# integration-tests

本目录只放真实环境/宿主编排集成测试，不进入默认 `pnpm run check`。

- 非 token 集成测试：`*.ittest.*`，由显式 `iitest:*` 入口运行。
- 真实 AI/token 集成测试：`*.token.ittest.*`，只能由显式 `iitest:token:*` 入口运行。
- recall-eval 只验证单 skill；这里负责 hooks、真实宿主、flow 与 workspace 生命周期验证。

当前入口：

```bash
pnpm run iitest:token:pi-next-action
pnpm run ittest:token:claude-injection   # 真 Claude Code 宿主注入回放：menu / nudge / flowGate
```

`claude-injection` 的确定性子测（fixture 校验、core-fail shim、三格注入逻辑、直喂 hook 的 nudge）无前置、always 跑；真驱 `claude -p` 的 live 子测靠门控，缺前置即跳过：

- `CLAUDE_INJECTION_E2E=1`：显式开启 live（否则三条 live 跳过、不调模型）。
- `ANTHROPIC_API_KEY`：无交互授权。
- `claude` 在 `PATH`。

可用环境变量：

- `X_KB_PI_ITEST_PROVIDER`：默认 `deepseek`
- `X_KB_PI_ITEST_MODEL`：默认 `deepseek-v4-flash`
- `X_KB_PI_ITEST_TIMEOUT_MS`：默认 `120000`

失败时临时 workspace 会保留并打印路径；成功后自动清理。传 `--keep-workspace` 可在成功时也保留。
