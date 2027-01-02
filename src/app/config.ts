import { existsSync, readFileSync } from 'node:fs';

import { z } from 'zod';

import { paceOptionsFrom } from '../kernel/pace.ts';

/**
 * config.json 的结构。和旧代码一样宽松，旧配置原样可用：
 * - 所有键都有缺省值，认不出的键保留不报错；整段写成 null（或不是对象）当没写。
 * - 数字可以写成字符串；不是有限数、或者超出范围就按缺省值。
 * - 开关只认 true/false 和字符串 "true"/"false"，别的按缺省值；选项写错或空着也按缺省值。
 * - `mcpServers` 只要是对象就收下，每台服务器到连接时再看（见 `brain/mcp.ts`），写错的跳过，不挡启动。
 * 只有整份配置不是对象时才报错。
 */

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** 整段不是对象（null、字符串、数组）就当没写。 */
function objectOrNothing(value: unknown): unknown {
  return isRecord(value) ? value : undefined;
}

/** 数字、布尔转成字符串，别的类型当没写。 */
function textOf(value: unknown): string | undefined {
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  return typeof value === 'string' ? value : undefined;
}

/** 文字，去掉首尾空白。 */
function text(fallback = '') {
  return z.preprocess((value) => textOf(value)?.trim(), z.string().default(fallback));
}

/** 文字原样保留，空着按缺省值。语音缓存的文件名按原文算哈希，`speech.model`、`speech.referenceId` 和旧代码一样不去空白。 */
function rawText(fallback: string) {
  return z.preprocess((value) => (textOf(value)?.trim() ? textOf(value) : undefined), z.string().default(fallback));
}

/** 开关：true/false 或字符串 "true"/"false"，别的按缺省值。 */
function flag(fallback: boolean) {
  return z
    .preprocess((value) => (value === 'true' ? true : value === 'false' ? false : value), z.boolean())
    .catch(fallback)
    .default(fallback);
}

/** 有限数，可以写成字符串。范围由用的地方再收（例如间隔至少 60 秒、听 1 到 10 秒）。 */
function finite(fallback: number) {
  return z.coerce.number().catch(fallback).default(fallback);
}

/** 正整数，可以写成字符串。 */
function count(fallback: number) {
  return z.coerce.number().int().positive().catch(fallback).default(fallback);
}

function optionalCount() {
  return z.coerce.number().int().positive().optional().catch(undefined);
}

/** 字符串数组；数字转成字符串，别的项丢掉。不是数组就当没写。 */
function stringList() {
  return z.preprocess(
    (value) =>
      Array.isArray(value) ? value.map(textOf).filter((item): item is string => item !== undefined) : undefined,
    z.array(z.string()).optional(),
  );
}

/** 桌宠自带、缺省藏起来的右键菜单项（按 dsh-pet 的 action 名）：网站、余额 yoyo 用不上，碎碎念换成 yoyo 的。 */
export const PET_MENU_HIDE: readonly string[] = ['open-site', 'show-balance', 'whisper'];

/** 右键菜单怎么排。只对打了 yoyo 补丁的桌宠起作用（`patches/`），桌宠开的时候读一次。 */
const petMenu = z.looseObject({
  /** 藏起来的自带项。写 `[]` 全留着。 */
  hide: stringList().transform((value) => value ?? [...PET_MENU_HIDE]),
  /** yoyo 的菜单项放到第一层；关掉就收在「更多」里。 */
  top: flag(true),
});

const pet = z.looseObject({
  baseUrl: text('http://127.0.0.1:3080/dsh-pet-7340'),
  id: text('main'),
  surface: z.enum(['web', 'desktop', 'both', 'any']).catch('desktop').default('desktop'),
  menu: z.preprocess(objectOrNothing, petMenu.prefault({})),
});

const speech = z.looseObject({
  baseUrl: text('https://api.fish.audio/v1/tts'),
  /** 空着就用环境变量 `FISH_API_KEY`，见 `speechKey`。 */
  apiKey: text(),
  model: rawText('s3-pro-free'),
  referenceId: rawText('4e10e825e7704106af8e3168907d90ec'),
  /** 缺省开启。只有明确写成 false 才不把对话回复念出来。 */
  autoplay: flag(true),
  /** 没人叫它、自己开口时（到点的碎碎念、天气、提醒、转告）也放语音。缺省关闭，只出字。 */
  background: flag(false),
  /** 朗读桌宠自己对话回复时用的语气。 */
  tone: z.enum(['lively', 'warm', 'calm', 'brisk']).optional().catch(undefined),
});

