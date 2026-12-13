# 神经脉冲实况钩子

把 DSH 每一次**真实的**模型调用（开始 / 逐 token / 用量 / 结束）推送到
NEURAL ABYSS 桥接服务 `http://127.0.0.1:7788/ingest`。

## 它做什么

- 监听 Host 事件 `agent/assistant-stream`（`emit` 模式，agent 作用域）。
  每一次模型尝试都会发出 `start` → `chunk`* → `end` 帧；`chunk` 里就是
  `dsh-llm` 的原生 `StreamChunk`：`text-delta`、`reasoning-delta`、
  `tool-call-delta`、`usage`、`finish`。这就是**逐 token 的真实来源**。
- 可选监听 `llm/stream` 瀑布，只对带 `purpose` 的请求（生成会话标题、压缩摘要
  这类辅助调用）发事件 —— 它们不产生 agent 帧，所以不会被计两次。
- 每个事件 POST 到桥接服务。桥接服务没起来时静默失败，60 秒最多告警一次，
  永不阻塞模型调用。

## 局限（都是真实边界，不是实现偷懒）

- DSH 不提供 logprob、层激活、MoE 门控权重。事件里的 `conf` / `layerFlash` /
  `topk` 是**确定性派生值**（由 token 文本与序号哈希得出），并带
  `derived: ["conf","layerFlash","topk"]` 标记。真实的量是：token 文本、token
  种类、顺序、时间戳、usage。
- `promptTokens` 在 `call.start` 时为 0：流式协议只在末尾给 usage。真实值出现在
  `call.usage` 事件与 `call.end` 的 `promptTokens` / `cachedTokens` 上。
- 子智能体的模型调用同样会上报（它们的 session id 不同），这是有意的。

## 配置项

见 `README.md`。默认值写在 `cordis.patch.yml`。

## 事件协议

见 `README.md` 的“发出的 JSON”，以及 `../../CONTRACT.md` 的 B 节。
