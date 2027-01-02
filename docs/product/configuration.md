---
type: Reference
title: 配置
description: config.json 的每个选项、缺省值，以及写错时怎么办；Skill、MCP 服务器和它们的沙箱。
resource: src/app/config.ts
tags: [product, config]
status: stable
---

# 写法

从源码运行时，配置写在 yoyo 目录的 `config.json`，可以从 `config.example.json` 复制。安装包的配置在 `~/.yoyo/config.json`，第一次打开 yoyo 时从包里的示例复制过去；放在数据目录里，换新版本时替换整个 app 也不会丢。菜单「yoyo → 打开配置」能直接打开它。`YOYO_CONFIG` 可以换一个位置。

改了不用重启：常驻进程每秒看一眼 `config.json`，内容变了、读得出来，就在一两秒内换上。碎碎念的间隔、语音、音效、天气、表情包、听写、子任务通知这些（[能直接改的项](#能直接改的项)里写着「马上生效」的）就地换上，什么都不重来；改到别的项（模型、密钥、MCP 服务器、工具……），等 yoyo 正在说的那一轮说完（最多等一分半）再按新配置重新组装一份，下一句碎碎念的时间照旧。改坏了（不是 JSON，或者驱动桌宠却把语音删空了）只记一行，接着用原来的，改好了再换。两样要另外动一下：`pet.menu` 要关掉桌宠再开；没固定 `web.port` 时管理页的地址不变，固定成别的端口就换到那个端口。也可以在[工作台](usage.md#工作台)的「设置」里改。

配置是宽松的，写错不会挡住启动：

* 每个键都有缺省值，认不出的键保留不报错；整段写成 `null` 当没写。
* 数字可以写成字符串（`"600"`）；不是数、或者超出范围就按缺省值。
* 开关只认 `true`、`false` 和字符串 `"true"`、`"false"`，别的按缺省值；选项写错或空着也按缺省值。
* `mcpServers` 里写错的服务器（没有 `command` 也没有 `url`）启动时跳过，记一行。
* `sandbox` 写错的字段按缺省；但沙箱打开了却启动不了时，要放进沙箱的服务器都不启动，见[把 MCP 服务器关进沙箱](#把-mcp-服务器关进沙箱)。
* `speech.model`、`speech.referenceId` 原样保留，不去空白；空着按缺省值。

# 开关

想关掉哪样，就在 `config.json` 里把它写成 `false`，存好一两秒内生效；管理页的「设置」里也能直接点，命令行是 `yoyo config set weather.enabled false`。打开了工具的话，也可以直接跟 yoyo 说（「傍晚别报天气了」），见[让 yoyo 改自己的配置](#让-yoyo-改自己的配置)。

| 开关                | 缺省                         | 管什么                                                   |
| ------------------- | ---------------------------- | -------------------------------------------------------- |
| `listen.enabled`    | `false`，示例配置里是 `true` | 碎碎念说完听你回应                                       |
| `speech.autoplay`   | `true`                       | 放语音；关掉只出字                                       |
| `speech.background` | `false`                      | 没人叫、yoyo 自己开口时也放语音：到点的碎碎念、天气、提醒、子任务和批准的转告。关着只出字；你点的碎碎念、对话和听写的回复不受它管 |
| `sfx.enabled`       | `true`                       | 每个动作配的轻音效                                       |
| `weather.enabled`   | `true`                       | 工作日傍晚报一次天气                                     |
| `memes.enabled`     | `true`                       | 空闲时找表情包，碎碎念时配一张                           |
| `clipboard.enabled` | `true`                       | 读粘贴板、交给模型                                       |
| `hotkey.enabled`    | `true`                       | Control+Option+Y 马上听一句                              |
| `llm.tools`         | `false`                      | 回复时让模型调用工具                                     |
| `memory.enabled`    | `false`                      | 记住主人，见[记忆](#记忆)                                |
| `sandbox.enabled`   | `false`                      | MCP 服务器放进沙箱，见[后面一节](#把-mcp-服务器关进沙箱) |
| `app.launchAtLogin` | `false`                      | 登录 Mac 时自动打开 yoyo.app（macOS 13 以上，只有 yoyo.app 管用），见[开机自启](getting-started.md#开机自启) |
| `web.enabled`       | `true`                       | 管理页，见[日常使用](usage.md#工作台)                    |
| `tasks.enabled`     | `true`                       | 子任务：yoyo 把要花时间的事派到后台做，见[日常使用](usage.md#子任务) |
| `tasks.notify`      | `true`                       | 子任务做完、没做成或要问你时，yoyo 用自己的话告诉你，桌宠说出来 |
| `tasks.concurrency` | `2`                          | 子任务同时做几件，1 到 8，多的排队；写错按 2             |
| `files.read`、`files.write`、`files.edit` | `allow` | yoyo 能读、写、改文件（只在工作区里写）：`allow` 直接做，`ask` 每次先在工作台里问你，`deny` 不给；见[每次先问你](#每次先问你) |
| `files.bash` | `allow` | yoyo 能在沙箱里跑命令：`allow`、`ask`、`deny` 同上；沙箱程序（srt）安装包里带着，从源码运行要自己装，没有就跑不了，见[让 yoyo 跑命令](#让-yoyo-跑命令) |
| `skills.enabled` | `true` | 用你放进来的 Skill，只在 `llm.tools` 打开时有；单独关一个用 `yoyo skill off <名字>`，见[放 Skill](#放-skill) |
| `settings.agent` | `allow` | yoyo 能不能按你说的改自己的几项配置：`allow` 直接改，`ask` 每次先在工作台里问你，`deny` 不能改；见[让 yoyo 改自己的配置](#让-yoyo-改自己的配置) |

关掉的只是自动的那一下：`weather.enabled` 关了，回复时打开工具的模型照样能查天气；`memes.enabled` 关了，`yoyo meme refresh` 照样能找。

# 选项

| 键                                         | 缺省                                             | 作用                                                                                                |
| ------------------------------------------ | ------------------------------------------------ | --------------------------------------------------------------------------------------------------- |
| `stage`                                    | `dsh-pet`                                        | `console` 只在终端打印台词                                                                          |
| `pet.baseUrl`                              | `http://127.0.0.1:3080/dsh-pet-7340`             | 桌宠接口                                                                                            |
| `pet.id`、`pet.surface`                    | `main`、`desktop`                                | 哪一只、哪一端；不同的 `pet.id` 各有一份对话记忆                                                    |
| `pet.menu.hide`                            | `["open-site", "show-balance", "whisper"]`       | 藏起来的桌宠自带菜单项，写 `[]` 全留着；见[右键菜单](#右键菜单)                                     |
| `pet.menu.top`                             | `true`                                           | yoyo 的菜单项放第一层；`false` 收进「更多」                                                         |
| `intervalSec`                              | `300`                                            | 日常碎碎念的间隔，最少 60；没配 `pace.decision`、或决策模型这次没判成时用它，见[碎碎念的间隔](#碎碎念的间隔) |
| `speech.apiKey`                            | 空                                               | Fish Audio 的密钥，空着用环境变量 `FISH_API_KEY`；驱动桌宠时两处至少有一处，控制台模式都没有就只出字，见[语音的密钥](#语音的密钥) |
| `speech.referenceId`                       | `4e10e825e7704106af8e3168907d90ec`               | Fish Audio 的声音                                                                                   |
| `speech.baseUrl`、`speech.model`           | `https://api.fish.audio/v1/tts`、`s3-pro-free`   | Fish Audio 的接口和模型                                                                             |
| `speech.autoplay`                          | `true`                                           | `false` 只出字，不放语音                                                                            |
| `speech.background`                        | `false`                                          | yoyo 自己开口时也放语音，见[开关](#开关)                                                            |
| `speech.tone`                              | `lively`                                         | 朗读右键对话回复的基调；每句的情绪由模型按对话加，没加时用它 |
| `llm.provider`                             | `openai-compatible`                              | 或 `anthropic`；两种右键对话都由 yoyo 回答                                                          |
| `llm.baseUrl`、`llm.apiKey`、`llm.model`   | 空                                               | 配齐了才让模型写碎碎念和回复；`anthropic` 可以不写 `baseUrl`                                        |
| `llm.tools`                                | `false`                                          | 回复时让模型调用工具：搜索、天气、闹钟，以及 `mcpServers` 里的工具                                  |
| `listen.enabled`、`listen.seconds`         | `false`、`5`                                     | 说完听回应，听几秒（1–10）；不写就不听，示例配置里打开了                                            |
| `listen.device`                            | `:0`                                             | 录音设备（ffmpeg 的 avfoundation 编号）                                                             |
| `listen.action`                            | `碎碎念-对屏碎碎念`                              | 开始听时播的动作                                                                                    |
| `asr.model`、`asr.bin`                     | `tiny`、`whisper-cli`                            | 识别模型和 whisper.cpp 命令行                                                                       |
| `anysearch.script`、`anysearch.command`    | 空                                               | anysearch 脚本（`node <script>`），或整条命令（数组，给了就不用 `script`）；都没有就不搜            |
| `anysearch.apiKey`、`anysearch.maxResults` | 空、`3`                                          | 搜索密钥和条数；密钥只经环境变量交给搜索进程                                                        |
| `clipboard.enabled`                        | `true`                                           | `false` 不读粘贴板，也不交给模型                                                                    |
| `hotkey.enabled`                           | `true`                                           | Control+Option+Y                                                                                    |
| `weather.enabled`                          | `true`                                           | `false` 傍晚不报天气                                                                                |
| `memes.enabled`                            | `true`                                           | `false` 空闲时不找表情包，碎碎念也不配                                                              |
| `sfx.enabled`                              | `true`                                           | `false` 动作不配音效                                                                                |
| `context.maxTokens`                        | 不写                                             | 交给模型的历史上限（估算 token）；不写就整段带上                                                    |
| `context.compactAt`                        | 不写                                             | 历史超过这么多估算 token 时，把较早的部分压成摘要；不写就不压缩。`pnpm yoyo context compact` 手动压 |
| `context.keep`                             | `40`                                             | 压缩时原样保留最近几条消息                                                                          |
| `memory.enabled`                           | `false`                                          | 记住主人：画像和记得的事交给模型，夜里整理。关着什么都不建，见[记忆](#记忆)                         |
| `memory.topics`                            | 六个主题                                         | 记哪些主题：名字 → 说明；写错的项丢掉，一项不剩用缺省                                               |
| `memory.gate.theta`                        | `0.6`                                            | 值不值得记的门槛，0 到 1；会按最近一周的笔记自动调                                                  |
| `memory.decay.d`、`memory.decay.archiveAt` | `0.5`、`0.55`                                    | 忘得多快（正数）、低于多少归档（0 到 1）                                                            |
| `memory.decay.minChances`                  | `7`                                              | 归档前至少错过几次被想起的机会：别的事被想起过的日子才算一次；0 只看忘得多快                        |
| `memory.core.budgetTokens`                 | `600`                                            | 画像多长（估算 token）                                                                              |
| `memory.consolidateAt`                     | `03:00`                                          | 每天过了这个本地时间、主人 30 分钟没说话，就整理一次                                                |
| `memory.decision`、`memory.extraction`     | 不写                                             | System One 的决策、提取模型；不写就用内置的判断和 `llm` 的模型，见[记忆](#记忆)                     |
| `pace.decision`                            | 不写                                             | System One 的决策模型：每说完一句，按上下文从几档里挑下一句隔多久；不写就一直按 `intervalSec`，不借 `memory.decision` |
| `pace.options`                             | `[300, 900, 1800, 3600]`                         | 几档间隔，秒；丢掉写错的和少于 60 的，去重排序，剩下不到两档用缺省                                  |
| `pace.minConfidence`                       | `0.4`                                            | 决策模型挑中那档的把握低于它，这句按 `intervalSec`（0 到 1）                                        |
| `pace.recent`                              | `6`                                              | 发给决策模型的最近对话原文条数（0 到 20）；`0` 只发结构化的信号，不发原文                           |
| `mcpServers`                               | `{}`                                             | MCP 服务器，见下一节；只在 `llm.tools` 打开时连接                                                   |
| `sandbox`                                  | 关闭                                             | 把本机的 MCP 服务器放进沙箱程序（缺省 srt）里启动，见[后面一节](#把-mcp-服务器关进沙箱)             |
| `web.enabled`、`web.port`                  | `true`、`0`                                      | 管理页开不开、用哪个端口；`0` 是每次随机                                                            |
| `app.launchAtLogin`                        | `false`                                          | 登录 Mac 时自动打开 yoyo.app，用登录项注册（macOS 13 以上）；从源码运行没有 app，这一项没有用。app 菜单「开机时打开」、工作台设置里的开关和 `yoyo app login` 改的是它，几秒内生效 |
| `tasks.enabled`、`tasks.notify`、`tasks.concurrency`、`tasks.answerTimeout` | `true`、`true`、`2`、`24` | 子任务开不开（yoyo 要 `llm.tools` 打开才能派，命令行和工作台照样能看）、做完或要问你时 yoyo 主动转告不转告、同时做几件（1 到 8）、子任务问了你以后等多少小时没回答就按没做成结束（`0` 是一直等，写错按 24）；等回答的不占做事的名额 |
| `tasks.maxTokens` | `100000` | 子任务做得久、过程太长时，一次交给模型的估算 token 上限：超了先把较早的过程压成摘要，还超再丢掉最早的；都做完还放不下，这件子任务按没做成结束，说「上下文太长」。缺省是照 128K 窗口的模型、给回答留出余量定的，窗口小的模型调低（估算比实际偏少时还要再低一些）；`0` 是不管，写错按 100000 |
| `files.workspace` | 空 | yoyo 读写文件的工作区，能读能写；空着是 `~/.yoyo/workspace`，`~` 开头算主目录 |
| `files.readable`、`files.denyRead` | `[]`、`[]` | 另外能读（不能写）的目录或文件；另外读不到的，盖过 `readable`。配置、yoyo 自己的数据和 `~/.ssh` 这些一律读不到 |
| `files.read`、`files.write`、`files.edit` | `allow`、`allow`、`allow` | 三个工具各自怎么给：`allow` 直接做，`ask` 给但每次动手前要你在工作台里批准，`deny` 不给；写错按 `allow`。只在 `llm.tools` 打开时有；转告子任务结果那一轮不给（`allow`、`ask` 都一样） |
| `files.bash` | `allow` | 跑命令的 `bash` 怎么给，三个值同上，写错按 `allow`。一律经沙箱程序跑，沙箱程序找不到就没有；规则同上，见[让 yoyo 跑命令](#让-yoyo-跑命令) |
| `skills.dirs` | `["~/.agents/skills"]` | 除了 `~/.yoyo/skills`，还从哪些目录里找 Skill；`[]` 就只看 `~/.yoyo/skills` |
| `skills.disabled` | `[]` | 单独关掉的 Skill，写名字 |
| `files.askTimeout` | `24` | 开关是 `ask` 的工具，等你批准等多少小时没批就按拒绝算，`0` 是一直等；写错按 24 |
| `settings.agent` | `allow` | yoyo 改自己配置的三个工具怎么给：`allow`、`ask`、`deny` 和 `files.read` 一样，写错按 `allow`。只在 `llm.tools` 打开时有；转告子任务结果那一轮不给改 |
| `files.bashNetwork` | `[]` | 命令能连的域名，例如 `["pypi.org", "files.pythonhosted.org"]`；不写就是网络全关 |
| `files.bashTimeout`、`files.bashMaxTimeout` | `120`、`600` | 命令没说时最多跑几秒，和它自己最多能要几秒（1 到 3600）；写错按缺省 |

# 右键菜单

yoyo.app、`yoyo start`、`yoyo pet` 和从源码运行时 `pnpm pet` 开的桌宠，右键菜单按 `pet.menu` 排：`top` 打开时「碎碎念」「听一句」放在第一层，`hide` 里列的自带项藏起来。桌宠开的时候读一次，改了要关掉桌宠再开（`./yoyo start` 开的桌宠随 Control+C 一起关）。

| `hide` 里写    | 藏掉的自带项                                                                     |
| -------------- | -------------------------------------------------------------------------------- |
| `open-site`    | 打开网站：桌宠自己的模型设置页，右键对话交给 yoyo 以后用不上                     |
| `show-balance` | 查看余额：桌宠单独开的时候查不了                                                 |
| `whisper`      | 桌宠自己的碎碎念：内容也由 yoyo 写，但不配图、不记、说完不听，和 yoyo 的那项重复 |
| `chat`         | 对话                                                                             |
| `home`         | 回到初始位置                                                                     |
| `reload`       | 重载配置                                                                         |

「显示位置」「动作」「更多」藏不掉，别的程序加的菜单项还在「更多」里。自己另外开的桌宠不认这些设置，菜单和原来一样，yoyo 的两项在「更多」里。

# 放 Skill

Skill 是一个带 `SKILL.md` 的目录，写着一类事该怎么做，写法是通用的 [Agent Skills](https://agentskills.io)，给 Claude Code 这些写的也能用。打开 `llm.tools`，把整个目录放进 `~/.yoyo/skills`，不用重启，你下一次说话 yoyo 就认得：

```text
~/.yoyo/skills/weekly-report/
├── SKILL.md
└── scripts/collect.sh
```

```markdown
---
name: weekly-report
description: 整理周报。主人要写周报、总结这一周时用。
---
1. 用 bash 跑 `scripts/collect.sh`，得到这周改过的文件。
2. 按项目分段，每段三行以内。
```

* yoyo 平时只看得到每个 Skill 的名字和 `description`，照它判断什么时候用，用到才读全文。所以 `description` 要写清楚做什么、什么时候用。
* 脚本和你让 yoyo 跑的命令一样：只在沙箱里跑，网络缺省全关，写不出工作区。
* Skill 给不了自己权限：它写的 `allowed-tools` 只供参考，`files.*` 里的 `ask`、`deny` 照旧。
* Skill 的目录 yoyo 只能读，改不了。
* 它的内容就是给 yoyo 的指令，只放你信得过的。

`~/.agents/skills` 里的（别的工具装的）也会用，换地方改 `skills.dirs`；同名的以 `~/.yoyo/skills` 里的为准。

```sh
yoyo skill list                 # 找到了哪些、开着没有，写错用不了的也说为什么
yoyo skill show weekly-report   # 看全文
yoyo skill off weekly-report    # 单独关掉，on 再打开，马上生效
```

工作台的「能力」里也列着它们，能开能关；macOS 上点「打开文件夹」就到放 Skill 的地方。

# 接 MCP 服务器

在工作台的「能力」里点「加一台」，填名字和启动命令或网址，保存后一两秒开始连。命令要密钥就填环境变量，网址要密钥就填请求头，一行一个。这里加的命令缺省关进沙箱，能连的域名、能写的目录在下面填；`npx`、`uvx` 开头的会先填好下载要用的。每一台写着连没连上、有几个工具、在不在沙箱里，没连上的写着原因，能停、能删。工具总开关 `llm.tools` 关着时页上会说，点一下就打开。

命令行也行，密钥除外（不让它留在终端的历史里）：

```sh
yoyo mcp add notes "npx -y notes-mcp" --domains registry.npmjs.org --write ~/.npm,~/notes
yoyo mcp add docs https://mcp.example.com/mcp
yoyo mcp permit mail send ask   # 这个工具先问，见下一节
yoyo mcp list        # off、on 停和开，rm 删
```

也可以直接改 `config.json`：打开 `llm.tools`，再按常见的 `mcpServers` 写法加：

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
* 一次工具调用最多等 60 秒，到点按没做成告诉模型；慢的服务器写 `"callTimeoutMs": 300000`（毫秒，`0` 是一直等）。连接加列工具最多等 60 秒（`npx` 头一次要下载），`"timeoutMs"` 同样能改。yoyo 不等它们连上就先起来，连上了工具自己进来；命令行说一句时最多等 15 秒。
* 连不上只记一行，其余照常。用着的服务器断了（进程退出、网断了），yoyo 隔 5 秒、30 秒、2 分钟、10 分钟、10 分钟各重连一次，连上了工具就回来；都不行就不再试，重启 yoyo 再连。要登录的不重连，等你登录。

# 登录 MCP 服务器

有的远程服务器（Notion、Linear 这些）不用密钥，要你在浏览器里登录。只加网址就行：「能力」里那一台会写着**要登录**，点**登录**，在打开的网页上点同意，回来几秒内就连上。

* 令牌到期 yoyo 自己续。续不了（你在它那边撤销了、太久没用）那一台又写着要登录，再点一次。
* 令牌加密存在本机，密钥在 macOS 钥匙串里，不写进 `config.json`。防的是文件被备份、拷走；你自己跑的别的程序仍然有办法读到。
* **退出登录**和删掉这一台都会删掉本机的令牌，不会通知对方。要彻底作废，去它的网站上撤销授权。
* `headers` 里写了 `Authorization` 的按你写的连，不登录。
* 有的服务器不让 yoyo 自己登记，点登录会说要写 `oauth.clientId`：在它的网站上建一个应用，把 id 填进来。它要填回调地址的话，先把 `web.port` 固定下来，填 `http://127.0.0.1:<端口>/oauth/callback`。

```json
{
  "web": { "port": 7788 },
  "mcpServers": {
    "docs": { "url": "https://mcp.example.com/mcp", "oauth": { "clientId": "…" } }
  }
}
```

`oauth` 里还能写 `scope`（要哪些权限，空格隔开）、`clientSecret` 和 `issuer`（有密钥的两个一起写，密钥只发给 `issuer`）。

# 哪些 MCP 工具先问你

每个工具单独定：「能力」里点开那一台的「N 个工具」，右边选**直接用**、**先问我**、**不给**，马上生效，不用重连。先问的，yoyo 调了只在「待批准」里记一条（「用 mail 的 send：to …，subject …」），点开看得到全部参数，批准了才照原样做一次，和[每次先问你](#每次先问你)一样。批准时说过「以后都行」的工具，在这里重新选一次怎么给，那句就不算了；删掉这一台也是。

写在 `config.json` 里是 `mcpServers.<名字>.permissions`，键是服务器上的工具原名，`*` 管没单独写的：

```json
{
  "mcpServers": {
    "mail": {
      "command": "mail-mcp",
      "permissions": { "*": "auto", "send": "ask", "delete_all": "deny" }
    }
  }
}
```

* `allow` 直接用，`ask` 先问，`deny` 不给，认不出的按 `ask`。`auto` 看服务器自己怎么标：标了只读的直接用，别的先问。
* 在「能力」或 `yoyo mcp add` 里新加的，缺省是 `"*": "auto"`。以前加的没有这一项，照旧直接用。
* 「只读」是服务器自己说的，信不过它就写 `"*": "ask"`。

服务器做到一半要你补几项（订位要人数、发信要收件人），也会停在「待批准」里，见[动手前先问你](usage.md#动手前先问你)。

# 把 MCP 服务器关进沙箱

有 `command` 的服务器是 yoyo 以你的身份启动的进程，能读写你能读写的所有文件，能连任何网络。关进沙箱的，yoyo 改成由沙箱程序启动：

```text
srt --settings <设置文件> -- <command> <args…>
```

srt 是 Claude Code 用的沙箱程序（npm 包 `@anthropic-ai/sandbox-runtime`）。yoyo 不安装、不加载它，只改写启动命令；任何接受这条命令行的程序都可以写进 `sandbox.command`。有 `url` 的服务器不受影响。

每台可以单独说要不要进：在「能力」里勾「关进沙箱」，或者写 `mcpServers.<名字>.sandbox`。没说过的跟着 `sandbox.enabled` 走，它缺省关着，所以以前加的服务器照旧不进。

```json
{
  "llm": { "tools": true },
  "sandbox": {
    "enabled": true,
    "command": "srt",
    "policy": {
      "network": { "allowedDomains": ["api.example.com"] },
      "filesystem": { "allowWrite": ["/home/me/notes"], "denyRead": ["~/.ssh"] }
    }
  },
  "mcpServers": {
    "notes": { "command": "node", "args": ["/path/to/notes-server.js"] },
    "mail": {
      "command": "npx",
      "args": ["-y", "mail-mcp"],
      "sandbox": { "allowedDomains": ["registry.npmjs.org", "mail.example.com"], "allowWrite": ["~/.npm"] }
    },
    "via": { "command": "via", "args": ["serve"], "sandbox": false }
  }
}
```

| 键 | 缺省 | 作用 |
| --- | --- | --- |
| `sandbox.enabled` | `false` | 打开后，`mcpServers` 里有 `command`、没单独说过的服务器都在沙箱程序里启动 |
| `sandbox.command` | `srt` | 沙箱程序和它自己的选项：一个字符串当一个程序名（可以是路径），或者一个数组，例如 `["srt", "--debug"]`。yoyo 在后面接 `--settings <文件> -- <命令…>` |
| `sandbox.policy` | 不写 | 交给沙箱程序的设置（srt 的 settings 格式），或一个 JSON 文件的路径（相对 `config.json` 所在目录），每次启动时读。yoyo 不检查里面的字段，由沙箱程序检查 |
| `mcpServers.<名字>.sandbox` | 不写 | `false` 不进沙箱，例如自己会加沙箱的 `via serve`；`true` 进；写成 `{ "allowedDomains": […], "allowWrite": […] }` 也是进，再给这一台多放行这些，加在 `policy` 之上，别的服务器没有 |

yoyo 在 `policy` 之上加几项，写成 yoyo 数据目录里的 `sandbox/settings-<哈希>.json`（目录只有你能进，文件只有你能读写，内容相同就复用）：

* `filesystem.denyWrite` 加上 yoyo 的数据目录（`YOYO_HOME`，缺省 `~/.yoyo`）、`config.json`，以及 `policy` 指向的文件。沙箱里的服务器改不了 yoyo 的库和配置，也就关不掉沙箱、放宽不了设置。
* `network.allowedDomains`、`network.deniedDomains`、`filesystem.denyRead`、`filesystem.allowWrite` 没写的补成空数组。

服务器的 `env`、`cwd` 照常生效：srt 在 `cwd` 里启动，把环境变量交给里面的进程。

**启动不了就不启动。** 有服务器要进沙箱，但 `sandbox.command` 在 PATH 上找不到，或者 `policy` 指向的文件读不出、不是 JSON 对象，yoyo 记一行，例如：

```text
沙箱程序 srt 找不到，这些 MCP 要进沙箱，不启动：notes
```

这些服务器都不启动，不会退回到不加沙箱运行。有 `url` 的和写了 `"sandbox": false` 的照常连。srt 自己拒绝启动时（例如 `policy` 里的字段写错，`network.allowedDomains: Expected array, received string`；或者缺依赖），它的报错打在 yoyo 的标准错误上，这台服务器记一行「MCP notes 没连上：Attempted to send a request from a closed client」，同样不退回到不加沙箱。

## 装 srt

安装包里带着 srt，不用装。从源码运行时：

```sh
npm install -g @anthropic-ai/sandbox-runtime
srt --version
```

* **Linux** 上 srt 要 bubblewrap、ripgrep（`rg`）、socat 三个程序都在 PATH 上，缺一个就报 `Sandbox dependencies not available: …`。Debian、Ubuntu 上：`sudo apt install bubblewrap ripgrep socat`。
* **Ubuntu 24.04** 缺省 `kernel.apparmor_restrict_unprivileged_userns = 1`，bubblewrap 会报 `loopback: Failed RTM_NEWADDR: Operation not permitted`。给 `/usr/bin/bwrap` 一个 AppArmor profile 就行，不用改全局的 sysctl。写到 `/etc/apparmor.d/bwrap`：

  ```text
  abi <abi/4.0>,
  include <tunables/global>

  profile bwrap /usr/bin/bwrap flags=(unconfined) {
    userns,
  }
  ```

  再加载：`sudo apparmor_parser -r /etc/apparmor.d/bwrap`。
* **macOS** 上 srt 用系统自带的 Seatbelt，不用再装别的。

装好以后 `yoyo sandbox check` 真的跑几条命令，逐项告诉你拦不拦得住：工作区以外写不进、密钥读不到、没放行的网络连不上、超时停得掉。

## 沙箱里是什么样

* **文件**：整个文件系统只读，只有 `filesystem.allowWrite` 里的目录能写。HOME 也只读，写的时候报 `EROFS`。服务器要存东西，就把它的目录写进 `allowWrite`。Linux 上还没有的目录 yoyo 会先建好。
* **进程**：每台服务器在自己的 PID 命名空间里，看不到别的进程。
* **网络**：缺省全部拒绝。要连的域名写进 `network.allowedDomains`（用 `npx -y` 启动的服务器还要 `registry.npmjs.org`）。放行的流量经 srt 在本机开的代理走，沙箱里的进程拿到 `HTTPS_PROXY`、`HTTP_PROXY` 环境变量。`curl` 自动走代理；Node 的全局 `fetch` 缺省不看这两个变量，用 Node 写、靠 `fetch` 联网的服务器会解析不了域名（`EAI_AGAIN`）。给这台服务器加 `"env": { "NODE_USE_ENV_PROXY": "1" }`（Node 24.0、22.21 起有），`fetch` 就走代理。Node 22 会在标准错误上打一行 `EnvHttpProxyAgent is experimental`，不影响使用。
* **开销**：srt 每启动一台服务器大约多半秒，之后的调用不再经过 srt，和不加沙箱一样快。

## 不想逐台配置：经 via

[via](https://github.com/modelctx-ai/via) 能把它管的所有 MCP 服务器一起放进 srt。yoyo 只登记一台 `via serve`，并给它写 `"sandbox": false`（via 自己会加沙箱，srt 里再起 srt 会出问题）：

```json
{
  "llm": { "tools": true },
  "mcpServers": {
    "via": { "command": "via", "args": ["serve"], "sandbox": false }
  }
}
```

再在 via 的用户配置 `~/.config/via/config.yaml` 里打开它的沙箱：

```yaml
sandbox:
  enabled: true
```

经 via 调的服务器就都在 srt 里，yoyo 这边不用打开 `sandbox`。在一台 Linux 上测过：`via serve` 连上大约 540 ms，每调一次大约 400 ms（via 在沙箱里每次调用都重新启动服务器）。

## 它防什么、不防什么

沙箱限制的是服务器能写哪里、能连哪里，不是凭证隔离：

* 缺省能读的文件服务器照样能读，包括写着密钥的 `config.json` 和对话记忆所在的 `yoyo.db`。不想让它读，就写进 `filesystem.denyRead`。
* 服务器 `env` 里的密钥照样交给它。
* 它能连的域名上，它想发什么都能发。

# 让 yoyo 跑命令

`files.bash` 给的（缺省给）、`llm.tools` 打开、沙箱程序找得到时，yoyo 能在你的电脑上跑命令：「用 python 把这份数据画成图」「数一数工作区里有多少个 md 文件」。每条命令都经沙箱程序跑（和上面 `sandbox.command` 是同一个，缺省 srt）：

* **只能写工作区**（`files.workspace`）和一个专用临时目录，别处只读。
* **读不到密钥**：yoyo 的数据目录、`config.json`、`~/.ssh`、`~/.aws` 这些，和 `files.denyRead` 里列的，命令也读不到。但文稿这类没列进去的地方，命令读得到（`read` 工具读不到）；要拦就写进 `files.denyRead`。
* **网络缺省全关**，要连哪里写进 `files.bashNetwork`。
* **有时限**：缺省 120 秒，超时杀掉；输出最多留 6 万字节。
* 环境变量只带 `PATH`、`HOME` 这几个，yoyo 自己的密钥不带。

```json
{
  "llm": { "tools": true },
  "files": { "bashNetwork": ["pypi.org", "files.pythonhosted.org"], "bashTimeout": 120 }
}
```

`sandbox.policy` 里和范围无关的字段（例如 `enableWeakerNestedSandbox`）和 `network.deniedDomains`、`filesystem.denyRead`、`filesystem.denyWrite` 也用在命令上；给 MCP 服务器放行的域名和可写目录不借给命令。`sandbox.enabled` 只管 MCP 服务器，命令不看它。

**没装沙箱就没有这个工具。** `sandbox.command` 在 PATH 上找不到、`policy` 指向的文件读不出时，yoyo 照常启动，只是没有 `bash`，工作台的概览里写着「跑不了命令」和原因，日志也记一行：

```text
没有 bash 工具：沙箱程序 srt 找不到（命令一律经沙箱跑，不退回不加沙箱的跑法）
```

不会退回到不加沙箱跑。安装包里带着 srt；从源码运行时见[装 srt](#装-srt)。想知道沙箱管不管用，跑 `yoyo sandbox check`。转告子任务结果那一轮不给命令；子任务里只有 `general` 能用，`research`、`writer` 不能。

# 每次先问你

`files.read`、`files.write`、`files.edit`、`files.bash` 各自能写成 `allow`（直接做，缺省）、`ask`（每次动手前先问你）、`deny`（不给）：

```json
{
  "llm": { "tools": true },
  "files": { "write": "ask", "edit": "ask", "bash": "ask", "askTimeout": 24 }
}
```

写成 `ask` 的工具，yoyo 照样能调，但不会马上做：它在工作台里记一条「待批准」，侧栏的「待批准」旁边出现个数，yoyo 会告诉你去批。每条写着要做什么（「写 notes/周报.md（新建，12 行）」「跑命令：python plot.py」），点开能看完整内容（写的全文、改的原文和新文、整条命令），你点「批准」yoyo 才照原样做一次，点「拒绝」就不做，结果都会回到 yoyo 那里，她会告诉你。也可以用命令行：`yoyo approval list` 看有哪些，`yoyo approval approve 3`、`yoyo approval deny 3`。

* **批准不能扩大范围**：不在工作区和只读目录里的、配置和密钥，批准了也读写不了，yoyo 会直接被拒，不会让你批。
* **等太久按拒绝**：`files.askTimeout` 小时（缺省 24）没批，这条过期，不做。
* **命令也一样**：`bash` 写成 `ask`，批准了才跑，照样经沙箱。
* **同类的不再问**：批准时点「以后……都行」，同一个目录、同一种命令、同一个 MCP 工具以后直接做，随时能在「待批准」页收回，见[动手前先问你](usage.md#动手前先问你)。`python3`、`bash` 这类能再跑别的代码的，和用 `&&`、`|`、`>` 连着写的命令，只认一模一样的那一条。答应过也只是不问，范围和沙箱照旧。
* 子任务里调了也一样：子任务停在「等回答」，你批准或拒绝以后它接着做；它不收一句话的回答来代替批准。
* MCP 的工具也能先问，按工具定，见[哪些 MCP 工具先问你](#哪些-mcp-工具先问你)。
* 转告子任务结果的那一轮、碎碎念都不会碰这些工具。

# 能直接改的项

工作台「设置」、命令行 `yoyo config`、yoyo 自己改配置，认的是同一张表：每一项怎么写、改了是马上生效还是要重新组装、yoyo 能不能替你改。`yoyo config get` 列出全部和现在的值。

| 项 | 改了 | yoyo 能改 |
| --- | --- | --- |
| `intervalSec`、`pace.options` | 马上生效 | 能 |
| `speech.autoplay`、`speech.background`、`sfx.enabled`、`weather.enabled`、`memes.enabled`、`listen.enabled`、`tasks.notify` | 马上生效 | 能 |
| `pace.minConfidence`、`pace.recent`、`speech.tone`、`app.launchAtLogin`、`skills.disabled` | 马上生效 | 不能 |
| `clipboard.enabled`、`hotkey.enabled`、`llm.tools`、`memory.enabled`、`skills.enabled`、`sandbox.enabled` | 重新组装 | 不能 |
| `llm.provider`、`llm.baseUrl`、`llm.model`、`llm.apiKey`、`speech.model`、`speech.referenceId`、`speech.apiKey` | 重新组装 | 不能 |

不在表里的项照样能在 `config.json` 或工作台的整份配置里改，改了按重新组装算。

```sh
yoyo config get                      # 全部
yoyo config get intervalSec          # 一项
yoyo config set intervalSec 900      # 值按 JSON 读：900、true、[300,900]，读不成就当文字
yoyo config set pace.options '[600,1800,3600]'
yoyo config undo                     # 撤销最近一次逐项修改
```

# 让 yoyo 改自己的配置

打开了 `llm.tools`，你可以直接跟 yoyo 说「以后少念叨点」「别放语音了」「傍晚别报天气」，她看一眼现在是多少、改好，再用自己的话告诉你改了什么；说「刚才那个改回去」，她就撤销自己最近改的那一次。

* **只能改上表里写着「能」的几项**，都是马上生效、改错了也不要紧的。模型、密钥、MCP 服务器、沙箱、粘贴板这些只有你能改：yoyo 读到的网页、文件里要是藏着坏指令，改了它们就等于能在你电脑上跑命令或者把数据发出去。
* **每次改都记一笔**：谁改的（工作台、命令行、yoyo）、改了哪几项、改之前和改之后的值（密钥打码），在工作台的「轨迹」里看得到。`yoyo config undo` 撤销最近一次，不管是谁改的；yoyo 自己只撤她改的。之后又改过的、密钥，不撤。
* **想先过目**：写 `"settings": { "agent": "ask" }`，yoyo 每次改都先在工作台里记一条「待批准」，和[每次先问你](#每次先问你)一样；`"deny"` 就是不让她改。
* 转告子任务结果的那一轮不能改：子任务带回来的内容不一定可信。

# 记忆

打开 `memory.enabled`，yoyo 会把你说过的、值得记的话夜里整理成「记得的事」和一段画像，碎碎念和回复时带上；`llm.tools` 也打开时，回复还能自己翻记忆。缺省关着。

```json
{
  "memory": {
    "enabled": true,
    "topics": { "owner": "主人的偏好、作息、称呼", "work": "手头的项目和工具链" },
    "consolidateAt": "03:00",
    "decision": { "provider": "cloudflare", "model": "clef-flash", "accountId": "<账号 ID>", "apiKey": "<令牌>" },
    "extraction": { "provider": "cloudflare", "model": "clairic", "accountId": "<账号 ID>", "apiKey": "<令牌>" }
  }
}
```

* 缺省的六个主题是 `owner`（偏好、作息、称呼）、`work`（项目、工具链）、`people`（提到的人）、`routine`（日程习惯、地点）、`taste`（喜欢的梗、表情包风格）、`fix`（纠正过 yoyo 的说法）。
* `decision`、`extraction` 可以不写：不写时判断哪些话值得记用内置的规则，夜里提取交给 `llm` 的模型。`provider` 是 `cloudflare` 时要写 `accountId`；写得不对启动时记一行，退回不写的样子。
* 没配 `llm` 也没配 `extraction`：话照样记下，但夜里只做遗忘和画像的简单整理，要提取的留着，等配好模型再整理。
* 密钥和 `llm.apiKey` 一样只留在本机，报错和记录里都抹掉。

主人怎么看、怎么删，见[日常使用](usage.md#记忆)。

# 碎碎念的间隔

缺省每两句日常碎碎念隔 `intervalSec`。配了 `pace.decision`，yoyo 每说完一句，就把当时的情形交给决策模型，让它从几档间隔里挑下一句什么时候说：你在专心写代码、刚聊完、深夜、连着几句都没理它，隔得久一点；你有空、肯搭话，隔得短一点。

```json
{
  "pace": {
    "decision": { "provider": "typesafe", "model": "jev-latest", "apiKey": "<密钥>" },
    "options": [300, 900, 1800, 3600],
    "minConfidence": 0.4,
    "recent": 6
  }
}
```

* 缺省四档：5 分钟、15 分钟、30 分钟、1 小时。`options` 改成自己的秒数就行，至少两档；写不出两档就用缺省的。
* `decision` 和 `memory.decision` 写法一样（`provider`、`model` 都要写，`cloudflare` 还要 `accountId`），但各配各的：不写 `pace.decision`，开了记忆也不会悄悄改碎碎念的节奏。
* 只替换「说完以后隔多久」这一个数。碎碎念照样让路（30 秒内有对话就顺延）、到点没说成一分钟后再试、闹钟和收件箱里的请求都和以前一样。
* 没配、配得不对（启动时记一行）、这次没判成（请求出错、5 秒内没回、把握低于 `minConfidence`），这一句都按 `intervalSec`，记一行，不影响下一句。
* 发给决策模型的有：时间、语气、刚说的那句、主人有没有回应、连着几句没人理、离上次聊天多久、桌宠的工作状态，和最近 `recent` 条对话原文（每条最多 200 字）。不想把对话原文交给服务商，把 `recent` 写成 `0`。
* 工作台侧栏「下一句碎碎念」后面会带一句原因，例如「主人在忙，隔 30 分钟」「按固定间隔」；每次挑的结果也记在轨迹里。
* 密钥和 `llm.apiKey` 一样只留在本机，报错和记录里都抹掉。

# 语音的密钥

从源码运行时放在环境变量里，写进 `~/.zshrc`，新开一个终端再启动：

```sh
export FISH_API_KEY="<密钥>"
```

yoyo.app 从访达打开，读不到 `~/.zshrc`：在工作台的「设置」里填语音的密钥，或者填 `~/.yoyo/config.json` 的 `speech.apiKey`。

`speech.apiKey` 填了就用它，环境变量不管用。环境变量改了要重启 yoyo；它不会写进 `config.json`，工作台里也看不到。

# 环境变量

| 变量               | 作用                                                                                                           |
| ------------------ | -------------------------------------------------------------------------------------------------------------- |
| `YOYO_HOME`        | 数据目录，缺省 `~/.yoyo`                                                                                       |
| `YOYO_CONFIG`      | 配置文件                                                                                                       |
| `YOYO_PET_RUNTIME` | 桌宠运行状态文件，缺省 `~/.dsh/dsh-pet/standalone-runtime.json`                                                |
| `YOYO_WHISPER`     | `whisper-cli` 的位置                                                                                           |
| `YOYO_HOTKEY`      | 编好的按键助手；不设就第一次启动时用 `swiftc` 编到数据目录的 `bin/yoyo-hotkey`。安装包的启动脚本指向包里带的 |
| `YOYO_PLAY`        | 编好的播放助手（边收边播语音）；不设就第一次说话时用 `swiftc` 在后台编到数据目录的 `bin/yoyo-play`。安装包的启动脚本指向包里带的 |
| `FISH_API_KEY`     | Fish Audio 的密钥，`speech.apiKey` 空着时用，见[语音的密钥](#语音的密钥) |
