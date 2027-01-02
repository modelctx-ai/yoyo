---
type: Guide
title: Skill
description: 带 SKILL.md 的目录怎么接进 yoyo：找和读由 ctx 的 ctx-skills 做，yoyo 定目录、开关、放行和谁能用；平时只有名字和说明进上下文，用到才读全文，脚本只在沙箱里跑。
resource: src/brain/skills.ts
tags: [brain, tools, skills]
status: stable
sources:
  - id: skills
    resource: src/brain/skills.ts
    title: Skill 接线
  - id: container
    resource: src/app/container.ts
    title: 组装根
  - id: harness
    resource: src/brain/harness.ts
    title: Harness
  - id: files
    resource: src/brain/files.ts
    title: 读写文件的工具
  - id: bash
    resource: src/brain/bash.ts
    title: bash 工具
  - id: agents
    resource: src/features/tasks/agents.ts
    title: 子 agent 类型
  - id: orchestrator
    resource: src/runtime/orchestrator.ts
    title: 编排器
  - id: settings
    resource: src/app/settings.ts
    title: 配置项表
  - id: commands
    resource: src/cli/commands.ts
    title: 命令
---

# 谁做什么

Skill 照 [Agent Skills 规范](https://agentskills.io/specification)。怎么找、怎么解析、怎么按需加载是通用的，放在 ctx 的 `ctx-skills`；yoyo 只管自己的选择。[^skills]

| ctx-skills | yoyo |
| --- | --- |
| 扫目录、解析 `SKILL.md`、同名和写错怎么算 | 从哪些目录找：`~/.yoyo/skills` 在最前，后面是 `skills.dirs`（缺省 `~/.agents/skills`） |
| 把名字和说明写进 `skill` 工具的说明，调了交回全文、目录的位置和附带文件的清单 | 哪些关掉：`skills.disabled` |
| 问题用英文报 | 换成一行中文，没变的不重复记 |
| 是一个执行环境，写进注册表 | 写进主线程和子 agent 两份注册表，目录给 `read` 和 `bash` 放行 |

# 一轮里怎么用

1. 每一轮开始前重新扫一遍（`createYoyoHarness` 的 `beforeRun`），没变的文件不重读。所以放进来、改了、删了、关掉，下一轮就算数，不用重建。一个能用的都没有时，没有 `skill` 这个工具。[^harness] [^container]
2. 模型看到的只有 `skill` 工具说明里每个 Skill 一行。对得上就调 `skill({ name })` 读全文。
3. 附带的文件用 `read` 读，脚本用 `bash` 跑。没有沙箱就没有 `bash`，脚本跑不了，不另开口子。

主线程一轮最多 4 步，读一次全文就用掉一步，所以有 Skill 时 `task_create` 的说明多一句：要好几步的派给子任务，目标里写上 Skill 的名字。子任务有 20 步。子任务的过程太长要压缩时，摘要里留着用过的 Skill 的名字，要用时再读。

# 谁有

主线程的回复、右键对话和工作台聊天；子 agent 的 `general`、`research`、`writer` 都有，主人自己加的类型在 `tools` 里写了 `skill` 才有。转告那一轮没有：照着 Skill 动手要的 `read`、`bash` 那一轮本来就不给。[^agents] [^orchestrator]

# 权限

* **Skill 是说明文字，开不了权限。** `allowed-tools` 只在 `yoyo skill show` 里显示；`files.*` 是 `ask`、`deny` 的照旧。
* **目录只能读。** `read` 放行开着的 Skill 所在的真实目录（链进来的按链到的地方算），关掉就读不到。`~/.yoyo` 整个不给读，这几个目录比它深，所以放得行；别的规则不变，见[能碰哪里](files.md#能碰哪里)。[^files]
* **沙箱里多放 `~/.yoyo/skills`。** 沙箱的设置启动时写一次，所以放整个目录，启动时先建好。别处的 Skill 不在读不到的位置里，命令本来就读得到。能写的还是只有工作区和临时目录。[^bash]
* **不要把 `skills.dirs` 指到工作区里。** 那里 yoyo 自己写得到，等于让它给以后的自己写指令。

# 开关

`skills.enabled` 改了要重建；`skills.disabled` 就地生效，两项都只有主人能改。`yoyo skill on`、`off` 和工作台的「能力」改的就是 `skills.disabled`，和工作台、`yoyo config` 走同一条路，能撤销。[^settings] [^commands]

[^skills]: Skill 接线
[^container]: 组装根
[^harness]: Harness
[^files]: 读写文件的工具
[^bash]: bash 工具
[^agents]: 子 agent 类型
[^orchestrator]: 编排器
[^settings]: 配置项表
[^commands]: 命令
