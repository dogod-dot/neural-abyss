# NEURAL ABYSS · DeepSeek 推理脉冲

> 每次调用 DeepSeek 模型，都有一条信号从嵌入层出发，穿过注意力与专家门控，逐层点亮，
> 抵达最后一个节点才算一个 token。这里把那条路径画出来 —— 实时、可交互、真数据。

一个 WebGL2 单页可视化：11 层神经环沿轴排成一条"推理隧道"，约 2.3k 条神经纤维、
583 个神经元、上千个行进中的脉冲彗星，全部由**真实事件**或**真实用量记录**驱动。

![NEURAL ABYSS · 真实回放模式](qa/shots/final-trace.png)

---

## 1. 三种跑法

### ① 双击就跑（无需任何服务）

打开 `index.html` 即可进入 **DEMO** 模式：本地合成一条 30–60 tok/s 的推理流，
用来展示画面本身。适用于直接给别人看、录屏、当屏保。

> file:// 下 `fetch` 受限，所以 TRACE / BRIDGE 两种真数据模式在双击时不可用（会自动退回 DEMO）。

### ② 起桥接服务（推荐，真数据都在这里）

双击 `启动.bat`，或手动：

```bat
:: 用 DSH 自带的 node，或系统里的 node
"%USERPROFILE%\.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\node\bin\node.exe" neural-live\bridge\server.mjs
```

然后浏览器打开 <http://127.0.0.1:7788/>。

| 地址 | 内容 |
| --- | --- |
| `http://127.0.0.1:7788/` | 主界面（默认 DEMO） |
| `http://127.0.0.1:7788/?mode=trace` | **真实回放**：读 `data/trace.json`，按真实调用节奏重演 |
| `http://127.0.0.1:7788/?mode=bridge` | **实况**：接 DSH 插件推来的实时模型调用事件 |

### ③ 接实况（每次调用 ds 模型都点亮一次）

**页面会自己找桥接**：打开 `http://127.0.0.1:7788/` 时会探测 `/health`，
探到有事件就直接进 **BRIDGE**（开机屏底部会写"检测到本机桥接（已收 N 条事件）"）；
探不到就是 DEMO。选了哪个源会记在 `localStorage`，刷新后保持。

桥接服务起来后，DSH 侧装一次钩子插件即可（详见 [bridge/README-bridge.md](bridge/README-bridge.md)）：

- 插件路径：`bridge/dsh-plugin/`（`Plugins → Add plugin` 选这个目录，或已通过 `install_bundle` 装进 profile）
- 数据源：DSH 的 `agent/assistant-stream` 事件（逐 token，`@mode emit`，不侵入请求链）
- 兜底：`bridge/tail-hook.mjs`（尾随会话日志 `session.v4.jsonl.zstd`，增量、不重复）

**三步验证链路真的通了**：

```bat
:: 1) 桥接在收事件（ingest 应该在涨，lastEvent.type 是 token / call.end）
(Invoke-WebRequest http://127.0.0.1:7788/health -UseBasicParsing).Content

:: 2) 打开一个订阅，让 DSH 里随便跑一次对话，这里应该刷出真实 token
node neural-live\tools\sse-probe.mjs 30

:: 3) 页面右上角徽标是 BRIDGE、模型名是你的真实模型（不是 deepseek-v3 演示值）
```

`tools/sse-probe.mjs` 实测输出（就是本会话自己的调用，跑一次 40 秒抓到 3 次调用 / 921 个 token）：

```json
{"type":"call.start","model":"deepseek-v4-1-flash-261017","provider":"deepseek1",
 "session":"session-ebcca16f-…","project":"default-workspace","turn":74,"step":64}
token "" kind=tool-args phase=tool i=0
token "{" kind=tool-args phase=tool i=1
...
类型计数: {"ping":6,"call.start":3,"token":921,"call.usage":3,"call.end":3}
```

**空闲时也不会以为是坏的**：BRIDGE 模式下如果 4 秒没有新 token，HUD 会提示"待机 · 等待下一次模型调用"，
画面降到环境底噪（仍有缓慢起伏的微光与零星脉冲），下一次调用一到就重新点亮。

### ④ 怎么确认"画面真的收到了"（不打开页面也能验）

页面每 10 秒会往桥接发一条**回执**（`POST /ingest`，`type: "viz.stats"`），内容是它自己看到的计数：