const llm = z.looseObject({
  /** 和 dsh-pet 独立模式同一套协议名。 */
  provider: z.enum(['openai-compatible', 'anthropic']).catch('openai-compatible').default('openai-compatible'),
  baseUrl: text(),
  apiKey: text(),
  model: text(),
  /** 回复时允许模型调用工具（搜索、天气、日程，以及 mcpServers 里的工具）。缺省关闭。 */
  tools: flag(false),
});

const listen = z.looseObject({
  /** 缺省关闭：和旧代码一样，没写 listen 就不听。 */
  enabled: flag(false),
  seconds: finite(5),
  device: text(':0'),
  action: text('碎碎念-对屏碎碎念'),
});

const asr = z.looseObject({
  model: text('tiny'),
  bin: z.preprocess((value) => textOf(value)?.trim(), z.string().optional()),
});

const anysearch = z.looseObject({
  script: text(),
  apiKey: text(),
  maxResults: count(3),
  /** 自定义启动命令（argv 数组，第一项是可执行文件）；给了就不用 script。 */
  command: stringList(),
});

const toggle = z.looseObject({ enabled: flag(true) });

/** 管理页：常驻进程在本机开一个网页。端口 0 是每次随机挑一个。 */
const web = z.looseObject({
  enabled: flag(true),
  port: z.coerce.number().int().min(0).max(65_535).catch(0).default(0),
});

/** 子任务：主线程派给后台子 agent 的事，见 `runtime/tasks.ts`。 */
const tasks = z.looseObject({
  enabled: flag(true),
  /** 做完、没做成或要问主人时桌宠说一声。 */
  notify: flag(true),
  /** 同时做几件，1 到 8；多的排队。 */
  concurrency: z.coerce.number().int().min(1).max(8).catch(2).default(2),
  /** 子 agent 问了主人，等多久没回答就按没做成结束，单位小时；0 不超时。 */
  answerTimeout: z.coerce.number().min(0).max(720).catch(24).default(24),
  /**
   * 子任务一次模型调用的估算 token 上限：超了先把较早的过程压成摘要，还超再裁掉最早的；0 不管。
   * 缺省按 128K 窗口的模型、给回答留出余量定的，窗口小的模型调低。
   */
  maxTokens: z.coerce.number().int().min(0).catch(100_000).default(100_000),
});

/**
 * 读、写、改文件、跑命令四个工具的开关：`allow` 给，`ask` 给但每次动手前要主人在工作台里批准，`deny` 不给。
 * 写错按 `allow`。
 */
function permission() {
  return z.enum(['allow', 'ask', 'deny']).catch('allow').default('allow');
}

/** 1 到 3600 秒，可以写成字符串；空着、不是数、超出范围按缺省值。 */
function seconds(fallback: number) {
  return z.coerce.number().min(1).max(3600).catch(fallback).default(fallback);
}

/** 读写文件和跑命令的工具，见 `brain/files.ts`。只在 `llm.tools` 打开时有。 */
const files = z.looseObject({
  /** 能写的地方，也能读。不写是数据目录下的 `workspace`。`~` 开头算主人的主目录。 */
  workspace: z.string().catch('').default(''),
  /** 另外能读（不能写）的目录或文件。 */
  readable: stringList().default([]),
  /** 另外读不到的位置，盖过 `readable`。 */
  denyRead: stringList().default([]),
  read: permission(),
  write: permission(),
  edit: permission(),
  /** 跑命令的 `bash`：一律经沙箱程序，沙箱程序（`sandbox.command`）找不到就没有这个工具，`allow` 也一样。 */
  bash: permission(),
  /** `bash` 里放行的域名；缺省空，网络全关。 */
  bashNetwork: stringList().default([]),
  /** `bash` 没写超时时等多少秒，和一次最多能要多少秒（1 到 3600）。写错按缺省。 */
  bashTimeout: seconds(120),
  bashMaxTimeout: seconds(600),
  /** 开关是 `ask` 的工具，等主人批准等多久没批就按拒绝算，单位小时；0 不过期。 */
  askTimeout: z.coerce.number().min(0).max(720).catch(24).default(24),
});

/** yoyo 自己改配置：回复的模型能不能用 `change_setting`、`undo_setting`，开关和读写文件的一样。只在 `llm.tools` 打开时有。 */
const selfSettings = z.looseObject({
  agent: permission(),
});

