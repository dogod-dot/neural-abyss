# 神经脉冲实况钩子

把 DSH **每一次真实的模型调用**变成一条事件流，POST 到 NEURAL ABYSS 桥接服务
（默认 `http://127.0.0.1:7788/ingest`），供 `neural-live/` 的神经节点页面实时渲染。

本插件只观察，不干预：不修改请求、不修改消息、不写会话日志、不改动 DSH 安装目录。

## 事件从哪来

| 事实 | 来源 |
|---|---|
| 一次调用开始 / 结束 | `agent/assistant-stream` 的 `start` / `end` 帧（emit，进程内） |
| 逐 token 文本 | 同上的 `chunk` 帧，`chunk.type === 'text-delta'` |
| 思考 token | `chunk.type === 'reasoning-delta'` |
| 工具参数 token | `chunk.type === 'tool-call-delta'` |
| 用量（输入/缓存/输出） | `chunk.type === 'usage'`，即 `TokenUsage` |
| provider / model | `agent.model.current()`，退到 `agent.options` |
| session / project | `agent.session.id`、`agent.session.cwd` 的目录名 |
| 辅助调用（生成标题、压缩摘要） | 可选：`llm/stream` 瀑布，只对带 `purpose` 的请求生效 |

DSH 不暴露 logprob、层激活、MoE 门控权重，所以 `conf` / `layerFlash` / `topk`
是**派生值**（确定性伪值，用来让画面有东西可动）。带这些字段的事件里
`derived: ["conf","layerFlash","topk"]` 明说它们是派生的，消费方可以忽略。

## 配置

`cordis.patch.yml` 里的 `config`（都可省略）：

```yaml
url: http://127.0.0.1:7788/ingest   # 桥接地址；给空串则只写 logFile
enabled: true                       # false = 完全不挂监听
observeAuxiliaryLlmCalls: true      # 是否上报带 purpose 的辅助调用
logFile: null                       # 给路径则把每条事件镜像成 JSONL
pingEveryMs: 15000                  # SSE 页面的心跳；0 关闭
```

## 发出的 JSON

```jsonc
{"v":1,"type":"call.start","t":1797094326664,"model":"deepseek-v4-1-flash-261017",
 "provider":"deepseek1","session":"session-1857bc17-…","project":"default-workspace",
 "turn":1,"step":1,"attemptId":"…","source":"agent","phase":"prompt",
 "promptTokens":0,"cachedTokens":0}

{"v":1,"type":"token","t":1797094336427,"session":"…","attemptId":"…","text":"I'll start",
 "kind":"text","i":0,"phase":"emit","conf":1,
 "layerFlash":[1,0.955,…16 个…],"topk":[{"expert":2,"w":0.406},…],
 "derived":["conf","layerFlash","topk"]}

{"v":1,"type":"call.usage","t":…,"session":"…","attemptId":"…",
 "inputTokens":33793,"cachedTokens":6272,"outputTokens":129,"totalTokens":40194}

{"v":1,"type":"call.end","t":…,"session":"…","model":"…","provider":"…","project":"…",
 "attemptId":"…","outTokens":129,"tps":231.2,"ttftMs":9763,"elapsedMs":10321,
 "promptTokens":33793,"cachedTokens":6272,"totalTokens":40194,"reason":{"kind":"tool-calls"}}

{"v":1,"type":"ping","t":…}
```

`call.start` / `token` / `call.end` / `ping` 是 CONTRACT.md 的四个类型；
`call.usage` 与 `call.end` 上的 `promptTokens` / `cachedTokens` / `totalTokens`
是**超集字段**（契约里 `call.start` 要求 prompt 数，但流式协议只在末尾给 usage），
消费方不认识就忽略。

## 安装

见仓库根 `neural-live/bridge/README-bridge.md`。
