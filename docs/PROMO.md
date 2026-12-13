# 宣传素材 · Neural Abyss

> 仓库地址（发帖前确认已推送）：
> **https://github.com/dogod-dot/neural-abyss**

---

## 一句话卖点（任选）

- 每次调用大模型，信号穿过 11 层神经环，逐层点亮才吐出一个 token —— 我把那条路径实时画出来了。
- 不是加载动画，是真数据：你看到的每一颗脉冲，都对应 DSH 里真实到达的一个 token。
- 一个 WebGL2 手写渲染的深空界面，显示器和显卡终于不用只拿来跑 benchmark 了。

---

## GitHub 仓库简介（Description）

```
Real-time LLM inference visualizer: a WebGL2 deep-space neural tunnel driven by
real agent events. Standalone page, or a full-window background for DeepSeek Harness.
```

## Topics（标签）

```
llm  deepseek  visualization  webgl2  glsl  inference  ai  dsh  shader  realtime
```

---

## X / Twitter（英文，两版）

**A · 短**

> Every token your LLM emits is a signal crossing 11 layers.
> I made that path visible — real-time, not a loading spinner.
>
> WebGL2, hand-written, zero dependencies. Works standalone or as a full-window
> background for DeepSeek Harness.
>
> github.com/dogod-dot/neural-abyss

**B · 带钩子**

> Your GPU is idle while the model thinks. Mine isn't.
>
> 11 neural rings · 2.3k fibers · 583 neurons · pulses driven by real token events.
> Double-click `web/index.html` — no install, no server. Or plug it into DSH and
> your whole IDE becomes deep space.
>
> github.com/dogod-dot/neural-abyss

---

## 小红书 / 微博（中文）

> 把大模型的"思考过程"画出来，是什么样子？
>
> 每次调用模型，信号都从嵌入层出发，穿过注意力和专家门控，一层层点亮，抵达最后一个节点才算吐出**一个 token**。我把这条路径做成了实时渲染：11 层神经环排成一条推理隧道，2.3k 条神经纤维、583 个神经元、上千颗行进中的脉冲彗星。
>
> 关键是——**它不是循环播放的动画**。你看到的每一颗脉冲，都对应真实到达的一个 token；右边那些 tok/s、TTFT、缓存命中的数字，全部来自真实调用记录。
>
> 两种玩法：
> ① 双击 `index.html` 直接看（不用装任何东西）
> ② 装进 DeepSeek Harness，整个界面（含左侧任务栏）变成深空背景，用模型时背景跟着亮
>
> 纯手写 WebGL2，零依赖，MIT。搜 `neural-abyss` 就能找到 🚀

---

## V2EX / 少数派 风格（长一点）

**标题备选**
- [分享] 把 LLM 的推理过程做成实时可视化：11 层神经环 + 真 token 驱动
- [开源] Neural Abyss —— 一个手写 WebGL2 的推理脉冲可视化

**正文**

最近把自己做的一个可视化整理干净了，开源出来。

**它是什么**
一条"推理隧道"：11 个神经环沿轴排开，中间是 583 个神经元和 2.3k 条纤维，脉冲在纤维上跑、逐层点亮、命中顶层时打一发冲击波。画面全部手写 WebGL2（没有 three.js），零运行时依赖。

**为什么不是又一个加载动画**
它接的是真实事件流：每个 token 的到达时间、usage、tok/s、TTFT 都是真的。没有调用时只有 45fps 的底噪呼吸；一有调用，信号从底层往上蹿。

**两种用法**
1. 下载仓库，双击 `web/index.html` —— 立刻进入 DEMO，不用服务、不用联网。
2. 装成 DeepSeek Harness 的背景：跑一下 `install/一键安装.ps1`，重启 DSH，整个窗口（含左侧栏）变成深空，面板全透明，右下角一个 `Neural BG` 按钮随时切回原样。

**实现上踩到的坑（有兴趣可以看代码）**
- 背景层是负 z-index 插在应用根容器里的，宿主必须成为堆叠上下文，否则画布会掉到页面底色后面（我在这上面栽了三次）
- 界面透明化靠覆盖一组 `--dsw-alias-bg-*` / `--dsw-specific-*` token 实现，卸载即还原
- 事件中枢内置在宿主插件里（SSE，端口 7788 起自动回退），所以不需要任何人手动起服务

**性能**：RTX 4060 / 1080p，独立页 165fps；背景模式默认 60fps、0.8× 内部分辨率，另有画质档可调。

**诚实的部分**：层名、环的形状是艺术化示意，不是真实网络结构；`conf / layerFlash / topk` 是派生值（DSH 不暴露 logprob 和门控），事件里都带 `derived` 标记。

MIT，随便改。有问题/想要别的配色可以开 issue。

---

## Reddit r/LocalLLaMA（英文）

> **I visualized what an LLM actually does between "send" and the first token**
>
> 11 layer rings, 2.3k fibers, 583 neurons, pulses traveling along them — driven by
> real per-token events, not a canned animation. Hand-written WebGL2, no three.js,
> no dependencies.
>
> Two ways to use it:
> - double-click `web/index.html` → instant demo, no server
> - install the plugin → it becomes the full-window background of DeepSeek Harness
>   (sidebar included), and lights up on every model call
>
> Honest notes: the layer names and ring shapes are artistic; `conf/layerFlash/topk`
> are derived values (DSH doesn't expose logprobs or MoE gating) and are flagged as
> `derived` in the event stream. Everything else — call counts, tokens, tok/s, TTFT —
> is real.
>
> MIT. Feedback welcome.

---

## 发布清单（发之前对一遍）

- [ ] 仓库已 push，README 首屏能看到 GIF/截图
- [ ] `NeuralAbyss-DSH-1.12.0.zip` 在 Releases 里也传一份
- [ ] 首条 issue 当"已知问题"用（配色、端口占用等）
- [ ] 发帖时主图用 `docs/hero.png`，第二张用 `docs/in-dsh.png`
