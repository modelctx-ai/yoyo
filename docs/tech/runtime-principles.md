---
type: Architecture Decision
title: 运行时原则
description: yoyo 决定说什么和什么时候说，dsh-pet 只负责显示和做动作。
resource: src/runtime/orchestrator.ts
tags: [runtime, pet]
generated: { by: okf-docs-organizer/v0.2, at: 2026-10-23T13:00:00Z }
status: stable
sources:
  - id: orchestrator
    resource: src/runtime/orchestrator.ts
    title: 编排器
  - id: director
    resource: src/runtime/director.ts
    title: 导演
  - id: pace
    resource: src/kernel/pace.ts
    title: 碎碎念让路
  - id: pacer
    resource: src/brain/pace.ts
    title: 碎碎念间隔
  - id: context
    resource: src/brain/context.ts
    title: 上下文
  - id: enhance
    resource: src/brain/enhance.ts
    title: 语音后处理
  - id: channel
    resource: src/brain/channel.ts
    title: 对话渠道
  - id: settings
    resource: src/app/settings.ts
    title: 配置项表
  - id: settings-tools
    resource: src/brain/settings.ts
    title: 改配置的工具
---

# 边界

dsh-pet 保持官方行为。yoyo 只用它的占用锁、投喂文字、点名动作、状态、对话记忆、菜单、工作状态和独立模式的对话设置，都经 `@yoyo/dsh-pet` 调用。不改宠物仓库（右键菜单靠安装时打的补丁，见[架构](architecture.md#怎么用-dsh-pet)），也不调用 `POST /whisper` 和 `POST /chat`：那是桌宠自己的对话框和碎碎念用的，它们的模型请求再经网关回到 yoyo。[^director]

台词、语气、语音、天气、搜索、听写和日程都在 yoyo 里决定。上下文怎么存、怎么交给模型，用 ctx。

yoyo 里分两层：编排器决定什么时候、在哪个会话上跑一轮模型，什么时候开口；导演只管舞台上的动作（挑台词、合成、占锁投喂、播放、听、记下）。编排器实现 ctx 的 `Orchestrator`，每一轮经它交给 harness。[^orchestrator]

这里写每条行为背后要守的规则和实现位置。面向用户的说法见[功能介绍](../product/overview.md)。

# 什么时候开口

1. **日常碎碎念会让路。** 这是编排器的策略：30 秒内还有别的对话或提醒，日常碎碎念就顺延到那些话停下来之后 30 秒。中间又说话，再顺延一次。到点了却没说成（桌宠没开、锁被占着），隔一分钟再试，不每秒重来。收件箱里的请求、到点的提醒都算对话，说完也让后面的碎碎念让路。[^orchestrator] [^pace]
   **说完一句以后隔多久，由间隔员（`WhisperPacer`）定，编排器只认这个端口。** 没配 `pace.decision`（缺省），间隔员永远回 `intervalSec`，和以前一模一样；配了，每说成一句日常碎碎念，决策模型（System One，ctx 的 `DecisionModel`）看当时的情形，从 `pace.options` 的几档里挑一档：问一个 `score` 问题，档位从短到长，取概率最大的一档，低于 `pace.minConfidence` 算没把握。请求出错、5 秒没回、回的不是 `score`、没把握，这一句都退回 `intervalSec`，记一行，不影响拍子。决策只换掉「隔多久」这一个数：挑出来的间隔照样交给让路（`nextAfterSpeak`）；没说成的一分钟后重试、没开口（3 小时内的台词都说过了）、收件箱和提醒都不问决策模型。决策请求跑在一拍里，最多卡 5 秒。挑的结果存在 `state.lastPace`，管理页的侧栏显示，配了决策模型时也记进轨迹（`pace`）。[^pacer]
2. **同一句 3 小时内不重复。** 当前语气的句子用完了就换别的语气。预制句子都用完了，再用模型写一句。模型看到的是完整上下文，由 ctx 存在 `~/.yoyo/yoyo.db` 里，每只宠物一个会话 `pet:<id>`：用户和回复按原句保留，不截断；连续的碎碎念收成一条助手消息。这一刻的当前任务和粘贴板最近一条也交给模型，但不写进历史。编排器交给 harness 的每一轮都不记（`record: false`），说出口以后才由导演写进上下文；没说出口的句子（合成或投喂失败、和最近的话重复）不进上下文。听到并确认的话在跑回复之前先记，回复没生成出来，这句也留着。没配 `context.maxTokens` 就整段带上；配了 `context.compactAt` 才压缩：较早的部分压成一条摘要，最近 `context.keep` 条原样保留。右键对话的记录会并进这份上下文。常驻进程启动时，开拍子之前检查一次旧摘要有没有盖住后写进来的记录，有而且配了模型就重新压一次（命令行不做）。桌宠自己的对话记忆仍由它保存，用户配置里的 `chatMemoryRounds` 设为 200，避免只带着最近几轮。[^context]
3. **需要回应才听。** `listen.enabled` 打开、模型也配好时（`listen` 缺省关闭，和旧版一样不写就不听），碎碎念和模型现写的话念完，麦克风听 5 秒。一开始切到面向你的动作。素材里没有名为「侧耳听」的片段，默认用 `碎碎念-对屏碎碎念`，可以在 `listen.action` 里改。听写结果先在本机页面里确认：发送按钮倒计时 3 秒，没人动就用原文发送；鼠标、键盘或改字都会停下倒计时，等用户自己按发送或取消。天气播报和闹钟不听。主动听用右键 yoyo 分组里的「听一句」、`yoyo listen`，或 Control+Option+Y。
4. **桌宠的模型请求都由 yoyo 回答。** 右键「对话」仍是桌宠自己的输入框，但导演启动后，桌宠的模型地址改成本机网关，请求不转发出去：yoyo 用回复的 agent 跑完整的一轮（上下文全文、记忆、事实、工具、MCP、搜索），桌宠自己的人设和截断历史都不用。桌宠自带的「碎碎念」（缺省藏起来）也一样，交给 yoyo 的碎碎念 agent。桌宠拿到的密钥是每次启动新生成的本机令牌，真密钥只留在 yoyo 进程里。哪种 `llm.provider` 都这样接。右键对话也算在说话，日常碎碎念照样让路。桌宠还没开、接不上时，网关照开，每 30 秒再让桌宠接一次，日志只记第一次失败。自动碎碎念仍由 yoyo 发，不打开桌宠自己的周期碎碎念。需要重接时运行 `yoyo chat sync`。`speech.autoplay` 开着时，这种对话回复也会转成语音播放；yoyo 自己刚投喂的句子不重复念。设为 `false` 就只出字。[^channel]
5. **提问才搜索。** 听写像在问事实时才调用本机 anysearch。打开 `llm.tools` 以后不再先按问句搜，由模型自己决定要不要搜。密钥留在本机配置，不进仓库，也不出现在命令参数里。
6. **没事干可以去找表情包。** 离下一句日常碎碎念还有一段时间，就搜一套图，记在 SQLite 里。没搜成就隔 10 分钟再找。碎碎念大约四成会连同文字带上一张。天气和闹钟不带。找到或用上都会记一笔行为。`memes.enabled` 关掉就不找也不配。
7. **自动的那一下都能关。** 傍晚的天气（`weather.enabled`）、表情包（`memes.enabled`）、动作音效（`sfx.enabled`，关了也不记那一笔）、说完就听（`listen.enabled`），关掉只停掉自动的那一下：打开工具的模型照样能查天气，`yoyo meme refresh`、`yoyo listen` 照样能用。
8. **yoyo 能按主人说的改自己的几项配置，别的不碰。** 打开 `llm.tools` 时，回复的 agent 有 `get_settings`、`change_setting`、`undo_setting`（`settings.agent`：`allow` 直接改，`ask` 每次要主人批准，`deny` 没有）。能改的只有配置项表里标了 `agent` 的：碎碎念的间隔和几档间隔、语音、音效、天气、表情包、念完听回应、子任务通知，都是就地生效、改错了也不要紧的；`change_setting` 的参数结构就是从这张表生成的，路径不在里面过不了参数检查，写入时按来源再挡一次。模型、密钥、MCP 服务器、沙箱、粘贴板只给主人：yoyo 读到的网页、文件、子任务结果里可能藏着指令，能改它们就等于能在本机跑命令或把数据发出去。转告子任务结果的那一轮只给 `get_settings`。每次改都记一笔 `config-edit`（来源、路径、前后值，密钥打码），yoyo 只撤销自己改的；改了以后常驻进程就地换上，不打断正在说的这一轮。[^settings] [^settings-tools]

# 记下什么

联系人、日程、粘贴板、上下文、表情包、行为记录、说过的句子、地点和天气日期都在 `~/.yoyo/yoyo.db`。上下文在 ctx 的表 `ctx_entries` 里；旧版的 `context_items` 第一次启动时迁进去，改名成 `context_items_migrated` 留着；ctx 0.1 建的 `ctx_entries` 第一次启动时由 ctx-sqlite 把 `thread` 列改名成 `session`。做过的事包括说话、听写、搜索、提醒、顺延、定间隔（配了决策模型时）、配音、加联系人、加日程、粘贴板变化。记录里不写密钥。

粘贴板历史是 yoyo 运行期间看到的变化。这不是操作系统里更早的全部复制记录。最近一条会交给模型；`clipboard.enabled` 设为 `false` 就不读，也不交。

联系人现在只保存名字和对方的 yoyo 地址。以后用这个地址联系对方的 yoyo，现在还不发起连接。

日程可以是每天、每个工作日、每周某一天，或某一天一次。到点后 15 分钟内说一次。类型是 `work` 的到点不说，开一个子任务，当天之内都补，见[子任务](tasks.md#日程到点开的)。

# 声音

每个动作同时放一段大约两成音量的短配音，不盖过说话。写代码是轻轻的按键，伸懒腰是一声拉长，发呆几乎听不见。

语音合成走 Fish Audio。固定台词可以预先合成。天气和现写的句子第一次现合成，同一句再遇到就用缓存。

现合成的边收边播：`POST /v1/tts` 的响应是一段段到的 mp3，第一段到了就开始放，其余到一段放一段，到齐了存进缓存。收数据不等播放，没播（没占到舞台）也照样收完存下。第一段最多等 60 秒，开始以后 25 秒一点数据都没来算断了，整句多长不限；断在中间的，放完收到的再报错，不进缓存。

字不等声音：弹气泡前最多等 1.5 秒，有缓存、合成得快就一起出；来不及就先弹气泡、记下、放开舞台，声音到了再放，放完才轮到下一件事。`s3-pro-free` 的第一段实测要 16 到 23 秒，几个字的短句也一样（2027-01-01，7 次），所以现合成的句子多半是这样；固定台词先 `--bake` 就不用等。语音没合成出来、没放完都只记一行，字和记录照旧。

`afplay` 只认整个文件，所以另有一个播放助手 `play.swift`：从标准输入读 mp3，攒 0.4 秒开始放，放空了停下再攒。助手没编好、或者一点声音都没放出来（退出 3），就等整句收齐了用 `afplay`。

写回复的模型只写普通文字，怎么念是语音通道自己的事：回复定稿以后、合成之前，`SpeechEnhancer` 另调一次同一个模型，给它最近 12 条对话、主人刚说的话、语气的基调和这段回复，让它插进 Fish 的方括号标记，例如 `[empathetic]`、`[slightly worried]`、`[chuckling]`、`[break]`，写法照 [Fish 的文档](https://docs.fish.audio/developer-guide/core-features/emotions)。[^enhance]

- 只有真的要放出来、又是模型现写的话才过这一步：听写和右键对话的回复、模型写的碎碎念、`speech.background` 开着时的转告。预制台词、天气、提醒用写好的标签，不多调模型。
- 气泡、行为记录和上下文不经过它，里面没有标记；工作台的回复不念，也不经过。
- 去掉标记以后必须和原文一字不差，差一个标点都不用。改了原文、出错、8 秒没回来，就按基调念原文，记一行。
- 字不受影响，照旧最多等 1.5 秒；声音晚到的时间就是多出来的这一次模型调用。

没人叫、yoyo 自己开口的（到点的碎碎念、天气、提醒、子任务和批准的转告）缺省只出字、不合成，`speech.background` 打开才放语音。主人点的碎碎念、听写和右键对话的回复、`--once` 只看 `speech.autoplay`。

驱动桌宠时语音必须配好。控制台舞台可以不配，没配就只出字。播放和配音只在 macOS 上有；别的系统不播放，第一次要播时记一行。

[^orchestrator]: 编排器
[^pacer]: 碎碎念间隔
[^director]: 导演
[^pace]: 碎碎念让路
[^context]: 上下文
[^enhance]: 语音后处理
[^channel]: 对话渠道
[^settings]: 配置项表
[^settings-tools]: 改配置的工具
