# 文档更新记录

## 2027-01-02

* **更新** 安装包自带沙箱程序 srt（0.2.1）：[发版](tech/release.md)的包结构、各部分、`PATH`、冒烟测试和「为什么这样」跟上；[读写文件和跑命令](tech/files.md)加「试沙箱」，写明没有沙箱时工作台怎么说；[架构](tech/architecture.md)的目录加 `sandbox-check.ts`，[开发](tech/development.md)的 CI 加在 macOS 上试沙箱的流水线，[管理页](tech/web.md)的状态接口加 `bashProblem`。[配置](product/configuration.md)、[日常使用](product/usage.md)、[安装与运行](product/getting-started.md)写明安装包不用另装 srt，加 `yoyo sandbox check`。

## 2027-01-01

* **更新** 语音缺省用 Fish Audio 的 `s3-pro-free` 和一个缺省声音，密钥可以放在环境变量 `FISH_API_KEY`，现合成的句子边合成边播。[配置](product/configuration.md)的选项表和环境变量表跟上，新加「语音的密钥」一节；[安装与运行](product/getting-started.md)和 README 不再要求填 `referenceId`，写明播放助手怎么编译；[功能介绍](product/overview.md)、[数据](product/data.md)跟上。[运行时原则](tech/runtime-principles.md)的语音一条写明边收边播、断了怎么办、助手不能用时退回 `afplay`；[架构](tech/architecture.md)的目录、碎碎念的时序图和「给端口加一个实现」加 `stream`；[发版](tech/release.md)的安装包内容、环境变量和冒烟测试加播放助手；[开发](tech/development.md)的 CI 一节加 `macos.yml`。
* **更新** 自己开口时放不放语音单独有开关 `speech.background`，缺省关：[配置](product/configuration.md)的开关表、选项表和「能直接改的项」，[功能介绍](product/overview.md)、[运行时原则](tech/runtime-principles.md)的语音一条、[架构](tech/architecture.md)的时序图跟上。
* **更新** 气泡不再等语音：[运行时原则](tech/runtime-principles.md)写明先等 1.5 秒、来不及就先出字，第一段声音的时限放宽到 60 秒，和 `s3-pro-free` 实测的延迟；[架构](tech/architecture.md)的碎碎念时序图、记录一行和「加一个功能」跟上。
* **更新** 语音通道多一步后处理，按对话给要念的回复加情绪标记：[运行时原则](tech/runtime-principles.md)写明哪些话经过、怎么查、没加成怎么办；[架构](tech/architecture.md)的目录、「怎么用 ctx」和碎碎念时序图，[配置](product/configuration.md)的 `speech.tone`，[功能介绍](product/overview.md)跟上。

## 2026-11-20

* **更新** 跟上 ctx 在 modelctx-ai/ctx#53–#61 里、上次没跟的三处。[记忆](tech/memory.md)：`forget` 改走 ctx 的 `Memory.forget`（`forgetFact`），画像的历史版本一起删掉、按剩下的事实当场写一版，不再等夜里整理；命令表和运行时原则第 5 条跟上，「程序不能真删除」那句改成 yoyo 只退役、不用 ctx 的 `procedures.forget`。[管理页](tech/web.md)的 `DELETE /api/memory/facts/:id` 和「只做命令行也能做的事」一段跟上；日常使用的 `forget` 一条写明画像当场改、你改过的画像也会被换掉。
* **更新** [子任务](tech/tasks.md)「怎么跑」加第 5 步：每一轮开始前按 `tasks.maxTokens` 查上限，超了先用 `TASK_COMPACT_INSTRUCTIONS` 把较早的过程压成摘要、再裁剪，都放不下就按没做成结束（「上下文太长」，模型接口自己说装不下也是这句）；「还没做」加一轮里的二十步不查。[配置](product/configuration.md)的选项表加 `tasks.maxTokens`（缺省 100000，`0` 不管），`config.example.json` 跟上。
* **更新** MCP 跟上 ctx-mcp 的时限和断开：[架构](tech/architecture.md)的「接一个 MCP 服务器」写明 `timeoutMs`、`callTimeoutMs` 按服务器原样交给 ctx-mcp，断开后按 `RECONNECT_DELAYS_MS` 重连、一连上又断的接着往后排、关掉以后不再重连，ctx-mcp 的英文告警由 `mcpLogger` 换成中文；`sources` 加 `brain/mcp.ts`。[配置](product/configuration.md)的 MCP 一节加 `callTimeoutMs`、`timeoutMs` 和断开以后怎么重连。

## 2026-11-17

* **更新** 跟上 ctx 的记忆改动（modelctx-ai/ctx#61）：[记忆](tech/memory.md)的配置示例和配置表加 `decay.minChances`（缺省 7，和 ctx 一样；归档前要错过几个召回过别的事实的日子，`0` 只看激活度），「存在哪里」加检索用的 `memory_fact_terms`、`memory_fact_docs` 两张表；「夜里什么时候整理」写明一批失败不挡别的批次，日志和 `memory-consolidate` 带上没整理成、进了死信的条数，有死信用 warn；命令表的 `yoyo memory tail` 多一个状态「整理失败」。[配置](product/configuration.md)的选项表加 `memory.decay.minChances`，`config.example.json` 跟上。

