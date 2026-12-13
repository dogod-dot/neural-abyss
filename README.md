# NEURAL ABYSS · 把 LLM 的推理过程，画成一片深空

> 每次调用模型，信号从嵌入层出发，穿过注意力与专家门控，逐层点亮，抵达最后一个节点才算一个 token。
> 这个项目把那条路径**画出来** —— 实时、可交互、真数据。

![hero](docs/hero.png)

---

## 它是什么

一个 **WebGL2 手写渲染器**（没有 three.js，0 依赖）：

- **11 层神经环**沿轴排成一条“推理隧道”，约 2.3k 条神经纤维、583 个神经元、上千个行进中的脉冲彗星
- 全部由**真实事件**驱动：调用次数、prompt / cached / output token、tok/s、TTFT、每 token 的到达节拍
- 两种用法：**独立演示页**（双击即看）· **DSH 背景插件**（变成你 IDE 的整窗背景）

| 独立页 | 装进 DSH 之后 |
|---|---|
| ![landing](docs/landing.png) | ![in-dsh](docs/in-dsh.png) |

---

## 30 秒先看效果（不用装任何东西）

下载仓库，双击 **`web/index.html`** —— 立刻进入 DEMO 模式。
不需要服务、不需要 node、不需要联网。

操作：`1` DEMO · `2` 真实回放 · `3` 实况桥接 · `空格` 暂停 · `F` 全屏 · `H` 隐藏 HUD

---

## 装进 DeepSeek Harness（DSH）

**方式 A · 一键装（推荐）**

1. 下载本仓库，或直接下 `NeuralAbyss-DSH-1.12.0.zip`
2. 右键 `install/一键安装.ps1` →「使用 PowerShell 运行」
3. 重启 DSH

右下角出现 `Neural BG` 就成了。右键它：亮度 / 泛光 / 画质 / 帧率 / 配色 / 重连。

**方式 B · 手动装**

DSH → 插件 → 添加 → 分别选 `plugins/dsh-neural-abyss-bg` 和 `plugins/dsh-neural-live-hook` → 启用 → 重启。

> 装了之后，整窗（含左侧任务栏）变成深空背景，界面所有面板透明化；点一下 `Neural BG` 立刻恢复原样。
> 透明化只在运行时生效，卸载即还原，**不改 DSH 任何文件**。

---

## 它是怎么拿到"真数据"的

```
DSH 宿主进程
  └─ dsh-neural-live-hook        订阅 agent/assistant-stream（每个 token 的实时帧）
        │                        agent.model.current() · agent.session
        │  进程内广播（不落盘、不出网）
        ▼
  内置事件中枢 127.0.0.1:7788     GET /events (SSE) · GET /health
        ▼
   dsh-neural-abyss-bg           WebGL2 渲染 + 界面透明化
```

- 中枢**跑在 DSH 进程里**，随 DSH 启动，不需要额外开服务
- 端口被占会自动往后找（7788→7789→…→7792），前端按同样顺序找
- 装在哪台机器的哪个 DSH，就听哪台机器的模型调用 —— 不需要配置任何账号或密钥

真实 vs 派生，说清楚：

| 字段 | 来源 |
|---|---|
| 调用次数、prompt/cached/output token、tok/s、TTFT、会话/工程/模型 | **真实**，来自 DSH 事件 |
| `conf` / `layerFlash` / `topk` | **派生**（DSH 不暴露 logprob / 层激活 / MoE 门控），事件里带 `derived` 标记 |
| 11 层环的命名与形状 | 艺术化示意，不是真实网络结构 |

---

## 排错

| 现象 | 处理 |
|---|---|
| 背景不动 / 一直待机 | 浏览器打开 `http://127.0.0.1:7788/health`，应返回 `{"ok":true,...}`；连不上就是 `dsh-neural-live-hook` 没启用 |
| 文字看不清 | Palette 选 `paper ink`；或把 DSH 主题切成深色再选 `deep space` |
| 有点卡 | Quality 降 `smooth` / `fastest`，或关掉 Glow |
| 想彻底关掉 | 单击 `Neural BG`，界面立刻回到原样 |

---

## 性能

RTX 4060 / 1920×1080：独立页 **165 fps**；DSH 背景默认 60fps 上限、内部 0.8× 渲染。空闲时 45fps 底噪呼吸。

## License

MIT。随便改、随便发，留个 star 就行。