/** Skill：带 `SKILL.md` 的目录，见 `brain/skills.ts`。只在 `llm.tools` 打开时有。 */
const skills = z.looseObject({
  enabled: flag(true),
  /** 除了数据目录下的 `skills`，还从哪些目录里找。`~` 开头算主人的主目录，相对路径也从那里算。写 `[]` 就只看那一个。 */
  dirs: stringList().transform((value) => value ?? ['~/.agents/skills']),
  /** 单独关掉的，写名字。 */
  disabled: stringList().default([]),
});

const context = z.looseObject({
  /** 交给模型的历史上限（估算 token）。不写就整段带上，和以前一样。 */
  maxTokens: optionalCount(),
  /** 历史超过这么多估算 token 时，把较早的部分压成摘要。不写就不压缩。 */
  compactAt: optionalCount(),
  /** 压缩时原样保留最近多少条消息。 */
  keep: count(40),
});

/** 沙箱程序和它自己的选项：一个字符串当一个程序名，或者词的数组；空的、写错的按缺省 `srt`。 */
function commandWords(value: unknown): string[] | undefined {
  const items = typeof value === 'string' ? [value] : Array.isArray(value) ? value.map(textOf) : [];
  const out = items.map((item) => item?.trim()).filter((item): item is string => Boolean(item));
  return out.length > 0 ? out : undefined;
}

const sandbox = z.looseObject({
  /** 缺省关闭。打开后 mcpServers 里有 `command` 的服务器都在沙箱程序里启动（`"sandbox": false` 的除外）。 */
  enabled: flag(false),
  command: z
    .preprocess(commandWords, z.array(z.string()))
    .catch(() => ['srt'])
    .default(() => ['srt']),
  /** 交给沙箱程序的设置（srt 的 settings 格式），或一个 JSON 文件的路径（相对 config.json 所在目录）。不写就是空设置。 */
  policy: z.preprocess(
    (value) => (isRecord(value) ? value : typeof value === 'string' && value.trim() ? value.trim() : undefined),
    z.union([z.record(z.string(), z.unknown()), z.string()]).optional(),
  ),
});

/** 0 到 1 之间的数，可以写成字符串；空着、不是数、超出范围按缺省值。 */
function unit(fallback: number) {
  return z
    .preprocess((value) => (value === '' ? undefined : value), z.coerce.number().min(0).max(1))
    .catch(fallback)
    .default(fallback);
}

/** 正数，可以写成字符串。 */
function positive(fallback: number) {
  return z.coerce.number().positive().catch(fallback).default(fallback);
}

/** 本地时间 `HH:MM`；写错按缺省值。 */
function clockTime(fallback: string) {
  return z.preprocess((value) => {
    const time = textOf(value)?.trim();
    return time && /^([01]?\d|2[0-3]):[0-5]\d$/.test(time) ? time : undefined;
  }, z.string().default(fallback));
}

/** 桌宠记什么：主题名 → 说明，给门控的主题选择题用。记忆是关于主人的，不是关于世界的。 */
export const MEMORY_TOPICS: Readonly<Record<string, string>> = {
  owner: '主人的偏好、作息、称呼、不喜欢的话题',
  work: '手头的项目、工具链、最近在折腾什么',
  people: '提到的人和关系',
  routine: '日程习惯、常去的地方、天气要看哪里',
  taste: '喜欢的梗、表情包风格、觉得好笑的事',
  fix: '主人纠正过 yoyo 的说法、不要再做的事',
};

/** 主题表：名字和说明都要是非空的文字，写错的项丢掉；一项都不剩就用缺省的六个。 */
const topics = z.preprocess(
  (value) => {
    if (!isRecord(value)) return undefined;
    const entries = Object.entries(value)
      .map(([name, about]) => [name.trim(), textOf(about)?.trim() ?? ''] as const)
      .filter(([name, about]) => name && about);
    return entries.length > 0 ? Object.fromEntries(entries) : undefined;
  },
  z.record(z.string(), z.string()).default(() => ({ ...MEMORY_TOPICS })),
);

/**
 * System One 的决策或提取模型，`ctx-models` 的 `SystemOneSpec` 的写法。`provider` 和 `model` 都写了才算配了，
 * 否则当没配，用 ctx 的缺省；`cloudflare` 还要 `accountId`，到建模型时再查。
 */
const systemOne = z.preprocess(
  (value) => (isRecord(value) ? value : undefined),
  z
    .looseObject({
      provider: text(),
      model: text(),
      baseUrl: text(),
      apiKey: text(),
      accountId: text(),
    })
    .optional(),
);