## 2026-11-01

* **更新** yoyo 自己改配置、能就地生效的不重建（#38）：[管理页](tech/web.md)的「改配置」写明开关和表单是配置项表的子集、和命令行、模型共用 `editSettings`，行为记录改成带来源和前后值的 `config-edit`（不再记 `config-switch`、`config-fields`）、能撤销；「热加载」改写成按 `classify` 分就地换上和等主线程空下来再重建，`sources` 加 `app/settings.ts`。[运行时原则](tech/runtime-principles.md)加第 8 条：yoyo 能改哪几项、为什么别的只给主人、转告那一轮不能改，`sources` 加 `app/settings.ts`、`brain/settings.ts`。架构的目录表加 `app/settings.ts`、`brain/settings.ts`，`supervisor` 一行和「常驻进程」跟上。配置的「写法」写明哪些马上生效、哪些重新组装，开关表和选项表加 `settings.agent`，新加「能直接改的项」「让 yoyo 改自己的配置」两节；日常使用加「让 yoyo 改设置」一节，常用命令加 `yoyo config`。`config.example.json` 加 `settings`。

## 2026-10-30

* **更新** [发版](tech/release.md)补上 #32 里除签名公证以外的四项：流水线改成矩阵，`macos-15`（arm64）和 `macos-15-intel`（x86_64）各打一个 dmg，两个都打好了才由新的 `publish` job 挂到 Release（分开挂会抢着建 Release），`tools.sh` 按架构取（x86_64 不开 Metal、听写走 CPU，架构写进停放标记和 cmake 参数），冒烟测试加「程序的架构都是这台机器的」；`yoyo update check --json` 多带 Release 正文 `body`（截断到 4000 字），`yoyo update install` 在终端里每 5% 一行进度，`--json` 一行一个事件（`step`、`progress`、`done`、`error`）给外壳读，外壳的更新对话框显示可滚动的更新说明、安装时有进度条和百分比，「app 内更新」「app 外壳」「冒烟测试」跟上；新加「开机自启」（`app.launchAtLogin`，外壳自己读配置、每 3 秒看一眼文件变没变、macOS 13 以上用 `SMAppService`，菜单里「开机时打开」和设置页是同一项，新命令 `yoyo app login`）和「dmg 窗口」（背景图、图标位置、`dmg.sh`、访达用不了时退回不带布局的 dmg）两节，「为什么」加三条，「还没做」只留签名公证等。[安装与运行](product/getting-started.md)写 Intel 和 Apple 芯片各下哪个 dmg、更新时的进度和说明、新加「开机自启」；[配置](product/configuration.md)的开关表和选项表加 `app.launchAtLogin`，`config.example.json` 跟上；README 的快速开始跟上。

* **更新** 工作台的日程编辑、暂停和设置表单（#31 后一半）：[管理页](tech/web.md)接口表加 `PATCH /api/alarms/:id`（改字段和 `enabled`，规则同 `addSchedule`，改了时间点清掉 `lastFired`，记 `schedule-edit`、`schedule-pause`、`schedule-resume`）和 `PATCH /api/config/fields`（只改白名单里的表单项：`llm.*`、`speech.*`、`intervalSec`、`pace.options`、`pace.recent`，按项校验、写错 400 说是哪一项、带指纹、其余内容和键的顺序不动，密钥读出来是码、码或不交就不改、空是清掉），`GET /api/config` 多一个 `fields`；「改配置」一节写白名单和密钥的处理，「还没做」换成表单只放了常用几项、联系人没有编辑。[工作台](tech/workbench.md)加「日程和设置表单」一节，分期 W3 补上。命令行加 `alarm edit`、`pause`、`resume`，`alarm list` 行尾带编号、暂停的标「暂停中」（[命令原则](tech/cli-principles.md)的表和「改东西」一句跟上）；主线程加 `update_alarm` 工具（[架构](tech/architecture.md)跟上）。日常使用的工作台日程、设置和「闹钟和日程」的命令跟上。