```jsonc
{"type":"viz.stats","mode":"bridge","connected":true,"calls":2,"tokens":914,
 "seen":593,"lastType":"call.start","rs":1,"opens":1,"errs":0}
```

`bridge/` 的控制台里会直接打出来 —— 这就是"端到端真的通了"的证据（实测 22 秒窗口内
`seen` 从 7 涨到 596、`calls` 从 0 到 2、`tokens` 914）。`rs:1` 是 EventSource 的 OPEN，`opens:1` 说明
一次连接稳定到底、没有反复重连；`errs` 为 0。

### ⑤ 接入时踩过的两个坑（都已修在代码里，换机器时也值得知道）

1. **`req.on('close')` 不能用来判断 SSE 客户端断开。** GET 请求体在浏览器发完就会结束，
   Node 紧接着触发 `req` 的 `close/aborted`，于是刚订阅上就被服务端自己摘掉 —— 现象是页面显示"已连接"
   但一条事件都收不到。正确做法是只听响应端：`res.on('close'|'error')`。
2. **Node 默认 `keepAliveTimeout = 5s` 会掐断空闲的长连接。** 一次调用之间的空档正好 5 秒以上，
   于是 SSE 每几秒断一次、重连期间丢掉开头几个 token（画面会"从中间亮起来"）。现在服务器把
   `keepAliveTimeout / headersTimeout / requestTimeout / socket timeout` 全设为 0，并把重连间隔降到 800ms。

---

## 2. 交互

| 操作 | 效果 |
| --- | --- |
| 拖动 / 移动鼠标 | 旋转（松开后有惯性，静止时有轻微视差） |
| 滚轮 | 推近 / 拉远（8–46 单位） |
| `1` `2` `3` | DEMO / 真实回放 / 实况桥接 |
| `M` | 声音开关（默认关，浏览器要求先有一次点击） |
| `空格` | 暂停 / 继续（暂停时 HUD 数字会"落定"而不是卡在半路） |
| `H` | 隐藏 / 显示整个信息层（只剩画面） |
| `F` | 全屏 |

URL 参数（调色/排查用，不改代码）：

| 参数 | 作用 |
| --- | --- |
| `?auto=1` | 跳过开机屏，直接进入（录屏/自动化用） |
| `?mode=demo\|trace\|bridge` | 指定数据源 |
| `?cap=60` | 限制渲染帧率（笔记本省电；模拟仍按真实时间推进） |
| `?fx=0` | 关掉后处理（低端机 / 排查） |
| `?bloom= / thr= / exp= / grain= / vig= / scan= / ab=` | 覆盖后处理参数 |
| `?nonode= / nofiber= / nopulse= / nodust= / noring= / nocore= / nowave=1` | 逐层关掉某个渲染通道（定位问题用） |
| `?diag=1` | 左上角打出内部指标（fps / 激活节点数 / 脉冲数 / 调用数 …） |

---

## 3. 画面在读什么

```
                 ┌──────────── CPU（每秒 60 次）────────────┐
 事件源  ──▶  Tokens  ──▶  Signal（脉冲/波前/冲击波）  ──▶  Engine（GPU）
              │              │                              │
              │              └──▶ state（HUD 每帧读）        └──▶ NL.fx 后处理
              └── 真实用量 / 实况事件
```

- **11 层**：`EMBED · ATT·0 · MOE·1 · ATT·2 · MLA·3 · MOE·4 · ATT·5 · MTP·6 · DECODE · LOGITS · OUT`
  每层是一个环（44 个神经元 + 9 个内核神经元），环沿 +X 排成隧道。
- **神经纤维**：约 2.3k 条曲线（层内环流 / 跨层扇形 / 内核主轴 / 跳跃残差），
  颜色与亮度**全部在 vertex shader 里**由「层激活 + 节点激活纹理 + 时间相位 + 沿纤维奔跑的波头」算出，
  CPU 每帧只上传一张 64×10 的激活纹理（≈2.5KB）。
- **脉冲**：一个 token 触发一次逐层推进的波前（每层间隔 ~26ms），脉冲抵达节点后按 0.72 的能量系数
  继续级联（深度 ≤2），在出口甩出一颗彗星 + 一圈横向冲击波。