const memory = z.looseObject({
  /** 缺省关闭：关着就什么都不建，没有记忆表、来源、工具，拍子里也没有门控和巩固。 */
  enabled: flag(false),
  /** 门控和并入判断。不配用 ctx 的启发式。 */
  decision: systemOne,
  /** 夜里提取。不配就让 `llm` 的模型提取；`llm` 也没配就不提取。 */
  extraction: systemOne,
  topics,
  gate: z.preprocess(objectOrNothing, z.looseObject({ theta: unit(0.6) }).prefault({})),
  decay: z.preprocess(
    objectOrNothing,
    z
      .looseObject({
        d: positive(0.5),
        archiveAt: unit(0.55),
        /** 归档前至少错过几个「召回过别的事实」的日子；0 只看激活度。 */
        minChances: z.coerce.number().int().min(0).catch(7).default(7),
      })
      .prefault({}),
  ),
  core: z.preprocess(objectOrNothing, z.looseObject({ budgetTokens: count(600) }).prefault({})),
  /** 每天到这个本地时间以后，主人 30 分钟没说话，就整理一次。 */
  consolidateAt: clockTime('03:00'),
});

/**
 * 碎碎念的间隔交给决策模型挑：说完一句，按上下文从几档里挑下一句什么时候说。
 * 没配 `decision`、或者这次没判成，都按 `intervalSec`。
 */
const pace = z.looseObject({
  /** System One 的决策模型。不借 `memory.decision`：各配各的，开记忆不会悄悄改碎碎念的节奏。 */
  decision: systemOne,
  /** 几档间隔，秒。丢掉写错的和少于 60 的，去重排序；剩下不到两档用缺省 300、900、1800、3600。 */
  options: z.unknown().optional().transform(paceOptionsFrom),
  /** 挑中那档的概率低于它就算没把握，这句按 `intervalSec`；0 到 1。 */
  minConfidence: unit(0.4),
  /** 发给决策模型的最近对话原文条数，0 只发结构化的信号，不发原文。 */
  recent: z.coerce.number().int().min(0).max(20).catch(6).default(6),
});

/** yoyo.app 自己的设置。从源码跑的没有 app 外壳，这里的项没有用。 */
const app = z.looseObject({
  /** 登录时自动打开 yoyo.app：外壳用登录项（macOS 13 以上）注册，配置一改就跟上。 */
  launchAtLogin: flag(false),
});

export const configSchema = z.looseObject({
  /** `dsh-pet` 驱动桌宠；`console` 只在终端打印，用来在没有桌宠的机器上调试。 */
  stage: z.enum(['dsh-pet', 'console']).catch('dsh-pet').default('dsh-pet'),
  pet: z.preprocess(objectOrNothing, pet.prefault({})),
  intervalSec: finite(300),
  speech: z.preprocess(objectOrNothing, speech.prefault({})),
  llm: z.preprocess(objectOrNothing, llm.prefault({})),
  listen: z.preprocess(objectOrNothing, listen.prefault({})),
  asr: z.preprocess(objectOrNothing, asr.prefault({})),
  anysearch: z.preprocess(objectOrNothing, anysearch.prefault({})),
  clipboard: z.preprocess(objectOrNothing, toggle.prefault({})),
  hotkey: z.preprocess(objectOrNothing, toggle.prefault({})),
  /** 工作日傍晚报一次天气。 */
  weather: z.preprocess(objectOrNothing, toggle.prefault({})),
  /** 空闲时找一套表情包，碎碎念时配上一张。 */
  memes: z.preprocess(objectOrNothing, toggle.prefault({})),
  /** 管理页，见 `web/server.ts`。 */
  web: z.preprocess(objectOrNothing, web.prefault({})),
  /** yoyo.app 自己的设置，见上。 */
  app: z.preprocess(objectOrNothing, app.prefault({})),
  /** 每个动作配一段很轻的音效。 */
  sfx: z.preprocess(objectOrNothing, toggle.prefault({})),
  context: z.preprocess(objectOrNothing, context.prefault({})),
  tasks: z.preprocess(objectOrNothing, tasks.prefault({})),
  files: z.preprocess(objectOrNothing, files.prefault({})),
  skills: z.preprocess(objectOrNothing, skills.prefault({})),
  settings: z.preprocess(objectOrNothing, selfSettings.prefault({})),
  memory: z.preprocess(objectOrNothing, memory.prefault({})),
  pace: z.preprocess(objectOrNothing, pace.prefault({})),
  /** 和常见的 mcpServers 写法相同。只在 `llm.tools` 打开时连接，每台服务器到那时再检查。 */
  mcpServers: z.preprocess(objectOrNothing, z.record(z.string(), z.unknown()).default({})),
  /** 把 stdio 的 MCP 服务器放进沙箱程序里启动，见 `brain/sandbox.ts`。 */
  sandbox: z.preprocess(objectOrNothing, sandbox.prefault({})),
});