* **更新** 工作台的流式回复、派子任务和往前翻（#31 前一半）：[管理页](tech/web.md)接口表加 `POST /api/chat/stream`（SSE，事件 `delta`、`done`、`error`，`done` 的整段回复和记进日志的是同一份）、`GET /api/tasks/:id/events`（子任务过程，有变化才推，结束推 `end`）、`GET /api/agents`（子 agent 类型）、`POST /api/tasks`（派子任务，规则同主线程，来源 `web`），`GET /api/context` 加游标 `before=<at>:<seq>` 和每条的 `seq`，`GET /api/activity` 加 `types`、`before`；新加「流式回复」一节写事件、增量从哪层拿（harness 外面包一层 `tapDeltas`，不改 ctx）、断开时怎么办、子任务过程为什么服务端每秒看一眼。[工作台](tech/workbench.md)加「流式回复」「派子任务」「往前翻」三节，分期 W3 改成已做，「还没定」里分页那条换成日志大了以后要不要加按 `(at, seq)` 取的接口。[子任务](tech/tasks.md)的工作台一段写 SSE 和「派一个」，「还没做」去掉工作台里派子任务。[架构](tech/architecture.md)的 `brain/harness.ts` 一行跟上。日常使用的工作台一节写边写边显示、往上翻、「派一个」。
* **更新** 碎碎念的间隔交给决策模型挑（#34）：[运行时原则](tech/runtime-principles.md)「什么时候开口」第 1 条补上间隔由谁定：新端口 `WhisperPacer`，没配 `pace.decision` 一直是 `intervalSec`（和以前完全一样，不多记一条），配了就在每说成一句以后问 System One 决策模型一个 `score` 问题，从 `pace.options`（缺省 5、15、30、60 分钟）里挑一档；出错、5 秒超时、回错、把握低于 `pace.minConfidence` 都退回 `intervalSec`，记一行；只换掉「隔多久」，让路、没说成一分钟后重试、没开口、收件箱和提醒照旧。配置的选项表加 `pace.decision`、`pace.options`、`pace.minConfidence`、`pace.recent`（发给模型的最近对话原文条数，`0` 只发结构化信号），新加「碎碎念的间隔」一节，`intervalSec` 一行写明什么时候用，`config.example.json` 跟上；不借 `memory.decision`。[管理页](tech/web.md)的 `status` 加 `lastPace`，工作台侧栏「下一句碎碎念」后面带一句原因，轨迹加「定了间隔」；[架构](tech/architecture.md)的 `kernel`、`ports`、`brain` 和一拍的第 6 步、[记忆](tech/memory.md)里 System One 模型的接线（挪到 `brain/system-one.ts`，两处共用）、日常使用跟上。
* **更新** [读写文件和跑命令](tech/files.md)加「先问」一节（#37 第三步）：`files.read`、`write`、`edit`、`bash` 的开关多一个值 `ask`，工具照样注册、模型照样能调，但每次动手前要主人在工作台里批准；缺省还是 `allow`，写错按 `allow`。批准请求存在新表 `approvals`（工具、摘要、完整参数、哪个子任务要的、状态 `pending` / `approved` / `denied` / `expired`、开始做的时间、结果、原因、交回的时间）。主线程那一轮不当场等：工具立刻回「要主人批准、还没做」，批准后常驻进程照原参数做一次，结果写回主会话（新事件 `approval`）并叫醒主线程转告，拒绝、过期也说一句；子任务复用「等回答」：建请求再 `askTask`，请求都有了结论才当作回答交回（`resumeTask`），在等批准的子任务不收一句话回答。范围先查，批准不能扩大范围，做之前再查一遍；`files.askTimeout`（小时，缺省 24，0 不过期）等太久按拒绝算；每次请求、批准、拒绝、过期、照做都记进轨迹；转告那一轮照旧不给这四个工具。[子任务](tech/tasks.md)加「子任务里的批准」一节，命令行表加 `yoyo approval`，「还没做」去掉已经做了的「用别的程序生成的文件」；[管理页](tech/web.md)接口表加 `GET /api/approvals`、`GET /api/approvals/:id`、`POST /api/approvals/:id/approve`、`deny`，`status` 加 `approvals`，`context` 加 `kind: approval`，任务详情加 `approvals`；[工作台](tech/workbench.md)加「待批准」一页（分期 W4）；[命令原则](tech/cli-principles.md)给 agent 的表加 `approval list`、`show`；架构的 `brain`、`features`、`runtime` 跟上。配置的开关表和选项表加 `ask` 和 `files.askTimeout`，新加「每次先问你」一节，`config.example.json` 跟上；日常使用加「动手前先问你」和命令；数据加 `approvals` 表。
* **更新** [子任务](tech/tasks.md)加「中途问主人」一节：子 agent 用 `task_ask` 问主人，子任务进入新状态「等回答」（`waiting`，算还开着、能取消、不占并行名额、重启后还在等），一轮停下不算没做成也不消耗轮次；问题和结束共用一条转告队列，`<task-notification>` 状态 `needs_input` 带 `<question>`，转告过记 `question_announced_at`，答了又问的新问题能再转告；主线程用 `task_answer` 按编号交回回答（每一轮的事实里列出在等的问题），工作台回答框和 `yoyo task answer` 也行，回答排队接着做、下一轮输入带「主人回答了：……」；`tasks.answerTimeout`（小时，缺省 24，0 不超时）等太久按没做成结束。状态、存在哪（`agent_tasks` 加五列）、工具表、规则、怎么跑、回到主线程、命令行和工作台、和 Claude Code 的对应、「还没做」跟上。配置的开关表和选项表加 `tasks.answerTimeout`，`config.example.json` 跟上；日常使用的子任务一节写怎么回答；[管理页](tech/web.md)接口表加 `POST /api/tasks/:id/answer`；[工作台](tech/workbench.md)的「子任务中途问主人」改成已做。
* **更新** [读写文件和跑命令](tech/files.md)（原「读写文件」）加「跑命令」一节：`bash` 一律经 srt 沙箱（复用 MCP 沙箱的找程序、改写命令行、写设置文件），沙箱设置怎么拼（`allowWrite` 只有工作区和专用临时目录，`denyRead` 照 `read` 读不到的位置，工作区在被挡目录里时 `allowRead` 放回，网络只放 `files.bashNetwork`，`sandbox.policy` 里给 MCP 的域名和可写目录不借给 bash），和 `read` 不一样的地方（读不限于工作区），环境变量只带几个，超时、输出上限、记进轨迹，没装沙箱就没有这个工具；谁有（`general` 有，`research`、`writer` 没有，转告那一轮不给）、交付物可以交命令生成的文件；「还没做」去掉 `bash`。配置的开关表和选项表加 `files.bash`、`files.bashNetwork`、`files.bashTimeout`、`files.bashMaxTimeout`，新加「让 yoyo 跑命令」一节，`config.example.json` 跟上；日常使用的「让 yoyo 读写文件」加跑命令；[子任务](tech/tasks.md)的类型表、交付物跟上；架构的 `brain` 目录表和沙箱一节跟上；索引、README 的技术文档表改名。
* **新增** [读写文件](tech/files.md)：主线程和子 agent 的 `read`、`write`、`edit` 做什么，能碰哪里（工作区、交付物、`files.readable`，数据目录、配置和密钥读不到，最具体的规则说了算，先解析成真实路径），写和改记进轨迹，谁有（转告那一轮去掉，`research`、`writer` 的清单），`task_deliver` 的 `path`，还没做的 `bash` 和「先问」。索引、README 的技术文档表加这一篇。配置的开关表和选项表加 `files.*`，`config.example.json` 跟上；数据加 `workspace/`；日常使用加「让 yoyo 读写文件」；[子任务](tech/tasks.md)的类型表（补上 #35 漏的 `yoyo`）、工具表、交付物、「还没做」跟上；架构的 `brain`、`features` 跟上。
* **更新** [子任务](tech/tasks.md)加「交付物」一节：`task_deliver` 交文件，只能写进自己那个目录（文件名只留最后一段，存时再挡一次），只交给在做的，单个 5 MB、一个子任务 20 个，同名换新，类型按扩展名、HTML 和 SVG 只给下载，写回主线程和 `<task-notification>` 带上交付物，子任务不删、交付物留着、一个个删。工具表、存在哪、命令行表（`yoyo artifact`）、工作台、「还没做」跟上。[工作台](tech/workbench.md)的交付物从提案改成已做，分期 W2 已做、W3 部分；[管理页](tech/web.md)接口表加四条交付物接口和 `status` 的 `app`、`reveal`，CSP 加 `blob:`；[命令原则](tech/cli-principles.md)给 agent 的表加 `artifact`、`search` 加 `files`；数据加 `artifacts/`；架构的端口、`features/tasks`、`storage` 跟上；日常使用的子任务一节和命令行跟上。
* **更新** [子任务](tech/tasks.md)改成几件一起跑：「怎么跑」写明同时做 `tasks.concurrency` 件、空位马上补、各自取消、退出时在做的都放回排队、共享数据（同时写不会写坏，一模一样的日程不重复加）；工具表的 `task_list`、`task_show` 换成 `yoyo` 工具；命令行表加 `--state`；工作台侧栏、「和 Claude Code 的对应」跟上，「还没做」去掉一次一件。配置的开关表和选项表加 `tasks.concurrency`，日常使用、架构跟上。
* **更新** [命令原则](tech/cli-principles.md)加第 10、11 条和「给 agent 用」一节：命令行是 yoyo 对外的能力层，标了 `agent` 的只读动作经 `YOYO_AGENT=1` 给 agent，yoyo 自己的 agent 经 `yoyo` 工具另起进程调；给 agent 的命令表，新加的 `yoyo search`。架构的目录表加 `cli/search.ts`、`app/cli.ts`，发版的启动脚本加 `YOYO_CLI`，日常使用的常用命令加 `search`。
* **更新** [子任务](tech/tasks.md)加「子 agent 类型」一节：内置 `general`、`research`、`writer` 各自什么时候用、给哪些工具；`~/.yoyo/agents/*.md` 的写法（照 Claude Code 的 `.claude/agents/*.md`：name、description、tools 支持 `*`、model，正文是指令）、覆盖和写错时怎样；子任务记下类型、旧库补列。工具表、命令行表、「和 Claude Code 的对应」跟上。日常使用、数据跟上。
* **更新** [子任务](tech/tasks.md)照 Claude Code 的后台子 agent 改「回到主线程」：结果写进主会话以后叫醒主线程，把 `<task-notification>` 交给回复的 agent 跑一轮，转告由桌宠说出来，模型出错才说固定的一句；上次没转告完的开始时补上。规则加「同一时间只有一项在做」。新加「和 Claude Code 的对应」一节。配置、日常使用、架构跟上。
* **更新** 工作台换成 yoyo 自己的外观：[工作台](tech/workbench.md)写明头像、主色、一列侧栏和设计稿在哪，对话、侧栏的子任务、记忆三条按新样子改写；管理页的「页面」写明头像怎么内联。
* **新增** [子任务](tech/tasks.md)：主线程派给后台子 agent 的事。结构化的部分（标题、目标、验收标准、todo、验收、结果、状态）各由谁写；存在 `agent_tasks` 表和 `task:<编号>` 会话；主线程和子 agent 两份注册表各有哪些工具；规则（交结果前查什么、跳过要原因、重新拆保留做完的）；怎么跑（一次一件、recover、催一句、最多 6 轮、取消、退出时放回排队）；怎么回到主线程（`task` 事件变成系统消息、桌宠说一声）；命令行和工作台；还没做的。索引、README 的技术文档表加这一篇。
* **更新** [工作台](tech/workbench.md)：「子聊天」的提案不做了，换成已做的子任务一节；交付物的提案改成按子任务存；分期改成 W0–W3 并标出已做的；「还没定」去掉已经定了的。
* **更新** 子任务跟上其余文档：日常使用加「子任务」一节和命令行的 `task`；功能介绍加「子任务」；配置的开关表和选项表加 `tasks.enabled`、`tasks.notify`；数据加 `agent_tasks` 表；管理页的接口表加三条子任务接口和上下文里的 `task`；架构的目录表加 `runtime/tasks.ts` 和 `features/tasks`，常驻循环和编排器的一拍跟上；README 的功能列表加一条。`config.example.json` 跟上。
* **新增** [工作台](tech/workbench.md)（提案，`status: proposed`，已做的部分以实现为准）：桌宠和工作台两种形态、同一份上下文和记忆；已经有的主聊天、聊天列表、心迹、日程、轨迹；工作台里聊一句走 `talk`、记进日志、不念；子聊天、子 agent 任务（`delegate`、后台跑、状态、取消、做完冒泡）、交付物（`deliver`、存放、面板）的提案和接口；分期 W0–W4；还没定的。索引、README 的技术文档表加这一篇。
* **更新** 管理页长成工作台：管理页的技术文档「做什么」「页面」改写，接口表加 `POST /api/chat` 和上下文的 `via`，写明 CSP 不许 `style` 属性。日常使用、功能介绍的「管理页」一节改名「工作台」，写明能打字聊、桌宠不念、状态在聊天列表下面、心迹和轨迹；安装与运行、配置里指向它的链接跟上；README 的功能列表改成「工作台」。
* **更新** [发版](tech/release.md)改成 yoyo.app 和拖动安装的 dmg：形态和目录结构、怎么发（Release 上挂 dmg 和 `.sha256`）、流水线；各部分加 app 外壳；启动脚本加 `YOYO_APP`；新加「app 外壳」（起常驻进程、窗口里放管理页、退出、没跑起来时、菜单、`app.pid`）和「app 内更新」（`yoyo update check`、`install`、`swap.sh` 每一步）；冒烟测试加外壳、`swap.sh`、跑完再验签名、挂上 dmg；「为什么」改写签名一条，加外壳很薄、窗口放管理页、只出 dmg、不用 Sparkle；「还没做」跟上。
* **更新** 安装与运行的「安装包」改成下载 dmg、拖进「应用程序」、第一次在「隐私与安全性」里点「仍要打开」、填配置再打开；新加「更新」「在终端里用」两节，对照表加「更新」一行。README 的快速开始跟上。
* **更新** 日常使用的「管理」和管理页写明用 yoyo.app 时在它的窗口里；命令行改用 `yoyo`。配置的「写法」、右键菜单跟上；数据加 `app.log`、`app.pid`、`updates/`；从旧版升级的「换成安装包」改成拖进「应用程序」。管理页的技术文档加 `yoyo web url` 和 app 的窗口；架构的读写位置加 `YOYO_APP`，目录表加 `src/app/update.ts`，右键「管理」跟上。索引跟上。