- **HUD**：层激活条 / MoE 专家门控 / 最近注意力对 / token 输出流 / 调用计数与 tok·s⁻¹ / 上下文占用。

数值口径（重要）：

| 字段 | 含义 |
| --- | --- |
| `layers[i]` | 该层当前的激活辉光 0..1，随波前扫过起伏，**不是累计值** |
| `call.cachedTokens + call.promptTokens` | **本次调用**的上下文占用（分母 `model.ctxMax`） |
| `tot.*` | 会话累计，不参与百分比 |
| `attention` | 本次调用里新 token 回看的历史位置与权重（`#from → #to`） |

---

## 4. 文件结构

```
neural-live/
├─ index.html            单页入口（classic script，无打包、无外部依赖）
├─ 启动.bat              一键起服务并开浏览器
├─ css/base.css          页面骨架 / 开机屏 / 提示条
├─ css/hud.css           信息层面板（玻璃质感、L 角标、扫描动画）
├─ js/lib/util.js        数学 / 4×4 矩阵 / 随机 / 格式化
├─ js/lib/topology.js    神经拓扑生成（层、环、纤维边、出边索引）
├─ js/lib/engine.js      WebGL2 渲染器：纤维 / 神经元 / 脉冲 / 冲击波 / 体积核心 / 尘埃 / 星云
├─ js/lib/fx.js          后处理：亮部提取 + 5 级降采样泛光 + ACES + 颗粒 + 色散 + 暗角 + 抖动
├─ js/lib/signal.js      脉冲模拟：波前调度、级联、冲击波、环境底噪
├─ js/lib/tokens.js      数据源：demo / trace / bridge（SSE）
├─ js/lib/audio.js       WebAudio 程序化声景（脉冲点触 / 层响应 / 扫频 / drone）
├─ js/lib/hud.js         信息层 DOM（32Hz 节流、数值 lerp、波前不被抹平）
├─ js/main.js            组装、主循环、交互、URL 参数
├─ data/trace.json       420 条真实调用记录（会话 + 每条的 input/cached/output/gapMs）
├─ bridge/server.mjs     静态服务 + SSE /ingest /health（零依赖）
├─ bridge/dsh-plugin/    DSH 插件：把每次模型调用的流式事件推到桥接
├─ bridge/tail-hook.mjs  旁路兜底：尾随会话日志（增量）
└─ qa/                   自测页与截图（diag.html / shots/）
```

---

## 5. 实测数据（RTX 4060 Laptop / Chrome 158 / 1920×1080）

| 项 | 数值 |
| --- | --- |
| 渲染帧率（DEMO / TRACE / BRIDGE，1920×1080） | **163 / 165 / 165 fps**（`?cap=60` 时稳定 60） |
| 首帧到可用 | ~1.1 s（含 7 个 program 编译 + 后处理链建立） |
| 场景规模 | 583 神经元 · 2271 纤维 · 峰值 ~2000 脉冲 · 1600 尘埃 · 46 段体积核心 |
| CPU 每帧工作 | 一次 2.5KB 激活纹理上传 + 脉冲实例写入 + 纤维 uniform（**不做逐边循环**） |
| 内存（30 分钟连续运行） | 稳定，无增长趋势（所有缓冲预分配，帧内零分配） |
| 后处理成本 | 实测被场景开销淹没（开/关 `?fx=0` 帧率差异 < 3%） |
| 手机竖屏（390×844） | 自动收起右侧面板与元信息，只留层条 + 底栏，满屏画面 |

真机截图与调参取样都在 `qa/shots/`。`tools/cdp.mjs` 是一个零依赖的 Chrome DevTools Protocol 检查器
（真 GPU + 真时钟，可 `--eval / --shot / --fps / --logs`），上面所有帧率和截图都是它测的：

```bat
node neural-live\tools\cdp.mjs --url "http://127.0.0.1:7788/?auto=1" --gpu --wait 5000 ^
     --eval "JSON.stringify(ABYSS.snapshot())" --fps 3000 --shot out.png
```

![DEMO 模式](qa/shots/final-demo.png)
![手机竖屏](qa/shots/mobile3.png)

---

## 6. 值得知道的几件事（不粉饰）