export type Config = z.infer<typeof configSchema>;
export type PetConfig = Config['pet'];
export type SpeechConfig = Config['speech'];
export type LlmConfig = Config['llm'];
export type ListenConfig = Config['listen'];
export type AsrConfig = Config['asr'];
export type AnysearchConfig = Config['anysearch'];
export type ContextConfig = Config['context'];
export type McpServersConfig = Config['mcpServers'];
export type SkillsConfig = Config['skills'];
export type SandboxConfig = Config['sandbox'];
export type WebConfig = Config['web'];
export type TasksConfig = Config['tasks'];
export type FilesConfig = Config['files'];
export type SettingsConfig = Config['settings'];
export type MemoryConfig = Config['memory'];
export type PaceConfig = Config['pace'];
export type SystemOneConfig = NonNullable<MemoryConfig['decision']>;

function describeIssues(error: z.ZodError): string {
  return error.issues.map((issue) => `${issue.path.join('.') || '(根)'}：${issue.message}`).join('；');
}

export function parseConfig(raw: unknown): Config {
  const result = configSchema.safeParse(raw ?? {});
  if (!result.success) throw new Error(`config.json 不对：${describeIssues(result.error)}`);
  return result.data;
}

export function loadConfig(path: string): Config {
  if (!existsSync(path)) throw new Error(`找不到 ${path}，先把 config.example.json 复制成 config.json`);
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(path, 'utf8'));
  } catch (error) {
    throw new Error(`config.json 不是合法的 JSON：${error instanceof Error ? error.message : String(error)}`, {
      cause: error,
    });
  }
  return parseConfig(raw);
}

/** Fish Audio 密钥的环境变量，名字和官方 SDK 的一样。 */
export const SPEECH_KEY_ENV = 'FISH_API_KEY';

/** Fish Audio 的密钥：`speech.apiKey` 填了用它，空着用环境变量。环境变量里的不并进配置，免得跟着配置显示或存下来。 */
export function speechKey(settings: SpeechConfig, env: NodeJS.ProcessEnv = process.env): string {
  return settings.apiKey || env[SPEECH_KEY_ENV]?.trim() || '';
}

/** 有接口地址和密钥才合成语音（模型和声音都有缺省值）；没有就只出字。 */
export function speechReady(settings: SpeechConfig, env?: NodeJS.ProcessEnv): boolean {
  return settings.baseUrl !== '' && speechKey(settings, env) !== '';
}

/**
 * 导演常驻、预合成之前的检查：驱动桌宠时语音必须配好，宠物地址也要完整。
 * `console` 舞台不要求语音，没配就只打印台词。
 */
export function assertDirectorReady(config: Config, env?: NodeJS.ProcessEnv): void {
  if (config.stage !== 'dsh-pet') return;
  if (!config.speech.baseUrl) throw new Error('config.json 的 speech.baseUrl 还空着');
  if (!speechKey(config.speech, env)) {
    throw new Error(`没有 Fish Audio 的密钥：设环境变量 ${SPEECH_KEY_ENV}，或者填 config.json 的 speech.apiKey`);
  }
  if (!config.pet.baseUrl || !config.pet.id || !config.pet.surface) throw new Error('config.json 的 pet 不完整');
}

/** 模型配齐了才写碎碎念和回复。 */
export function llmReady(settings: LlmConfig): boolean {
  return Boolean(settings.apiKey && settings.model && (settings.baseUrl || settings.provider === 'anthropic'));
}

/** 运行时读配置都经它：每次读到的是现在的那份。就地生效的项改了，常驻进程换掉里面那份，不重建。 */
export interface LiveConfig {
  get(): Config;
}

export interface ConfigCell extends LiveConfig {
  /** 就地换上新的一份：只有常驻进程的外层（`supervise`）调。 */
  set(next: Config): void;
}

export function liveConfig(initial: Config): ConfigCell {
  let current = initial;
  return {
    get: () => current,
    set(next) {
      current = next;
    },
  };
}

/** 跟着配置变的东西：`key` 取出的那部分变了才重新 `build`，没变就用上次的。 */
export function derived<T>(live: LiveConfig, key: (config: Config) => unknown, build: (config: Config) => T): () => T {
  let seen: string | null = null;
  let value: T;
  return () => {
    const config = live.get();
    const now = JSON.stringify(key(config));
    if (now !== seen) {
      value = build(config);
      seen = now;
    }
    return value;
  };
}