## 2026-10-29

* **更新** 配置热加载和在管理页改配置：管理页的技术文档加「改配置」「热加载」两节，接口表加 `/api/config` 三条，「还没做」去掉改配置；架构的「常驻进程」写明外层的 `supervise`。配置的「写法」写明改了不用重启、改坏了接着用原来的、`pet.menu` 和 `web.port` 的例外，「开关」改成存好一两秒内生效；安装与运行的「开关」、日常使用的管理页（加「设置」）、安装包的 README.txt 跟上。
* **新增** [管理页](tech/web.md)：做什么、在哪跑、安全（只听本机、Host、Origin、跨站、令牌、只收 JSON、CSP，令牌放在地址片段里）、接口表、页面怎么做、还没做的。索引和 README 的技术文档表加这一篇。
* **更新** 管理页跟上其余文档：日常使用的右键菜单加「管理」、新加「管理页」一节、常用命令加 `yoyo web open`；配置的开关表加 `web.enabled`，选项表加 `web.enabled`、`web.port`；功能介绍加「管理页」；README 的功能列表加一条。架构的分层图加 `web`，目录表加 `src/web`，常驻循环开管理页，`POST /menu/item` 一行加「管理」。运行时原则的「边界」写明菜单靠补丁、`POST /whisper` 和 `POST /chat` 是桌宠自己用的。
* **更新** 右键对话改由 yoyo 回答：架构的「右键对话」改成桌宠的请求交给编排器的 `chat` 跑回复的 agent（记忆、工具、MCP、搜索），只取最后一条用户消息、去掉配图清单，不写日志、问答照旧从桌宠并进来，算作说过话，55 秒取消，流式先回角色块；桌宠自带的「碎碎念」交给碎碎念的 agent；时序图重画；网关一行改成 `fetch` 换成 yoyo、哪种 `llm.provider` 都行；`POST /standalone-ai/settings` 一行加 `timeoutMs`。运行时原则第 4 条改写；记忆的 `lastTalk` 算上右键对话。功能介绍、配置的 `llm.provider`、README 跟上。
* **更新** 桌宠改用 npm 上上游发的 `dsh-pet`，右键菜单靠 yoyo 自带的补丁：配置的选项表加 `pet.menu.hide`、`pet.menu.top`，新加「右键菜单」一节（藏得掉哪些自带项、改了要重开桌宠、自己开的桌宠不认）；日常使用的「右键菜单」改成 yoyo 的两项在第一层、自带的三项缺省藏起来；安装与运行的「启动桌宠」改成 `pnpm pet`，另外要装的不再有 dsh-pet；README 的功能列表加一条，从源码运行加 `pnpm pet`。`config.example.json` 跟上。
* **更新** 架构：目录表加 `src/pet.ts`、`patches/` 和 `adapters/dsh-pet/patch.ts`；「怎么用 dsh-pet」写明桌宠从 npm 装、fork 只跟上游不改，补丁碰哪几处、`YOYO_PET_MENU` 怎么从 `pet.menu` 传到菜单页，`POST /menu/item` 一行跟上。开发：脚本加 `pnpm pet`、`pack:app` 是三个入口；新加「桌宠」一节（两处钉版本、peer 标成可选、怎么改补丁和升版本、上游已拆菜单文件）；CI 加上 deploy 桌宠的检查。发版：dsh-pet 不再检出和构建，改为按锁文件 `pnpm deploy`，Electron 版本取 dsh-pet 缺省下载的那个；启动脚本加 `YOYO_PET_ENTRY`，桌宠都经 `pet.mjs` 开；「为什么」加一条，「还没做」去掉固定 dsh-pet 版本。