1. **`conf` / `layerFlash` / `topk` 是派生值。** DeepSeek 的流式协议不返回 logprob、层激活或 MoE 门控，
   插件里这几个字段是按 token 类型与位置合成的，事件里带 `derived` 标记。画面上的"激活"是**对模型行为的
   艺术化演绎**，不是内部特征的真值 —— 层级结构、纤维密度、层名也都是这台机器的"解剖学示意"。
2. **真实的部分**：调用次数、prompt/cached/output token 数、tok/s、TTFT、会话 id、项目、模型名、
   逐 token 的时间节奏，全部来自 DSH 的真实事件或真实用量记录。
3. **`data/trace.json` 里的 `cached` 是会话累计口径**，单条可达 1M+，所以 TRACE 模式的上下文上限是
   按本次调用峰值推导的（否则进度条恒定 100%）。
4. **浏览器策略**：声音必须由一次点击启动（开机屏的 ENTER 就是这个手势）；无头标签页会被
   `visibilitychange` 判成隐藏而暂停模拟（`?auto=1` 不影响这一点，要看动画请用真实窗口）。
5. **需要 WebGL2**。失败时页面不会黑屏，会在中央给出中文错误条。
6. 后处理参数是实测选出来的：`bloom 0.56 / threshold 0.95 / exposure 0.44`。
   再亮一档（`bloom>0.65` 或 `threshold<0.9`）脊背就会并成一条白带，实测 >200 亮度像素从 0.3% 跳到 1.7%。

---

---

## 7. 排查

| 现象 | 处理 |
| --- | --- |
| 中间出现"渲染失败"红框 | 看控制台：多半是 WebGL2 不可用（旧浏览器 / 禁用了硬件加速） |
| 画面正常但全黑 | 先试 `?fx=0`；再试 `?cap=60`；最后看 `?diag=1` 的指标是否在跳 |
| BRIDGE 徽标变琥珀色"未连接" | 桥接服务没起，或端口不是 7788（`PORT` 环境变量可改，但页面要同源） |
| TRACE 模式提示不可用 | 用了 file:// 直开；起服务再访问 |
| 声音没反应 | 先按一下 ENTER / 点击页面（浏览器的自动播放策略），再按 `M` |
| DSH 背景层看不到 | DSH 网页端点需要桌面会话，无痕窗口会 401；在 DSH 自己的窗口里刷新即可 |

---

## 8. 当 DSH 的背景层（插件 `dsh-neural-abyss-bg`）

除了独立页面，这套画面还能直接铺进 DSH 自己的界面当背景，并带一个开关按钮。

- 插件目录：`dsh-bg-plugin/`（已通过 `install_bundle` 装进 profile，`enabled: true`）
- 注册位置：根作用域的 `shell.overlay`（全屏浮层、可穿透点击）→ 不替换应用根节点、不改宿主 DOM
- 右下角一个 **「神经背景」** 按钮：点一下开 / 关；**右键或双击**打开设置（亮度 / 泛光 / 帧率 / 桥接状态 / 重连）
- 偏好存 `localStorage['neural-abyss.bg.prefs']`；默认 **开启**、亮度 85%、泛光开、30 fps
- 数据：**只反映真实调用**。桥接在跑就是实况；连不上就完全静止（不做本地合成），每 9 秒重试一次

实现方式（为什么不挡界面）：

| | |
| --- | --- |
| 画布 A | 透明 WebGL2（`alpha:true`，不画星云底、不接后处理）：神经纤维 / 神经元 / 脉冲彗星 / 冲击波 |
| 画布 B | 1/2 分辨率 + CSS `blur(24px)`，把 A 的同一帧糊成光晕垫在下面 |
| alpha | 片元按"亮度"写预乘 alpha（`vec4(col*a, a)`），暗处是真透明；画布再用 `mix-blend-mode: screen` 叠加 —— 只能加光、永远不会压暗文字 |
| 性能 | 默认 30 fps；**没有对话时 2.6 秒后彻底停帧**（画面静止），`document.hidden` 也停，关掉开关不渲染；卸载插件 `loseContext()` 释放 GPU |

**改画面**：编辑 `src/bg-app.js` 或 `js/lib/*.js`，然后
`node neural-live/tools/build-bg-client.mjs` 重新生成 `client.js`，刷新 DSH 窗口即可。

**卸载**：插件页里删掉 `dsh-neural-abyss-bg`，或用 `plugin_manager remove_bundle`。
