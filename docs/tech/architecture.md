---
type: Architecture
title: 架构
description: yoyo 按层组织，依赖只朝一个方向；上下文交给 ctx，桌宠只走 dsh-pet 的官方 HTTP 接口。
resource: src/app/container.ts
tags: [architecture, ctx, dsh-pet]
generated: { by: okf-docs-organizer/v0.2, at: 2026-10-23T13:00:00Z }
status: stable
sources:
  - id: container
    resource: src/app/container.ts
    title: 组装根
  - id: ports
    resource: src/ports/index.ts
    title: 端口
  - id: context
    resource: src/brain/context.ts
    title: 上下文接线
  - id: compose
    resource: src/brain/compose.ts
    title: 一轮的请求
  - id: agents
    resource: src/brain/agents.ts
    title: agent 配置
  - id: enhance
    resource: src/brain/enhance.ts
    title: 语音后处理
  - id: harness
    resource: src/brain/harness.ts
    title: Harness
  - id: mcp
    resource: src/brain/mcp.ts
    title: MCP 接线
  - id: permit
    resource: src/brain/mcp-permissions.ts
    title: MCP 工具的开关
  - id: questions
    resource: src/brain/mcp-questions.ts
    title: MCP 服务器中途的提问
  - id: logins
    resource: src/brain/mcp-logins.ts
    title: MCP 登录的令牌
  - id: keychain
    resource: src/adapters/platform/keychain.ts
    title: 钥匙串
  - id: asked
    resource: src/features/approvals/questions.ts
    title: 要主人填的项
  - id: sandbox
    resource: src/brain/sandbox.ts
    title: MCP 沙箱
  - id: backup
    resource: src/app/backup.ts
    title: 备份和换机
  - id: channel
    resource: src/brain/channel.ts
    title: 对话渠道
  - id: memory
    resource: src/brain/memory.ts
    title: 记忆接线
  - id: pacer
    resource: src/brain/pace.ts
    title: 碎碎念间隔
  - id: orchestrator
    resource: src/runtime/orchestrator.ts
    title: 编排器
  - id: director
    resource: src/runtime/director.ts
    title: 导演
  - id: daemon
    resource: src/runtime/daemon.ts
    title: 常驻循环
  - id: client
    resource: packages/dsh-pet/src/client.ts
    title: dsh-pet 客户端
  - id: pet
    resource: src/pet.ts
    title: 桌宠入口
  - id: supervisor
    resource: src/app/supervisor.ts
    title: 换配置
  - id: patch
    resource: patches/dsh-pet@0.3.8.patch
    title: dsh-pet 补丁
---

# 分层

依赖只朝一个方向：`kernel` ← `ports` ← `features` / `brain` / `adapters` ← `runtime` ← `cli` / `app/container` ← 入口。箭头指向被依赖的一层。

```mermaid
flowchart TB
  entry["入口<br/>bin/yoyo.js、src/main.ts"] --> cli
  entry --> container["app/container"]
  cli --> container
  cli --> runtime
  container --> web["web<br/>管理页"]
  web --> runtime
  container --> runtime["runtime<br/>编排器、导演、常驻循环"]
  runtime --> features
  runtime --> brain
  runtime --> adapters["adapters、storage"]
  brain --> features
  features --> ports
  brain --> ports
  adapters --> ports
  ports --> kernel
```

* `features` 和 `brain` 只依赖端口接口，不依赖 `adapters`。`brain` 可以用 `features` 里的纯逻辑，例如粘贴板最近一条、加日程、查天气。
* `adapters` 和 `storage` 不依赖 `features`、`brain`、`runtime`。
* `app/config.ts`、`app/paths.ts`、`app/log.ts`、`app/settings.ts` 是共享的叶子模块，只依赖 zod、Node 和端口类型，哪一层都可以引用。`app/container.ts` 是组装根，在最上层。
* `cli` 和组装根可以直接用下面任何一层。
* `packages/dsh-pet` 不依赖 yoyo 的任何东西。

`features`、`brain`、编排器、导演和常驻循环只认端口。换平台、换服务商、写测试替身，都只需要另给一份实现，在组装根里挑。按键助手也由组装根给：常驻循环只调 `startHotkey()`，只有 macOS 且 `hotkey.enabled` 时才真的起；`YOYO_HOTKEY` 给了编好的（安装包里带的）就直接用，否则第一次启动时用 `swiftc` 编到数据目录。[^ports] [^container]

# 目录