## 2026-10-28

* **新增** 补上发版（提案，`status: proposed`，第一次推 tag 在真机上验证以后转为已实现）：推 `v*` tag 时 GitHub Actions 在 macOS 上打安装包并挂到 Release，手动跑只出构建产物；包的目录结构；yoyo 打成不依赖 node_modules 的单文件，Node、Electron、dsh-pet 独立模式、最小 LGPL ffmpeg、静态 whisper-cli、听写模型、按键助手各从哪来、怎么固定版本；启动脚本 `./yoyo` 设的环境变量、`start` 怎么开关桌宠、清隔离属性；冒烟测试查什么；为什么这样做；还没做的（Intel、签名公证、固定 ctx 和 dsh-pet 的 tag、单文件里依赖的许可）。索引和 README 的技术文档表加这一篇。
* **更新** 安装与运行改成两种装法：安装包（下载、解压、`./yoyo start`、配置在 `~/.yoyo/config.json`、换新版本替换目录）和从源码运行（原来的步骤，加上按键助手要 Xcode 命令行工具）；新加「开关」一节。README 的快速开始先写安装包。
* **更新** 配置：「写法」写明安装包的配置位置；新加「开关」一节，列出所有开关和缺省值，写明关掉的只是自动的那一下；选项表加 `weather.enabled`、`memes.enabled`、`sfx.enabled`；环境变量加 `YOYO_HOTKEY`。`config.example.json` 跟上。
* **更新** 功能介绍的音效、听你回应、天气、表情包各加一句怎么关；日常使用写明安装包用 `./yoyo`；数据加安装包的 `config.json`、`pet.log`，`models/` 和 `bin/yoyo-hotkey` 写明安装包怎么来；从旧版升级加「换成安装包」。
* **更新** 开发：工具链写明只有发版时构建、安装包里带着哪些程序；脚本加 `pnpm pack:app`；CI 加打包检查，并指向发版。架构：读写位置加 `YOYO_HOTKEY`，按键助手写明编好的直接用；编排器一拍的第 5 步和两张时序图注上 `memes.enabled`、`weather.enabled`、`sfx.enabled`；沙箱一节写明安装包的 `config.json` 在 `YOYO_HOME` 里。运行时原则加第 7 条「自动的那一下都能关」。

