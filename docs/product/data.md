---
type: Reference
title: 数据
description: yoyo 在本机存了什么、存在哪里、哪些不会记下。
tags: [product, data, privacy]
status: stable
---

# 位置

都在 `~/.yoyo`，`YOYO_HOME` 可以换。

| 位置                          | 内容                                                                                                 |
| ----------------------------- | ---------------------------------------------------------------------------------------------------- |
| `yoyo.db`                     | 对话记忆、联系人、日程、粘贴板（最近 50 条）、表情包、做过的事、说过的句子、本地任务、地点、天气日期 |
| `yoyo.db` 的 `agent_tasks` 表 | 子任务：目标、验收标准、todo、结果，子 agent 问你的问题和你的回答；子 agent 每一步记在对话记忆里各自的会话 `task:<编号>`           |
| `yoyo.db` 的 `approvals` 表   | 要你批准的事（`files.*` 写成 `ask` 的）：哪个工具、做什么、完整参数（写的内容、命令）、批准了还是拒绝了、做完的结果                  |
| `yoyo.db` 的 `approval_scopes`、`approval_grants` 表 | 每件要批准的事算哪一类；你说过「以后都行」的有哪些，收回就删掉 |
| `yoyo.db` 的 `memory_` 表     | 打开 `memory.enabled` 以后的记忆：笔记、记得的事、规矩、画像的每个版本                               |
| `speech-cache/`               | 合成好的语音                                                                                         |
| `sfx/`                        | 动作音效                                                                                             |
| `models/`                     | 听写模型，第一次用时下载；安装包从包里复制过来                                                       |
| `bin/yoyo-hotkey`             | 从源码运行时，第一次启动编译的按键助手；安装包用包里带的                                             |
| `bin/yoyo-play`               | 从源码运行时，第一次说话时编译的播放助手；安装包用包里带的                                           |
| `config.json`                 | 安装包的配置；从源码运行时配置在 yoyo 目录                                                           |
| `pet.log`                     | 安装包开的桌宠的输出，每次开桌宠重写                                                                 |
| `app.log`、`app.log.1`        | yoyo.app 起的常驻进程的输出；过了 5 MB 打开时挪成 `app.log.1`                                        |
| `app.pid`                     | yoyo.app 开着时的进程号，更新时等它退出                                                              |
| `workspace/`                  | yoyo 读写文件的工作区（`files.workspace` 可以换地方），它写的、改的文件都在这里 |
| `artifacts/<编号>/`             | 子任务交的文件（周报、表格、图），一个子任务一个目录；对应 `yoyo.db` 的 `artifacts` 表。子任务不删，这些也留着，在工作台或 `yoyo artifact rm` 删 |
| `agents/`                     | 自己加的子 agent 类型，一个 `.md` 一种，见[日常使用](usage.md#子任务)                                  |
| `mcp-logins.json`             | 登录过的 MCP 服务器的令牌，加密的；密钥在 macOS 钥匙串里（名字是 `yoyo`），所以拷到别的电脑上要重新登录 |
| `skills/`                     | 你放的 Skill，一个目录一个，yoyo 只读不改，见[配置](configuration.md#放-skill) |
| `updates/`                    | 更新时下载、取出的新版和换版本的记录 `swap.log`，下次更新时清掉                                      |
| `inbox.jsonl`、`director.pid` | 命令和菜单交给常驻进程的请求；常驻进程的 pid                                                         |

# 记下什么

说过的话、听写、搜索、提醒、顺延、配音、加联系人、加日程、粘贴板变化，都记成一件「做过的事」。`pnpm yoyo log tail` 看最后 20 条。

* 记录里不写密钥。
* 粘贴板历史只是 yoyo 运行期间看到的变化，不是系统里更早的复制记录。`clipboard.enabled` 设为 `false` 就不读。
* 对话记忆保留原句，不截断。配了 `context.compactAt` 才会把较早的部分压成摘要，原文仍留在库里。
* 记忆只读对话记忆，不改它。碎碎念、天气、提醒不进记忆；粘贴板不进对话记忆，也就不进记忆。`pnpm yoyo memory forget <id>` 真删除一件记得的事，整理和删除也各记一件「做过的事」（删除只记 id）。删掉 `YOYO_HOME` 就什么都没了。

# 改地点

天气的地点第一次按系统时区选城市，认不出时区就按 IP 查。不对的话，写一份 `~/.yoyo/place.json`：

```json
{ "name": "台北", "latitude": 25.03, "longitude": 121.56 }
```

yoyo 下次打开数据时把它导进去。