| 目录 | 内容 |
| --- | --- |
| `src/kernel` | 领域类型（`types.ts`）和纯函数：语气、时间、碎碎念让路、碎碎念间隔的档位和挑档（`pace.ts`）、气泡时长和记录类型。不做 IO |
| `src/ports` | 外部能力的接口：`WhisperPacer`（说完一句以后隔多久说下一句）、`PetHost`（舞台加对话记忆、工作状态、菜单、气泡、对话渠道）、`Synthesizer`、`SpeechEnhancer`（语音的后处理：给定稿的回复加标记）、`AudioPlayer`、`Recorder`、`Transcriber`、`SfxPlayer`、`Clipboard`、`UrlOpener`（macOS 上还能在访达里显示）、`KeyVault`（放一把密钥的地方）、`WebSearch`、`Repos`、`ArtifactFiles`（交付物的文件）、`Logger` |
| `src/app/config.ts`、`paths.ts`、`log.ts`、`warnings.ts`、`mcp-servers.ts` | 配置结构（zod，缺省值都在这里，和旧版一样宽松：写错按缺省值）、所有读写位置（`YOYO_HOME`、`YOYO_CONFIG`、`YOYO_HOTKEY`、`YOYO_PLAY` 可换，`YOYO_APP` 指出所在的 yoyo.app）、日志、只去掉 node:sqlite 那条 ExperimentalWarning 的过滤、加停删 MCP 服务器（工作台和命令行共用） |
| `src/features` | 一个功能一个目录：`whisper`（预制台词和 3 小时窗口）、`weather`、`alarms`、`memes`、`contacts`、`clipboard`、`listen`（听写规则和确认页）、`search`（像不像提问）、`approvals`（批准请求的规则和文字，「以后都行」的规则）、`tasks`（子任务的规则：开、拆 todo、标状态、交文件、交结果，和给人、给模型看的文字；子 agent 类型）、`files`（读写文件能碰哪里） |
| `src/brain` | ctx 接线：`context.ts`（会话、投影、旧库迁移、写入）、`sources.ts`、`memory.ts`（记忆：存储、来源、读到的日志、决策和提取模型）、`system-one.ts`（System One 模型怎么按配置造，记忆和间隔共用）、`pace.ts`（碎碎念的间隔：固定的和决策模型挑档的两种间隔员）、`prompts.ts`、`agents.ts`（各个 agent 的配置）、`compose.ts`（拼一轮的请求、经编排器跑、解析成台词）、`enhance.ts`（语音的后处理：给要念的回复加情绪标记）、`files.ts`（读、写、改文件三个工具）、`action.ts`（四个工具共用的动作和 `allow`、`ask`、`deny` 的接法）、`approvals.ts`（开关是 `ask` 时记批准请求）、`bash.ts`（跑命令的 `bash` 工具，经沙箱程序，见[读写文件和跑命令](files.md)）、`sandbox-check.ts`（真的跑几条命令，看沙箱拦不拦得住）、`harness.ts`（跑一轮的 harness，和给工作台流式回复取文字增量的 `tapDeltas`）、`model.ts`、`tools.ts`、`settings.ts`（yoyo 自己改配置的三个工具）、`skills.ts`（从哪些目录找 Skill、哪些关掉，见 [Skill](skills.md)）、`mcp.ts`、`mcp-permissions.ts`（MCP 工具的 `allow`、`ask`、`deny`）、`mcp-questions.ts`（MCP 服务器中途要主人填东西）、`mcp-logins.ts`（登录的令牌封着存）、`sandbox.ts`（stdio 的 MCP 服务器和 `bash` 经沙箱程序启动）、`channel.ts` |
| `src/adapters` | 端口的实现：`dsh-pet`（`patch.ts` 给打了补丁的桌宠排菜单）、`console`、`voice`（Fish Audio、afplay 和边收边播的 `play.swift`、ffmpeg、whisper.cpp、配音；没配语音、不是 macOS 时用 `silent.ts` 的静音实现）、`platform`（pbpaste、open、按键助手、钥匙串，别的系统用 `noop` 和密钥文件）、`search`（anysearch） |
| `src/storage` | `~/.yoyo/yoyo.db`：建表、旧 JSON 的一次性导入、`Repos` 的实现；`artifacts.ts` 是交付物的文件（`~/.yoyo/artifacts/`） |
| `src/runtime` | `orchestrator.ts`（编排器：实现 ctx 的 `Orchestrator`，加上拍子、让路、收件箱、到点，碎碎念和听一句两段流程）、`tasks.ts`（子任务：后台同时做几件，结果写回主线程，见[子任务](tasks.md)）、`approvals.ts`（批准以后照做、结果交回主线程或等批准的子任务，见[先问](files.md#先问)）、`director.ts`（导演：说、听、提醒、预合成、压缩这些舞台动作）、`daemon.ts`（常驻进程：渠道、菜单、按键、气泡、信号）、`inbox.ts`（收件箱和 pid）、`compact.ts`、`testing.ts`（测试替身） |
| `src/web` | 管理页：`server.ts`（只听本机的 HTTP 服务、令牌和来源检查）、`api.ts`（接口，用和命令行同一套函数）、`page.ts`（页面），见[管理页](web.md) |
| `src/cli` | `registry.ts`（参数解析、分层输出、`find`、`inspect`、给 agent 的那部分）、`commands.ts`（领域表）、`search.ts`（`yoyo search`）、`main.ts`，见[命令原则](cli-principles.md) |
| `src/app/cli.ts` | agent 的 `yoyo` 工具怎么跑命令行：另起 Node 进程、`YOYO_AGENT=1`、超时和输出上限 |
| `src/app/supervisor.ts` | 常驻时的外层：盯 `config.json`，改的都是就地生效的项就交给应用换上，否则等主线程这一轮说完，关掉这一份、按新配置再组装一份 |
| `src/app/settings.ts` | 配置项表：能直接改的项、怎么校验、就地生效还是重建、模型能不能改；`classify`（新旧配置怎么换上）、`editSettings`（改几项、原子写）、行为记录和撤销。工作台、命令行 `yoyo config`、模型的工具都经它 |
| `src/app/backup.ts` | 备份成一个文件、在另一台上导回来，见[备份和换机](#备份和换机) |
| `src/app/update.ts` | yoyo.app 的自我更新：从 GitHub Release 取最新版本、下载校验 dmg、取出新的 app 交给 `swap.sh`，见[发版](release.md#app-内更新) |
| `src/app/container.ts` | 组装根：按配置挑实现，建模型、工具和 MCP，建上下文、harness、导演和编排器，开对话渠道 |
| `src/main.ts`、`bin/yoyo.js`、`src/main.js` | 常驻进程入口、命令行入口；`src/main.js` 只转到 `main.ts`，旧的 `node src/main.js` 照旧能启动。两个入口第一条都引入 `app/warnings.ts` |
| `src/pet.ts` | 桌宠入口：按 `pet.menu` 设好右键菜单的环境变量，再加载 dsh-pet 的独立模式入口 |
| `patches/` | npm 上 dsh-pet 的补丁，`pnpm install` 时打上 |
| `packages/dsh-pet` | `@yoyo/dsh-pet`：dsh-pet 独立模式 HTTP 接口的类型化客户端，只照 `openapi.yaml` 写 |

# 常驻进程

`src/main.ts` 读配置、检查驱动桌宠时语音配好了（控制台舞台不查）、写 pid。常驻时交给 `supervise`：它组装应用、跑常驻循环，`config.json` 改了，改的都是就地生效的项（间隔、语音、音效这些）就换掉应用里的 `LiveConfig`，编排器、导演每次用到时读现在的那份；改到别的项，等主线程这一轮说完，关掉这一份、按新的再组装一份，碎碎念的排期和管理页的端口、令牌接着用，见[管理页](web.md#热加载)。[^supervisor] 组装由 `createApp` 做：打开 `yoyo.db`（顺带导入旧 JSON），按 `stage` 挑宿主，建语音（没有 Fish 的密钥就用不出声的合成器，只出字）、播放和配音（只有 macOS 用 afplay，别处不播放）、录音、识别、搜索，模型配齐了才建模型，`llm.tools` 打开才建工具、找 Skill 并连 MCP（写错的服务器跳过，打开 `sandbox` 时 stdio 服务器经沙箱程序启动），`memory.enabled` 打开才建记忆（`llm.tools` 也打开时把 `recall` 加进工具），最后建上下文、harness、导演和编排器。[^container]

四样东西各管一件事：

| 谁 | 管什么 | 代码 |
| --- | --- | --- |
| 编排器 | 什么时候、在哪个会话上跑一轮：每秒一拍，到点、让路、收件箱、定时压缩；碎碎念和听一句这两段流程里，决定要不要跑模型，把这一轮 `submit` 给 harness。实现 ctx 的 `Orchestrator` | `createYoyoOrchestrator` |
| Harness | 跑一轮：组装上下文、调模型、把工具调用交给执行环境。`record: false`，不写日志 | `createYoyoHarness` |
| 导演 | 舞台上的动作：挑天气或预制台词、配表情包、合成、占锁投喂、播放、`recordLine`；侧耳听、确认；提醒；预合成；压缩 | `createDirector` |
| 常驻循环 | 进程：接对话渠道、挂右键菜单和按键、盯气泡、收信号；拍子交给编排器 | `runDaemon` |

```mermaid
flowchart LR
  daemon["常驻循环<br/>菜单、按键、气泡、信号"] -- "start(signal)" --> orch["编排器<br/>拍子、让路、收件箱、到点"]
  cli["yoyo whisper / listen"] -- "导演在跑：收件箱" --> orch
  cli -- "没在跑：当场" --> orch
  orch -- "submit(RunRequest)" --> harness["Harness<br/>组装 → 调模型 → 工具"]
  harness --> model["模型"]
  orch -- "choose、speak、hear、remind" --> director["导演"]
  director -- "recordLine，说出口以后" --> store[("会话 pet:<id>")]
  harness -. "读视图" .-> store
```

`runDaemon` 在后台接对话渠道（网关只开一次；桌宠还没开、接不上就每 30 秒再接，只记第一次失败），开管理页（`web.enabled` 打开时），挂右键菜单（「管理」用浏览器打开管理页，从 yoyo.app 里跑时打开 app 的窗口，不进收件箱）、调组装根给的 `startHotkey()`、盯气泡变化，然后 `orchestrator.start(signal)`，再让子任务的 `TaskRunner` 开始做（`tasks.enabled` 打开时，同时最多 `tasks.concurrency` 件）。[^daemon] 编排器每秒一拍，上一拍没走完就跳过：[^orchestrator]

1. 粘贴板有变化就记一条（`clipboard.enabled`）。
2. 导演并进桌宠的对话记忆。
3. 取走收件箱里的请求：命令、菜单和按键交来的「听一句」「碎碎念」。
4. 到点的闹钟和任务，由导演提醒；类型是 `work` 的开一个子任务（[日程到点开的](tasks.md#日程到点开的)）；子任务结束、结果写回主会话以后排进来的，叫醒主线程把 `<task-notification>` 交给回复的 agent 跑一轮，导演说出它的转告（`tasks.notify`），见[子任务](tasks.md#回到主线程)。
5. `memes.enabled` 打开、离下一句日常碎碎念还有 20 秒以上，就让导演去找表情包：空套餐隔 1 小时、有图的隔 6 小时才重新搜，失败了隔 10 分钟再找。
6. 到点了就说一句；30 秒内有过对话就先顺延，没说成隔一分钟再试。说成了，由间隔员定下一句隔多久（缺省固定 `intervalSec`，配了 `pace.decision` 由决策模型挑档，见[运行时原则](runtime-principles.md#什么时候开口)）。[^pacer]
7. 配了 `context.compactAt` 时，每 10 分钟最多让导演看一次要不要压缩；压一次最多等 60 秒，超时这次就不压。
8. 打开记忆时：这一拍写过用户话或回复（听到一句、桌宠对话并进新条目），就在后台门控一次，不等；上一次还没完就留到下一拍。
9. 打开记忆时：过了 `memory.consolidateAt`、今天没整理过、30 分钟没对话、有待处理的笔记，就在后台整理一次，最多 10 分钟。见[记忆](memory.md)。

停下时（SIGINT、SIGTERM）先停拍子，正在跑的模型一起取消，再关应用：编排器不再收新的一轮、等手上的结束，然后关 MCP 和对话渠道。`--once` 由编排器说一句，`--bake` 由导演预合成，做完就关。

# 和 ctx 组件的对应

ctx 把一个 agent 拆成七个组件，每个一个协议，见 [ctx 仓库](https://github.com/modelctx-ai/ctx)的 `docs/concepts.md`。yoyo 里各是什么：[^orchestrator] [^harness] [^agents] [^memory]

| ctx 组件 | yoyo 里是什么 | 代码 |
| --- | --- | --- |
| 会话 `SessionStore` | `~/.yoyo/yoyo.db` 里的 `ctx_entries`（ctx-sqlite），每只宠物一个会话 `pet:<id>` | `createYoyoContext`、`sessionFor` |
| 上下文 `ContextBuilder` | ctx 的参考实现，配 `yoyoProjection`（碎碎念事件折成一条助手消息）和来源（工作状态、粘贴板，打开记忆时加两个记忆来源）。事实怎么收、放哪由每个 agent 的 `context` 定，builder 照做 | `yoyoProjection`、`taskSource`、`clipboardSource` |
| 工具 `ToolRegistry` | `llm.tools` 打开才有：`web_search`、`weather_forecast`、`list_alarms`、`add_alarm`、`update_alarm`，加 `mcpServers` 的工具，打开记忆时加 `recall`，有能用的 Skill 时加 `skill` | `createYoyoTools`、`connectMcp`、`createYoyoSkills` |
| 执行环境 `Executor` | 注册表自带的进程内函数执行环境；每台 MCP 服务器经 ctx-mcp 的 hub，打开 `sandbox` 时 stdio 服务器的进程由沙箱程序（srt）启动，hub 只看到改写后的命令；打开记忆和 `llm.tools` 时还有记忆本身（`recall`）；ctx-skills 的 Skill（`skill`） | `createYoyoHarness` 的 `executors` |
| `Harness` | ctx 的参考实现（AI SDK 循环）。碎碎念、回复和语音后处理是同一个 harness 跑的几个 `AgentSpec` | `createYoyoHarness`、`agents.ts` |
| 编排 `Orchestrator` | yoyo 的编排器：协议的几样交给 ctx 的进程内队列（同一会话串行），加上拍子、让路、收件箱、到点 | `createYoyoOrchestrator` |
| 模型 | ctx-models 按 `llm` 配置造的 AI SDK 模型，进程内对象放在 `AgentSpec.model` 里 | `createLanguageModel` |
| 记忆 `MemoryStore`、`Memory` | `memory.enabled` 打开才有：`yoyo.db` 里 `memory_` 前缀的表（ctx-sqlite）；ctx-memory 的 `createMemory`。来源 `memory`（回复）和 `memory-whisper`（碎碎念）带画像和召回的事实，`recall` 工具只给回复；门控在拍子末尾，巩固在夜里，都在后台。主题、节律、命令见[记忆](memory.md) | `createYoyoMemory`、`memorySources` |

# 怎么用 ctx

三个仓库怎么分工、契约是什么，见 [ctx 仓库](https://github.com/modelctx-ai/ctx)的 `docs/repos.md`；ctx 自己的概念（会话、条目、投影、来源、记录、压缩、执行环境、harness、编排、网关）见同一处的 `docs/concepts.md` 和 `docs/architecture.md`。这里只写 yoyo 的用法。[^context] [^compose]

| 方面 | 做法 | 代码 |
| --- | --- | --- |
| 存储 | `createSqliteStore({ database, prefix: 'ctx_' })` 复用已经打开的 `yoyo.db`，表是 `ctx_entries`、`ctx_meta` | `createYoyoContext` |
| 会话 | 每只宠物一个：`pet:<pet.id>` | `sessionFor` |
| 投影 | `whisper` 事件 `fold`：连续的碎碎念渲染成一条助手消息「碎碎念：\n…」；摘要渲染成「前面对话的摘要：\n…」；用户话和回复原样带上，不截断。配了 `context.maxTokens` 才按估算 token 裁剪 | `yoyoProjection` |
| 写入 | 回复、提醒、天气记成助手消息；碎碎念（预制的和模型写的）记成 `whisper` 事件；听到的话记成用户消息。`recordLine` 在 `meta.kind` 记下台词类别（记忆按它剔掉天气和提醒）。经这个上下文写的条目 `source` 是 `yoyo` | `recordLine`、`recordUser` |
| 来源 | `task`：桌宠的工作状态加本地任务的前 5 条；`clipboard`：最近一次复制的前 160 字，`clipboard.enabled` 关掉时不挂；`memory`、`memory-whisper`：`memory.enabled` 打开才挂，见[记忆](memory.md#画像和召回放哪) | `taskSource`、`clipboardSource`、`memorySources` |
| agent | 碎碎念和回复各是一个 `AgentSpec`，放在 `agents.ts`：名字、工具、步数、参数（`temperature`、30 秒超时、重试一次）和 `context`（事实放哪）是 JSON；人设加语气、模型每一轮填进去 | `WHISPER_AGENT`、`REPLY_AGENT` |
| 一轮 | `compose.ts` 拼成 `RunRequest`（`session`、`agent`、`prompt`、`record: false`、`signal`），交给编排器 `submit`，等 `done`；这一刻的事实由 harness 里的 builder 按 agent 的 `context` 收 | `whisperRequest`、`replyRequest` |
| 碎碎念 | 指令是人设加语气；历史是上下文视图；事实放进最后一条临时用户消息（`context.facts.placement` 是 `prompt`），空一行，末尾「请再说一句碎碎念。」。`temperature` 0.8，不给工具。和视图里已有的句子重复就报错，这一次不说 | `generateWhisper` |
| 回复 | 指令是回复人设加语气，事实追加在指令后（`placement` 是 `instructions`）；有搜索结果时最后加一条「搜索结果：\n…」。`temperature` 0.7；`llm.tools` 打开时给工具，最多 4 步 | `generateReply` |
| 语音后处理 | 回复定稿以后、合成之前另跑的一轮：在自己的会话 `pet:<id>:voice` 上，里面一直是空的，不排主线程的队；最近 12 条对话、基调和原文写在提示里，不收事实。`temperature` 0.3，最多等 8 秒、不重试。什么时候用、怎么查见[运行时原则](runtime-principles.md)[^enhance] | `createSpeechEnhancer`、`VOICE_AGENT` |
| 事实 | 两个 agent 放的位置不一样，写在各自的 `AgentSpec.context.facts` 里：碎碎念 `placement: 'prompt'`，回复 `placement: 'instructions'`。投影用缺省（`default`）；来源缺省全部，打开记忆时组装根给两份名单（`FactSources`），碎碎念收 `memory-whisper`、回复收 `memory`，其余来源两边都收。harness 直接用上下文的 builder，不再包一层 | `WHISPER_AGENT`、`REPLY_AGENT`、`createYoyoHarness` |
| 记录 | 每一轮都是 `record: false`：用户这句、回复和 `ctx.run.*` 都不写。听到的话在跑回复之前由编排器 `recordUser`；投喂成功以后，导演才 `recordLine`，语音没合成出来、没放完也记；没说出口的句子不进上下文 | `orchestrator.ts`、`director.ts` |
| 报错 | `stopReason` 是 `error` 或 `aborted` 就报错。`RunResult.error`（`ErrorInfo`）带 `statusCode` 和 `responseBody`，`compose.ts` 抹掉 `llm.apiKey`、压成一行、截到 180 字，和 `describeError` 对抛出来的错误做的一样；有状态码时「模型接口返回 <状态码>：<正文片段>」，否则「模型没回：…」 | `compose.ts` |
| 桌宠对话 | 每拍读 `GET /chat?rounds=200`，按幂等键 `pet:<ts>:<role>:<text>` 并进来，`source` 是 `dsh-pet`；已有的键由存储跳过。导入的条目 `at` 是过去，日志里排在写入的位置，投影和 `yoyo context tail` 按 `(at, seq)` 排回原来的位置（`compareEntries`） | `storePetChat` |
| 网关 | 右键对话走 `startGateway({ accessToken, rewrite, fetch })`，本机随机端口：`fetch` 换成 yoyo 自己（`answeringFetch`），请求不转发出去，交给编排器的 `chat` / `petWhisper` 跑一轮，再按 Chat Completions 的格式回；`rewrite` 原样返回，只为让网关先检查正文。令牌、Host、Origin 的检查照旧由网关做。`channel-base`、`channel-token` 记进 kv，`yoyo chat sync` 用它重接。桌宠还没开时只重试 `bindChat`，每 30 秒一次。哪种 `llm.provider` 都行 | `startChannel`、`connectChannel` |
| 工具 | `llm.tools` 打开才建注册表：`web_search`（配了 anysearch 才有）、`weather_forecast`、`list_alarms`、`add_alarm`、`update_alarm`，本地工具用 `addTool` 加；再加 `mcpServers` 的工具，MCP hub 本身是执行环境，经 `executors` 交给上下文和 harness；打开记忆时再加 `recall`，执行环境是记忆 | `createYoyoTools`、`connectMcp`、`createApp` |
| 压缩 | 配了 `context.compactAt` 才自动压：整段历史超过阈值就 `compact({ keep: context.keep, timeoutMs: 60_000 })`，摘要之前的条目还在库里。压缩另记的 `ctx.compacted` 和别的框架事件 `ctx.*` 投影里看不见，不计入阈值，`yoyo context tail` 也不列。`yoyo context compact` 随时手动压，超时一样 | `compactIfNeeded`、`compactContext` |
| 旧摘要 | 摘要的 `covers` 在 ctx 0.3 里按 `seq` 算，升级前写的旧摘要（`v` 是 0）可能盖住了后写进来的旧记录。常驻进程启动时、开拍子之前找一次：有，而且有模型，就用 `COMPACT_INSTRUCTIONS` 重新压一次，新摘要取代旧摘要；没有模型记一条警告，下次启动再做。命令行不做，出错不挡启动 | `recompactLossySummaries`、`runDaemon` |
| 模型 | `createModel({ provider, baseUrl, apiKey, model })`；没配齐就是 `null`：只用预制台词，碎碎念说完也不听 | `createLanguageModel` |
| 迁移 | `createSqliteStore` 打开库时自己升级结构：ctx 0.1 的 `ctx_entries.thread` 列在写锁里改名成 `session`，`ctx_meta` 的 schema 升到 `2`；yoyo 之前自己改过名的库（列已是 `session`，schema 仍是 `1`）只升版本；ctx 0.3 再升到 `3`：加行格式版本 `v` 和生成列 `kind`，索引 `(session, at, seq)` 换成 `(session, seq)`，旧行不改写、读时升级。失败回滚，下次再试。然后 yoyo 把旧表 `context_items` 迁进会话，改名成 `context_items_migrated`，在一个事务里，失败回滚，下次再试 | `migrateLegacyContext` |

# 怎么用 dsh-pet

只经 `@yoyo/dsh-pet` 调官方 HTTP 接口，契约是 dsh-pet 仓库的 `openapi.yaml`。不读它的文件，只读独立模式的运行状态文件取令牌。[^client]

桌宠本身是 npm 上上游发的 `dsh-pet`，版本钉在 `package.json`。我们 fork 的仓库只用来跟上游，不在上面改；右键菜单靠 yoyo 自己带的一份补丁：[^patch] [^pet]

* `patches/dsh-pet@<版本>.patch` 登记在 `pnpm-workspace.yaml` 的 `patchedDependencies`，`pnpm install` 时打上，打不上就装不成。开发时的 `node_modules` 和安装包里的是同一份。
* 补丁只碰桌面窗口的纯 JS（Electron 直接加载，不用重新构建）：`main.js` 把环境变量 `YOYO_PET_MENU` 当页面参数转给菜单页，`index.html` 多加载一个 `yoyo-menu.js`，`sprite.js` 拼菜单前调一次 `yoyoArrangeMenu`。逻辑都在新加的 `yoyo-menu.js` 里：按 `hide` 去掉自带的工具项（认 action），按 `top` 把这些 owner 的第三方项提到第一层；没有这个变量、或者不是合法 JSON，就原样返回。
* 桌宠经 `src/pet.ts` 开：按 `pet.menu` 算出 `{"hide":[…],"top":["yoyo"]}` 放进 `YOYO_PET_MENU`（已经设了就不覆盖），再加载 dsh-pet 的 `lib/standalone.js`。dsh-pet 起桌面窗口进程时把自己的环境变量整份传下去，变量因此到得了 `main.js`。
* 菜单接口不变：照旧经 `POST /menu/item` 注册、`GET /menu/events` 收点击，提到第一层的项点了也走 `/menu/click`。没打补丁的桌宠只是把 yoyo 的项放在「更多」里。

| 接口 | 用途 | `PetHost` |
| --- | --- | --- |
| `GET /state` | 工作状态（`sections.workStatus`）；带 `?since=&timeout=` 长轮询，看气泡（`pets.<id>.say`）有没有新句子 | `workStatus`、`sayings` |
| `GET /chat?pet=&rounds=200` | 桌宠的对话记忆 | `chatHistory` |
| `POST /lock` | 占住这只宠物 | `present` |
| `POST /broadcast` | 投喂台词：`text`、`duration`、表情包 `url`，`anim: false` | `present` |
| `POST /anim` | 点播动作；开始听时也用，不占锁 | `present`、`cue` |
| `POST /lock/release` | 放开，失败不抛错 | `present` |
| `POST /menu/item` | 注册 yoyo 的「碎碎念」「听一句」，`web.enabled` 打开时再加「管理」（打了补丁的桌宠放第一层，否则收在「更多」的 yoyo 分组里），带 `target: 'desktop'` 只在桌面端。`target` 是照 dsh-pet 源码用的（`web`、`desktop`、`both`，缺省 `both`），`openapi.yaml` 里还没写 | `menu` |
| `GET /menu/events?owner=yoyo&wait=` | 长轮询菜单点击；回 `unknown-owner` 就重新注册 | `menu` |
| `POST /standalone-ai/settings` | 右键对话改走 yoyo 的网关，`automaticWhispers: false`，`timeoutMs` 设成它允许的上限 60 秒（yoyo 跑的一轮可能调工具）。独立模式自己的设置接口，挂在服务根上，不在 `openapi.yaml` 里 | `bindChat` |

* 每次请求都重新读 `~/.dsh/dsh-pet/standalone-runtime.json`（`YOYO_PET_RUNTIME` 可换）里的令牌，带在 `x-dsh-pet-token` 里。桌宠重启换了令牌也不用重启 yoyo。
* `/lock`、`/broadcast`、`/anim` 带 `?pet=&surface=`，持锁时加 `lock=`。`/lock/release` 和 `GET /chat` 只带 `pet`，宠物中途被隐藏也撤得掉锁。
* 业务失败是 HTTP 200 加 `ok: false`，按 `message`、`reason` 抛 `PetApiError`。单次请求 15 秒超时，长轮询在等待时长之外再给 12 秒。
* 不调用 `POST /whisper` 和 `POST /chat`：那是桌宠自己的对话框和碎碎念用的，它们的模型请求再经网关回到 yoyo。

# 数据流

## 说一句碎碎念

编排器到点、右键「碎碎念」、`yoyo whisper` 都走编排器的 `whisper()`：编排器决定要不要跑模型，导演表演，说出口以后才记。[^orchestrator] [^director]

```mermaid
sequenceDiagram
  participant Orch as 编排器
  participant Dir as 导演
  participant H as Harness
  participant LLM as 模型
  participant TTS as Fish Audio
  participant Pet as dsh-pet
  participant DB as yoyo.db
  Orch->>Dir: choose
  Note over Dir: 工作日傍晚先报一次天气（weather.enabled），否则抽预制台词，避开 3 小时内说过的
  opt 预制台词用完、模型配齐
    Orch->>H: submit 碎碎念这一轮（record: false，不给工具）
    H->>LLM: 人设和语气 + 上下文视图 + 「当前任务、粘贴板、请再说一句碎碎念。」
    LLM-->>Orch: 一句
  end
  Orch->>Dir: dress：大约四成配一张表情包（memes.enabled）
  Orch->>Dir: speak
  Dir->>TTS: 要放语音才合成（speech.autoplay；到点自己说的还要 speech.background），同一句走缓存；模型现写的先过 SpeechEnhancer 加标记；最多等 1.5 秒，没等到就先出字
  Dir->>Pet: POST /lock
  Dir->>Pet: POST /broadcast（anim: false）
  Dir->>Pet: POST /anim
  Dir->>DB: 行为记录、配音记录（sfx.enabled）
  Note over Dir: 放配音（sfx.enabled），语音到了就播：缓存用 afplay，现合成的边收边播
  Dir->>DB: 记进 3 小时窗口，天气只记日期
  Dir->>DB: recordLine：whisper 事件
  Dir->>Pet: POST /lock/release
  Note over Dir: 语音来得慢的，这时等它到了再播
```

模型配齐、`listen.enabled` 打开时，碎碎念说完编排器接着让导演听一句，见下一节。天气和提醒不听。

## 听一句、确认、回复

碎碎念说完、右键「听一句」、`yoyo listen`、Control+Option+Y 都走这一段（后三个是编排器的 `listen()`）。[^orchestrator] [^director]

```mermaid
sequenceDiagram
  participant Orch as 编排器
  participant Dir as 导演
  participant Pet as dsh-pet
  participant Mic as ffmpeg
  participant ASR as whisper-cli
  participant Page as 确认页
  participant Search as anysearch
  participant H as Harness
  participant LLM as 模型
  participant DB as yoyo.db
  Orch->>Dir: hear
  Dir->>Pet: POST /anim（listen.action，面向你）
  Dir->>Mic: 录 listen.seconds 秒
  Mic-->>Dir: wav
  Dir->>ASR: 识别
  ASR-->>Dir: 文字
  Dir->>Page: 打开本机页面，发送按钮倒计时 3 秒
  Page-->>Dir: 发送（可能改过字）或取消
  Dir-->>Orch: 确认过的一句
  opt 像提问，没开 llm.tools
    Orch->>Search: 搜索
    Search-->>Orch: 结果
  end
  Orch->>DB: recordUser：用户消息
  Orch->>H: submit 回复这一轮（record: false，llm.tools 打开时带工具）
  H->>LLM: 回复人设 + 事实 + 上下文视图 + 搜索结果
  LLM-->>Orch: 回复
  Orch->>Dir: speak
  Note over Dir: 和碎碎念一样合成、占锁、投喂、播放，recordLine 记成助手消息
```

没听清（不到 2 个字）就不回复；取消也不回复，只记一笔 `confirm-cancel`。

## 右键对话

右键「对话」仍是桌宠自己的输入框，但回答整轮在 yoyo 里跑：和听到一句以后的回复是同一个 agent，带记忆、事实、工具、MCP 和搜索。桌宠带来的人设和截断历史都不要，只取最后一条用户消息；开着对话配图时桌宠在这句后面接的表情包清单也去掉。请求以「随便说一句日常碎碎念」开头的是桌宠自己的「碎碎念」（右键里没藏起来时），交给碎碎念的 agent。[^channel] [^daemon] [^orchestrator]

* 这一轮不写日志（`record: false`），主人这句放进最后一条临时用户消息。一问一答由桌宠写进它的对话记忆，下一拍照旧按幂等键并进来，所以不会记两遍；并进来以后照样门控。
* 回复不按念的那一句截：气泡装得下多句，整段回去。
* 算作说过话：开始和结束都更新 `lastTalk`，碎碎念照样让路，记忆也不在这时整理。
* 桌宠一次请求最多等 60 秒；yoyo 这边 55 秒没跑完就取消，留几秒把错误送回去。桌宠断开也取消。
* 流式时先回一个角色块，桌宠马上拿到响应头；跑完再回正文、`stop` 和 `[DONE]`。没跑成就在流里回一个 `error`，OpenAI 的 SDK 读到就报错，桌宠显示它自己的出错文案。

```mermaid
sequenceDiagram
  participant User as 主人
  participant Pet as dsh-pet
  participant GW as ctx-gateway
  participant Orch as 编排器
  participant H as harness
  participant Ctx as ctx Context
  participant Daemon as 常驻循环
  Daemon->>GW: 启动时 startChannel：本机随机端口，新生成本机令牌，fetch 换成 yoyo
  Daemon->>Pet: POST /standalone-ai/settings（网关地址、本机令牌、60 秒；桌宠没开就每 30 秒再试）
  User->>Pet: 右键「对话」说一句
  Pet->>GW: POST /v1/chat/completions（本机令牌，人设和截断的历史）
  GW-->>Pet: SSE 角色块
  GW->>Orch: chat(最后一句用户话)
  Orch->>H: submit 回复的 agent（record: false，这句放进临时用户消息）
  H->>Ctx: 视图、事实、记忆、工具、MCP
  H-->>Orch: 回复
  Orch-->>GW: 整段回复
  GW-->>Pet: SSE 正文、stop、[DONE]
  Note over Pet: 写进自己的对话记忆，弹气泡
  Orch->>Pet: 每拍 GET /chat?rounds=200
  Orch->>Ctx: storePetChat，按幂等键去重
  Daemon->>Pet: GET /state 长轮询，看到新气泡
  Note over Daemon: 不是自己投喂的句子，speech.autoplay 开着就合成并播放
```

这一轮不写上下文。问答是下一拍从桌宠的对话记忆并进来的。

# 扩展

## 加一条命令

在 `src/cli/commands.ts` 的 `buildDomains(env)` 里加一个领域，或给已有领域加一个动作。`find`、`inspect` 读同一张表，不用另写帮助。原则见[命令原则](cli-principles.md)。

```ts
{
  name: 'task',
  summary: '本地任务',
  detail: '碎碎念和回复会带上前 5 条。',
  verbs: [
    {
      name: 'list',
      summary: '列出本地任务',
      run() {
        const items = env.repos().tasks.list();
        if (items.length === 0) return env.out('还没有任务');
        for (const item of items) env.out(item);
      },
    },
  ],
},
```

* 参数写进 `flags`，在 `run(flags)` 里用 `flagText(flags, 'name')` 读。
* 要用的东西都从 `env` 按需拿：`env.repos()`、`env.config()`、`env.host()`、`env.app()`。只读写本地库的命令不读配置，也不碰桌宠和语音。
* 要说话或听的命令，导演在跑时用 `enqueue` 交给它的编排器（`handoff`），没在跑才 `env.app()` 组装一份、由 `app.orchestrator` 当场做，用完 `close()`。
* 测试用 `createCommandEnv(paths, { out, overrides })`，见 `commands.test.ts`。

## 加一个功能

1. 纯逻辑放进 `src/features/<名字>/`，只依赖 `kernel`、`ports` 和 `app/config.ts` 的类型。时间、随机数、网络从参数传进来，测试放在旁边的 `*.test.ts`，不联网。
2. 要存东西：表加在 `src/storage/db.ts` 的 `SCHEMA`（`CREATE TABLE IF NOT EXISTS`，老库启动时补上），接口加进 `src/ports/index.ts` 的 `Repos`，实现写在 `src/storage/repos.ts`。
3. 要用外部能力：先在 `ports` 定接口，实现放进 `adapters`，见下一节。
4. 要开口：舞台上的动作加在导演里，内部走 `speak`，占锁投喂、记行为和上下文、播放，语音来得慢就先出字、到了再放。什么时候做由编排器定：定时做的事放进编排器的一拍（`tick`）。
5. 要跑模型：在 `src/brain/agents.ts` 加一个 agent 配置，在 `compose.ts` 拼这一轮的 `RunRequest`（`record: false`），经编排器 `submit`。说出口以后再由导演记。
6. 新的配置项加进 `src/app/config.ts`，用文件里的 `text`、`flag`、`count` 这类写法：给缺省值，写错也按缺省值，老的 `config.json` 不受影响。
7. 做过的事记一条行为：`repos.activity.record({ type: '…' })`，不写密钥。

## 给端口加一个实现

以另一家语音合成为例：

1. 在 `src/adapters/voice/` 写一个工厂，返回 `Synthesizer`：`synthesize(text, cue)` 返回音频文件路径，同一句（含情绪标签）走缓存；`stream(text, cue)` 给缓存的路径，或者边合成边到的 mp3，不能流式的直接返回 `synthesize` 的结果。缓存放自己的目录，或者用不同的键，别覆盖 `~/.yoyo/speech-cache` 里 Fish 的 mp3。
2. 在 `src/app/config.ts` 的 `speech` 里加选项（例如服务商名），给缺省值。`speechReady` 和 `assertDirectorReady`（驱动桌宠时）现在要求 Fish 的接口地址和密钥（`speechKey`：`speech.apiKey`，空着用环境变量 `FISH_API_KEY`），一起改。
3. 在 `src/app/container.ts` 里按配置挑实现。编排器、导演和命令只认端口，不用改。
4. 测试里网络和子进程从参数注入，照 `fish.test.ts` 写。

换舞台也一样：实现 `PetHost`（`src/adapters/console/host.ts` 是最小的例子），在 `createPetHost` 里按 `stage` 挑，再给 `stage` 的枚举加一项。对话渠道只在宿主是 `dsh-pet` 时才接。

## 加一个模型工具

在 `src/brain/tools.ts` 的 `createYoyoTools()` 里注册：

```ts
registry.addTool(
  'list_contacts',
  tool({
    description: '列出主人存过的 yoyo 联系人：名字和地址。',
    inputSchema: z.object({}),
    execute: async () => repos.contacts.list(),
  }),
);
```

* 名字只用字母、数字、`_`、`-`，最长 64。
* 照现有工具的写法，出错返回一句中文，不抛错，模型能接着说。
* 改了库的工具要记行为，例如 `add_alarm` 经 `addSchedule` 记 `schedule-add`，`update_alarm` 经 `updateSchedule` 记 `schedule-edit`、`schedule-pause`、`schedule-resume`。
* 只有 `llm.tools` 打开时才交给模型，而且只在回复时给；碎碎念的 agent 配置是 `tools: false`。

## 接一个 MCP 服务器

在工作台的「能力」里加，或者改 `config.json`，不改代码：

```json
{
  "llm": { "tools": true },
  "mcpServers": {
    "notes": { "command": "node", "args": ["/path/to/notes-server.js"], "include": ["search_notes"] },
    "docs": { "url": "https://mcp.example.com/mcp", "headers": { "authorization": "Bearer <token>" } }
  }
}
```

* 有 `command` 走 stdio（`args`、`env`、`cwd`），有 `url` 走 Streamable HTTP，`"type": "sse"` 走 SSE。
* `include`、`exclude` 用服务器上的原名挑工具，`"enabled": false` 先不连。
* 工具名加服务器前缀，例如 `notes__search_notes`。
* 时限：连接加列工具缺省等 60 秒（`timeoutMs`，ctx-mcp 自己的缺省是 15 秒，`npx` 头一次下载不够），一次工具调用缺省等 60 秒（`callTimeoutMs`），到点给模型一个错误结果；按服务器写这两项（毫秒，`0` 不限时）原样交给 ctx-mcp。工具说明、结果的上限（2000 字、10 万字、5 MiB）也是 ctx-mcp 的缺省，yoyo 不改。
* 启动时连接，`connectMcp` 先把 hub 登记到注册表再连，谁连上谁的工具进来。常驻进程不等（`waitMs: 0`）：以前要等最慢的一台，这段时间换配置的管理页打不开。命令行和 `--once` 最多等 15 秒。连不上只记一行「MCP notes 没连上：…」，其余照常；退出时关掉。
* 用着的服务器自己断了（进程退出、连接断开）：ctx-mcp 撤掉它的工具，`connectMcp` 包了一层连接方式，看到 `onClose` 就记一行「MCP notes 断开了：…，5 秒后重连」，按 `RECONNECT_DELAYS_MS`（5 秒、30 秒、2 分钟、10 分钟、10 分钟）调 `hub.connect()`，连上了工具回到注册表；都没连上就记一行不再试。重连上一分钟之内又断的，接着上一次的次数往后排，免得一连上就崩的服务器被一直拉起来。关掉以后不再重连。子 agent 那份注册表也登记在 hub 上，晚连上的、重连的、列表变了的都跟着变。
* ctx-mcp 的英文告警由 `mcpLogger` 换成一行中文（刷新工具列表失败、和已有的工具重名、收不进来、没关干净）；没连上、断开了由上面按状态记，不重复；认不出的原样记。[^mcp]
* 每台服务器连接前才检查：没有 `command` 也没有 `url` 就记一行「MCP notes 的配置不对，要有 command 或 url，先跳过」；`type` 只认 `http`、`sse`，别的按缺省；其余字段写错当没写。

## 登录远程 MCP 服务器

OAuth 协议和令牌什么时候用、什么时候续归 ctx-mcp 的 `createMcpAuth`（它用 `@ai-sdk/mcp` 的实现）；yoyo 管三件事：令牌存哪、怎么打开浏览器、回调从哪进来。

* **一次登录**：工作台调 `POST /api/mcp/:name/login`，`connectMcp` 拿到授权页的地址，macOS 上由 `UrlOpener` 打开默认浏览器，别处由页面自己开。主人点了同意，浏览器跳回管理页的 `/oauth/callback`，换到令牌存好，再调 `hub.connect()`。回调为什么不查令牌见[管理页](web.md#安全)。
* **平时连接不打扰主人**：没登录过或者续不了，那一台的状态是「要登录」，记一行，不进重连：等多久都一样。用着的时候续不了，ctx-mcp 撤掉它的工具。
* **令牌封在文件里，密钥在钥匙串**：`~/.yoyo/mcp-logins.json` 一台一条，AES-256-GCM，名字一起验。[^logins] 不把令牌直接放进钥匙串：服务器给的令牌可能很长，`security` 从标准输入读一行有长度限制；放在命令行参数里，本机别的程序看得到。密钥只有 64 个字，从标准输入交过去。[^keychain]
* **防什么**：防文件被备份、同步、拷走。不防同一个用户跑的程序：它也能调 `security`。模型的 `bash` 和文件工具读不到 `~/.yoyo`，拿不到封着的文件。
* **读得省**：连接每发一个请求都来要令牌，所以密钥只取一次，文件没变就不重解。看文件的改动时间，命令行 `yoyo mcp rm` 删了登录，常驻进程也看得到。
* **打不开就当没登录过**：密钥没了、文件坏了，重新登录就好。钥匙串锁着是另一回事，报「钥匙串读不了」。
* **报错不带服务器的原文**：`@ai-sdk/mcp` 认不出回答时会把原文写进报错，里面可能有令牌，所以只认几种已知的，别的只说状态码。
* **退出登录**：删掉令牌，再列一次工具，服务器要登录，连接就断开。
* 还没做：不通知授权服务器作废令牌；没有命令行的登录，回调要靠常驻进程的管理页；`web.enabled` 关着时登录不了，只能用存着的。授权服务器正好出错（5xx）时续不了，也算要登录。

## MCP 工具先问

`mcpServers.<名字>.permissions` 定每个工具 `allow`、`ask`、`deny`、`auto`，怎么判断在 `mcpPermission`。[^permit] `connectMcp` 在 ctx-mcp 的 hub 外面包一层，hub 自己不知道有开关：[^mcp]

* **写进注册表时**隔一层 `gatedRegistry`：`deny` 的不写，模型看不到；`ask` 的说明末尾加一句要批准。主线程和子 agent 的注册表都经过它。
* **执行时再查一遍**：`ask` 的经 `ApprovalGate`，主人对这个工具说过「以后都行」就照直接用的做，没有就记请求；`deny` 的报错。没接批准的地方（没给 `gate`）一律拒绝。
* **批准以后**，`ApprovalRunner` 在自己的动作表里找不到就问 `mcp.action(工具名)`，照原参数调 hub。yoyo 刚重启、那台还没连上时先等第一次连完；后来改成 `deny` 的不做。
* **改开关不重连**：`classify` 比较时去掉 `permissions`，只差它就是就地生效；每次都从 `LiveConfig` 读，`repermit` 把注册表重写一遍。
* 转告那一轮没有主人看着，要先问的不给。
* 不用 ctx 的 `AgentSpec.permissions`：它靠会话日志记下问和答，主线程的运行是 `record: false`；读写文件那几个工具已经有「待批准」，两套会让主人分两处批。
* 原名和只读的标记取自 `@ai-sdk/mcp` 放在工具 `metadata` 里的 `toolName`、`annotations.readOnlyHint`。规范说注解不可信，所以只有主人写了 `auto` 才看它。

## MCP 服务器中途要主人填

服务器可以在一次工具调用中途问用户（MCP 的 elicitation，新协议叫 `input_required`）。协议归 ctx-mcp 的 `onInput`，yoyo 管怎么问到主人、答案怎么交回去：[^questions]

* **这一轮不停下来等**：一轮有时限，桌宠在等回话。服务器一问，工具马上回「要主人补几项」，这一轮照常结束；那次调用留在后台接着等，不再跟着这一轮中止。
* **记在同一张表里**：问题是一条批准请求，工具名 `mcp_question`，参数里是哪台、哪个工具、问了什么、要填的结构和一个只在这个进程里认得的编号。填了算批准，不填算拒绝，所以子任务的等待、转告、过期、轨迹都不用另做。[^asked]
* **答案先查再收**：`readAnswers` 照服务器给的结构查一遍、换成要的类型，不对就报哪一项不对，那一条还等着。答案写进同一条的参数。
* **交回去**：`ApprovalRunner` 见到批准了的就经 `Action.perform` 把答案交给那次调用，等它的结果；服务器又问就再记一条，写进上一条的结果。主人不填或等太久，经 `Action.refuse` 告诉服务器，它最后的话也交回。
* **作废**：调用连着常驻进程里的连接。yoyo 重启、换配置重建、服务器断开或没等答就结束，`Action.gone` 说得出原因，那一条自己过期。
* **只有常驻进程问**：命令行跑一次就走，等不到答案，就告诉服务器不支持。
* 只有表单；服务器要主人打开网址的那种还不支持。几次调用同时在跑、旧协议的服务器又没说是哪次时认不出来，按没答回，记一行警告。

## 把 MCP 服务器关进沙箱

用法和限制见[配置](../product/configuration.md#把-mcp-服务器关进沙箱)。这里写做法和理由。[^sandbox]

* **只改启动命令**：`connectMcp` 先挑出写对的服务器，再由 `applySandbox` 把要包的改成 `{ command: <沙箱程序的绝对路径>, args: [<sandbox.command 其余的词>, '--settings', <文件>, '--', command, ...args] }`，`env`、`cwd`、`include` 等原样保留，再交给 ctx-mcp。思路同 via 的 ADR 0027：不依赖 `@anthropic-ai/sandbox-runtime`，不 `import` 它，`package.json` 不变；任何接受这条命令行的程序都能写进 `sandbox.command`。`brain/sandbox.ts` 是 yoyo 唯一知道 srt 设置形状的地方。
* **每台自己说了算**（`sandboxGrant`）：`"sandbox"` 写 `false` 不包；写 `true` 或放行的对象就包，不看总开关；没写跟着 `sandbox.enabled`。「能力」和 `yoyo mcp add` 加的都写上这一项，以前的没写、总开关又缺省关着，行为不变。放行的域名和目录只并进这一台的设置，所以每台各一份设置文件。Linux 上 bubblewrap 绑不了不存在的目录，放行的目录先建好。
* **只包服务器，不包 yoyo**：yoyo 自己要连模型和 Fish、写 `yoyo.db`、在 macOS 上放声音，放进沙箱就要把这些都写进策略；只包子进程，yoyo 留在外面，服务器也就碰不到 yoyo 的配置。和 via 不同，这里每台服务器一个常驻的 srt，进程活多久沙箱就活多久，调用不再经过 srt。
* **设置文件**：用户的 `policy` 原样保留，`filesystem.denyWrite` 追加 `YOYO_HOME`、`config.json`（从源码运行时缺省在仓库根目录，不在 `YOYO_HOME` 里，所以单列；安装包放在 `YOYO_HOME` 里）和 `policy` 指向的文件，四个数组缺的补成空数组；不校验别的字段。按内容哈希写到 `YOYO_HOME/sandbox/settings-<16 位>.json`（目录 0700、文件 0600，`wx` 打开，已有就复用）。设置文件本身在 `denyWrite` 的 `YOYO_HOME` 里，服务器改不了。
* **在连接之前找程序**：`sandbox.command` 的第一个词在 yoyo 进程的 PATH 上解析成绝对路径。ctx-mcp（`@ai-sdk/mcp` 的 stdio 传输）启动子进程时只带 `HOME`、`LOGNAME`、`PATH`、`SHELL`、`TERM`、`USER` 加上服务器的 `env`；服务器 `env` 里改了 `PATH` 也不影响找到 srt。srt 把收到的环境变量和 `cwd` 交给里面的进程（srt 0.0.81 实测）。
* **失败关闭**：找不到程序、`policy` 文件读不出或不是 JSON 对象、设置文件写不下，记一行警告，要包的服务器从这次连接里去掉，不退回到不加沙箱；`url` 的和豁免的照常连。只有要包的才找程序、写文件。srt 自己拒绝时，ctx-mcp 报这台服务器连接失败，按「没连上」记。
* **日志**：包了的服务器连上时记「MCP notes 已连上（在沙箱里），N 个工具」。
* **`bash` 也用这一套**：命令行改写（`sandboxArgv`）、找程序（`findProgram`）、写设置文件（`writeSandboxSettings`）和 `sandbox.command`、`sandbox.policy` 都共用，但设置另拼一份（`bashSandboxSettings`），范围、网络和失败怎么办见[读写文件和跑命令](files.md#跑命令)。`sandbox.enabled` 只管 MCP 服务器。
* **测试**：`brain/fixtures/fake-srt.mjs` 替 srt：把选项、命令、`cwd` 和设置文件内容记到 `FAKE_SRT_LOG`，再启动 `--` 后面的命令，透传 stdio 和退出码，什么也不限制。`mcp.test.ts` 用一个记录配置、再交给 ctx-mcp 真连接方式的 `connector`，经假 srt 真的启动 `where-server.mjs` 并调一次工具。真的 srt 不进自动测试。

## 备份和换机

`yoyo backup save`、`restore` 都在 `src/app/backup.ts`，文件是普通的 `.tar.gz`，用系统的 `tar` 打（`src/adapters/platform/archive.ts`），不装 yoyo 也打得开。带什么、不带什么见[数据](../product/data.md#备份和换机)。[^backup]

* **存的时候 yoyo 可以开着**：库用 `VACUUM INTO` 存一份一致的快照，不直接拷正在写的文件。粘贴板和桌宠的令牌从快照里删，开着 `secure_delete`，空出来的页里也不留。
* **密钥缺省不带**：名字像密钥的项，MCP 服务器的整个 `env`、`headers`，参数里跟在 `--token` 后面的，网址里带着的，都换成码。宁可多藏：多藏的导完重填一次，少藏的收不回来。
* **导的时候 yoyo 要关着**：库换掉时有人开着会写坏。先全部取到数据目录里的临时目录，查过清单、版本、库（`quick_check`）和配置才动现在的；换上只用改名，有一步不成就全部退回去。
* **换下来的不删**，旧库的 `-wal`、`-shm` 跟着旧库一起挪走，留下会串到新库里。
* **主目录的名字会变**：清单里记着存的时候的主目录和数据目录，导回时换掉配置里的整段路径，和答应过「以后都行」的目录。对话和待批准的事里提到的路径不改。
* **版本**：清单有自己的格式号；备份比这里的 yoyo 新就不导，先更新。反过来可以，开库时会补上新加的表。
* **不开给 agent**：导回来会换掉所有东西，存出来的文件里是全部对话。

## 不接桌宠跑

`"stage": "console"` 把台词打印成 `[动作] 文字`，不占锁，没有菜单、对话记忆和右键对话，工作状态是空的。语音可以不配：没有 Fish 的密钥就只出字。不在 macOS 上不播放声音、不做配音，按键助手也不起；`listen.enabled` 缺省是关的，听写要 macOS 的 ffmpeg。在任何机器上都能跑，用一个单独的数据目录和配置，就不会碰到平时的库：

```sh
YOYO_HOME=/tmp/yoyo-dev YOYO_CONFIG=/tmp/yoyo-dev/config.json pnpm once
```

测试里用 `createApp(config, paths, overrides)` 换掉任意一项服务；`src/runtime/testing.ts` 有内存里的替身（含只记调用的导演），不联网、不开子进程。编排器跑 ctx 的契约测试 `describeOrchestratorContract`，见 `orchestrator.test.ts`。

[^ports]: 端口
[^container]: 组装根
[^context]: 上下文接线
[^compose]: 一轮的请求
[^agents]: agent 配置
[^enhance]: 语音后处理
[^harness]: Harness
[^orchestrator]: 编排器
[^mcp]: MCP 接线
[^permit]: MCP 工具的开关
[^questions]: MCP 服务器中途的提问
[^logins]: MCP 登录的令牌
[^keychain]: 钥匙串
[^asked]: 要主人填的项
[^sandbox]: MCP 沙箱
[^backup]: 备份和换机
[^channel]: 对话渠道
[^director]: 导演
[^daemon]: 常驻循环
[^client]: dsh-pet 客户端
[^pet]: 桌宠入口
[^patch]: dsh-pet 补丁
[^memory]: 记忆接线
[^pacer]: 碎碎念间隔