## 2026-10-27

* **更新** [更新记录](log.md)的条目标签从英文 `Update` / `Creation` 改成中文「更新 / 新增」，和 ctx 的 `docs/log.md` 一致；[开发](tech/development.md)「和 ctx 联调」里「记忆合进 ctx `main` 之前 CI 会红」的说明改成已合并后的写法。
* **新增** 补上 `AGENTS.md`：给人和 coding agent 的工作约定。文档的两类和 README 的边界、技术文档 frontmatter 各字段和脚注的写法、`proposed` 到 `stable` 的流程、`log.md` 记什么、`docs/` 不归格式化管；改代码时的依赖方向、改配置的四件事、密钥不进日志、测试不联网、依赖 ctx 未合并改动时 CI 会红的处理；提交信息的写法。开发的「文档」一节改指它。
* **更新** 配置加「把 MCP 服务器关进沙箱」：`sandbox` 的字段、yoyo 追加的设置、启动不了就不启动、装 srt 和 Linux 上的三个依赖、Ubuntu 24.04 的 AppArmor profile、沙箱里的文件、进程和网络（经代理，Node `fetch` 要 `NODE_USE_ENV_PROXY=1`）、经 `via serve` 的零改动路线、它不是凭证隔离。架构的目录表、常驻进程、执行环境跟上，「扩展」加「把 MCP 服务器关进沙箱」写做法和理由。索引、README、`config.example.json` 跟上。
* **更新** 记忆从提案改为已实现（`status: stable`），M0–M2 做完，M3 做了接线、没校准 `theta`。和提案不一样的地方以实现为准改了：碎碎念和回复各用一个记忆来源（`memory-whisper` 按当前任务召回，`memory` 按最近一条用户话召回），因为来源不知道这一轮是哪个 agent，两个 agent 的 `context.facts.sources` 由组装根给名单；天气和提醒由 `memorySessions` 在读日志这一层滤掉（`gate.entries` 挑不了 `meta`）；门控和整理都在后台跑，门控跳过时留到下一拍，整理失败当天不再试、成功记在 kv；过了 `consolidateAt` 当天都算，不是推到第二天；`yoyo memory consolidate` 不用模型，只做衰减归档和画像的缺省渲染；`forget` 对程序只能退役（ctx 没有删程序的方法）；`rules` 列没退役的程序并标出生效与否；`tail` 列状态（待整理、已整理、不记）。配置表写明每项的范围和写错时的处理，`decision`、`extraction` 是 `SystemOneSpec` 的写法，建模型出错记一行退回缺省。分期表加「状态」一列。
* **更新** 架构：目录表加 `brain/memory.ts`；常驻进程的一拍加第 8、9 步（门控、整理）；「和 ctx 组件的对应」的记忆一行去掉「提案」；「怎么用 ctx」的写入（`meta.kind`）、来源、事实（两份来源名单）、工具（`recall`）、执行环境跟上。开发：`overrides` 是七个包，加 `ctx-memory`，写明记忆要 ctx 带记忆的版本、合进 `main` 之前 CI 会红。索引的记忆一行去掉「提案」。
* **更新** 产品文档跟上记忆：功能介绍加「记住你」；配置的选项表加 `memory.*`，新加「记忆」一节；日常使用加 `memory` 命令；数据加 `memory_` 表和删除。README 的功能列表加一条，技术文档表加记忆。

* **新增** 补上记忆（提案，`status: proposed`）：机制在 ctx（`docs/memory.md`、ADR 0006），这里只写 yoyo 决定的事。桌宠记什么（六个主题：owner、work、people、routine、taste、fix）；哪些条目进门控（用户话、回复、右键对话并进来的；碎碎念、天气、提醒不进）；门控在拍子末尾异步跑；画像和召回经来源 `memory` 给两个 agent，位置和现有事实一样（碎碎念 `prompt`、回复 `instructions`），`recall` 工具只给回复且要 `llm.tools`；巩固在 `memory.consolidateAt`（缺省 03:00）且 30 分钟没对话时跑；存在 `yoyo.db` 的 `memory_*` 表；`config.json` 的 `memory` 一节；`yoyo memory` 命令（core、facts、history、rules、forget、consolidate、tail）；运行时原则五条；分期 M0–M3 和各期依赖的 ctx 包。索引加这一篇；架构的「和 ctx 组件的对应」加记忆一行。
* **更新** 架构「怎么用 dsh-pet」的 `POST /menu/item` 注明 `target: 'desktop'` 是照 dsh-pet 源码用的，`openapi.yaml` 里还没写。其余接口对照 dsh-pet `dfc0396` 核对过，都一致。
* **更新** 开发的「和 ctx 联调」补三条：要的是 ctx `main`（0.3.x），`link:` 不看版本范围；核心包的 `zod` peer 由 yoyo 的 `zod` 满足；`ai` 只在测试里用。CI 写明 ctx 取 `main` 最新提交、不固定版本。ctx 0.3 里删掉的弃用别名（`thread`、`ContextStore`、`add(name, tool)` 等）yoyo 都没用到，不用改。

## 2026-10-26

* **更新** 跟上 ctx 0.3（会话位置、消息格式、`AgentSpec.context`）。架构：事实的收法和位置写进两个 agent 的 `context`（碎碎念 `prompt`、回复 `instructions`），harness 直接用上下文的 builder；`yoyo context tail` 和桌宠对话按 `(at, seq)` 排；迁移加上 schema 3；新加「旧摘要」一行（常驻进程启动时、开拍子之前重新压缩被旧摘要盖住的记录，没有模型记警告，命令行不做）。运行时原则、开发（依赖 `^0.3.0`）同步；从旧版升级加「从上一版升级（ctx 0.3）」：先停常驻进程，库结构自动升级，旧版读不了。碎碎念最后一条用户消息里，事实和「请再说一句碎碎念。」之间由一个换行变成一个空行（builder 接提示的写法），其余交给模型的指令、消息和事实不变。
* **更新** 删掉绕开 ctx 缺口的代码（ctx 已合并「版本化迁移」和「小缺口」两处修复）。架构的「报错」改成直接读 `RunResult.error` 的 `statusCode`、`responseBody`，不再包一层模型记原始错误；「迁移」改成由 `createSqliteStore` 打开库时升级（`thread` 列改名、schema 升到 2），yoyo 只剩旧表 `context_items` 的迁移。运行时原则同步。用户可见的行为和文案不变。
* **更新** 编排改成实现 ctx 的 `Orchestrator`。架构：分层图和目录表加上编排器（`runtime/orchestrator.ts`）、harness（`brain/harness.ts`）和 agent 配置（`brain/agents.ts`）；「常驻进程」改成编排器、harness、导演、常驻循环各管什么和调用关系，拍子由编排器打；新加「和 ctx 组件的对应」；「怎么用 ctx」加上 agent、一轮、事实、报错的新做法；两条数据流改成编排器提交 → harness 跑 → 导演表演 → 记录；扩展里的「要开口」「要跑模型」跟上，工具例子改用 `addTool`。运行时原则：让路和记录写到编排器上，`resource` 改指编排器。索引的架构一行跟上。用户可见的行为和文案不变。
* **更新** 跟上 ctx 0.2（机械迁移）。架构的「怎么用 ctx」：线程改叫会话（`sessionFor`），记录写明 `record: false` 连 `ctx.run.*` 也不写，工具用 `addTool`、MCP hub 经 `executors` 交给上下文，压缩写明框架事件 `ctx.*` 不计入阈值、`context tail` 不列，迁移加上 `ctx_entries.thread` 列改名（`migrateSessionColumn`）。运行时原则的线程改成会话。开发里的 `overrides` 列出六个包（新加 `ctx-protocol`），版本改成 `^0.2.0`。从旧版升级加「从上一版升级（ctx 0.2）」：更新 ctx、对话记忆自动改名迁移。

## 2026-10-23

* **新增** 补上命令原则和运行时原则。顶层索引只链到这两篇。
* **新增** 代码改成分层的 TypeScript 工作区以后，补上架构：分层和依赖方向、各目录做什么、yoyo 怎么用 ctx 和 dsh-pet、三条数据流、扩展方法。索引加上这一篇，三个仓库的分工改指 ctx 仓库的 `docs/repos.md`，不在这里另写。
* **更新** 命令原则和运行时原则改指新的源文件（`src/cli/commands.ts`、`src/cli/registry.ts`、`src/runtime/director.ts`、`src/kernel/pace.ts`），并跟上行为变化：上下文存进 ctx 的表，桌宠右键对话拿本机令牌，粘贴板进提示词，压缩按配置才做，命令用到什么才打开什么。
* **更新** README 按新目录重写：要求、安装 ctx、pnpm 脚本、完整的配置表、数据位置、老用户要知道的变化。
* **更新** 跟上一轮修正：配置和旧版一样宽松（写错按缺省值，`listen` 缺省关闭，`mcpServers` 写错的服务器跳过）；控制台舞台不要求语音，别的系统不播放；对话渠道接不上时每 30 秒再接；压缩有 60 秒超时；按键助手由组装根给；`node src/main.js` 照旧能用。
* **更新** 文档分成产品和技术两类。README 只留产品介绍、快速开始和文档入口。原来 README 里的内容拆进 `product/`：功能介绍、安装与运行、日常使用、配置、数据、从旧版升级；脚本、工具链、ctx 联调和 CI 进 `tech/development.md`。架构、命令原则、运行时原则移到 `tech/`。索引按两类重排。
