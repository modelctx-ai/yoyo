import { mkdirSync } from 'node:fs';
import type { DatabaseSync } from 'node:sqlite';

import {
  createOrchestrator,
  type Context,
  type ContextSource,
  type Harness,
  type LanguageModel,
  type ToolRegistry,
} from '@modelctx-ai/ctx';
import { createMcpAuth } from '@modelctx-ai/ctx-mcp';

import { createConsoleHost } from '../adapters/console/host.ts';
import { createDshPetHost } from '../adapters/dsh-pet/host.ts';
import {
  createMacOpener,
  createPbpasteClipboard,
  startHotkeyHelper,
  type HotkeyHelper,
} from '../adapters/platform/macos.ts';
import { createFileVault, createKeychainVault } from '../adapters/platform/keychain.ts';
import { noopClipboard, noopOpener } from '../adapters/platform/noop.ts';
import { createAnysearch } from '../adapters/search/anysearch.ts';
import { createAfplayPlayer } from '../adapters/voice/afplay.ts';
import { createFfmpegRecorder } from '../adapters/voice/ffmpeg.ts';
import { createFishSynthesizer } from '../adapters/voice/fish.ts';
import { createSfxPlayer } from '../adapters/voice/sfx.ts';
import { createSilentPlayer, silentSfx, silentSynthesizer } from '../adapters/voice/silent.ts';
import { createWhisperTranscriber } from '../adapters/voice/whisper-cpp.ts';
import { startChannel, type Channel } from '../brain/channel.ts';
import { createTaskContext, createYoyoContext } from '../brain/context.ts';
import { createWhisperPacer, followPacer, paceSecrets } from '../brain/pace.ts';
import { addSettingsTools } from '../brain/settings.ts';
import { createSpeechEnhancer } from '../brain/enhance.ts';
import { createYoyoHarness } from '../brain/harness.ts';
import {
  MEMORY_SOURCE,
  WHISPER_MEMORY_SOURCE,
  createSystemOneModels,
  createYoyoMemory,
  memorySecrets,
  memorySources,
  openMemoryStore,
  type YoyoMemory,
} from '../brain/memory.ts';
import { createMcpLogins } from '../brain/mcp-logins.ts';
import { connectMcp, type YoyoMcp } from '../brain/mcp.ts';
import { createLanguageModel } from '../brain/model.ts';
import { agentTasksSource, clipboardSource, taskSource } from '../brain/sources.ts';
import type { ActionTable } from '../brain/action.ts';
import { createApprovalGate } from '../brain/approvals.ts';
import { addBashTool, prepareBash } from '../brain/bash.ts';
import { addFileTools, createFileAccess } from '../brain/files.ts';
import { createYoyoSkills } from '../brain/skills.ts';
import { addTaskWorkerTools, createYoyoTools, type CliRun } from '../brain/tools.ts';
import type { FactSources } from '../brain/agents.ts';
import type {
  ArtifactFiles,
  AudioPlayer,
  Clipboard,
  KeyVault,
  Logger,
  PetHost,
  Recorder,
  Repos,
  SfxPlayer,
  SpeechEnhancer,
  Synthesizer,
  Transcriber,
  UrlOpener,
  WebSearch,
  WhisperPacer,
} from '../ports/index.ts';
import { createDirector, type Director } from '../runtime/director.ts';
import {
  createYoyoOrchestrator,
  whisperIntervalMs,
  type ScheduleState,
  type YoyoOrchestrator,
} from '../runtime/orchestrator.ts';
import { createApprovalRunner, type ApprovalRunner } from '../runtime/approvals.ts';
import { createTaskRunner, type TaskRunner } from '../runtime/tasks.ts';
import { createArtifactFiles } from '../storage/artifacts.ts';
import { openDatabase } from '../storage/db.ts';
import { createRepos } from '../storage/repos.ts';
import { LOGIN_CALLBACK, startWeb, type WebServer } from '../web/server.ts';
import { loadAgentProfiles } from './agents.ts';
import { createCliRunner } from './cli.ts';
import { derived, liveConfig, speechKey, speechReady, type AnysearchConfig, type Config } from './config.ts';
import { consoleLogger, errorText } from './log.ts';
import { settingsAccess } from './settings.ts';
import type { Paths } from './paths.ts';

/** 组装好的各项服务。测试可以用 `createApp` 的 overrides 换掉任意一项。 */
export interface AppServices {
  readonly logger: Logger;
  readonly db: DatabaseSync;
  readonly repos: Repos;
  readonly host: PetHost;
  readonly synthesizer: Synthesizer;
  /** 给要念的回复加语音标记。没配模型或语音时是 null。 */
  readonly enhancer: SpeechEnhancer | null;
  readonly player: AudioPlayer;
  readonly sfx: SfxPlayer;
  readonly recorder: Recorder;
  readonly transcriber: Transcriber;
  readonly clipboard: Clipboard;
  readonly opener: UrlOpener;
  /** 子任务交付物的文件。 */
  readonly artifactFiles: ArtifactFiles;
  readonly search: WebSearch | null;
  readonly model: LanguageModel | null;
  /** 只有 `llm.tools` 打开时才有。 */
  readonly tools: ToolRegistry | undefined;
  readonly context: Context;
  /** 只有 `memory.enabled` 打开时才有。 */
  readonly memory: YoyoMemory | null;
  /** 说完一句碎碎念以后隔多久说下一句：没配 `pace.decision` 是固定的 `intervalSec`。 */
  readonly pacer: WhisperPacer;
  /** 跑一轮：组装上下文、调模型、分发工具。 */
  readonly harness: Harness;
  /** 舞台上的动作：说、听、提醒、预合成、压缩。 */
  readonly director: Director;
  /** 什么时候、在哪个会话上跑一轮：拍子、让路、收件箱、到点，模型经它交给 harness。 */
  readonly orchestrator: YoyoOrchestrator;
}

export interface App extends AppServices {
  /** 现在的配置：就地换上过的话是换上以后的那份。 */
  readonly config: Config;
  /** 就地换上新配置，不重建：只有 `supervise` 调，只在改的都是就地生效的项时调（见 `app/settings.ts` 的 `classify`）。 */
  reconfigure(next: Config): void;
  readonly paths: Paths;
  /** 开本机对话渠道（只开一次），关闭应用时一起关。 */
  openChannel(): Promise<Channel>;
  /** 开管理页（只开一次），关闭应用时一起关。`web.enabled` 关着时是 null。 */
  openWeb(): Promise<WebServer | null>;
  /** 起按键助手：只有 macOS 且 `hotkey.enabled` 才起，别处什么也不做。 */
  startHotkey(): void;
  /** 后台做子任务的。`tasks.enabled` 关着时是 null。 */
  readonly tasks: TaskRunner | null;
  /** 批准以后照做、把结果交回去的。`llm.tools` 关着（没有读写文件的工具）时是 null。 */
  readonly approvals: ApprovalRunner | null;
  /** 关掉编排器（等正在跑的一轮）、按键助手、管理页、MCP 连接和对话渠道。数据库留给进程退出时关。 */
  close(): Promise<void>;
}

export interface AppOverrides extends Partial<AppServices> {
  /** 测试用：当成哪个系统来挑实现。缺省是 `process.platform`。 */
  readonly platform?: NodeJS.Platform;
  /** 换配置重建应用时接着上一个的，见 `Resume`。 */
  readonly resume?: Resume;
  /** 测试用：agent 的 `yoyo` 工具怎么跑命令行。 */
  readonly cli?: CliRun;
  /** 组装时最多等 MCP 这么久，见 `connectMcp` 的 `waitMs`。常驻进程不等：管理页、桌宠先起来，工具连上了再进来。 */
  readonly mcpWaitMs?: number;
  /** MCP 服务器中途要主人填东西时问不问，见 `connectMcp` 的 `questions`：只有常驻进程等得到答案。 */
  readonly mcpQuestions?: boolean;
  /** 测试用：封 MCP 登录的密钥放哪。缺省 macOS 用钥匙串，别的系统用 `mcpLoginsKeyFile`。 */
  readonly vault?: KeyVault;
}

/** 换配置重建应用时从上一个接过来的：碎碎念的排期（不然一换就马上说一句），管理页的端口和令牌（开着的页面接着能用）。 */
export interface Resume {
  readonly schedule?: Partial<ScheduleState>;
  readonly webPort?: number;
  readonly webToken?: string;
}

const darwin = process.platform === 'darwin';

export function createPetHost(config: Pick<Config, 'stage' | 'pet'>, logger: Logger): PetHost {
  return config.stage === 'console' ? createConsoleHost(logger) : createDshPetHost({ pet: config.pet, logger });
}

/** 只有 macOS 上有 pbpaste；别的系统读到的总是空。 */
export function createPlatformClipboard(): Clipboard {
  return darwin ? createPbpasteClipboard() : noopClipboard;
}

export function createPlatformOpener(): UrlOpener {
  return darwin ? createMacOpener() : noopOpener;
}

export function createSearch(anysearch: AnysearchConfig): WebSearch | null {
  return anysearch.script || anysearch.command?.length ? createAnysearch(anysearch) : null;
}

export async function createApp(config: Config, paths: Paths, overrides: AppOverrides = {}): Promise<App> {
  // 组装只按 `config` 来；运行时读到的是 `live`，就地生效的项改了换掉里面那份
  const live = liveConfig(config);
  /** 有替身用替身（null 也算替身），否则现做一份。 */
  function use<K extends keyof AppServices>(key: K, make: () => AppServices[K]): AppServices[K] {
    const given = overrides[key];
    return given !== undefined ? (given as AppServices[K]) : make();
  }

  const mac = (overrides.platform ?? process.platform) === 'darwin';
  const logger = use('logger', () => consoleLogger);
  const db = use('db', () => openDatabase(paths.dbFile));
  const repos = use('repos', () => createRepos(db));
  const host = use('host', () => createPetHost(config, logger));
  const clipboard = use('clipboard', () => (mac ? createPbpasteClipboard() : noopClipboard));
  const opener = use('opener', () => (mac ? createMacOpener() : noopOpener));
  const artifactFiles = use('artifactFiles', () => createArtifactFiles(paths.artifactsDir));
  // 语音没配齐就只出字；不是 macOS 就不播放，也不做配音
  const synthesizer = use('synthesizer', () =>
    speechReady(config.speech)
      ? createFishSynthesizer({
          speech: { ...config.speech, apiKey: speechKey(config.speech) },
          cacheDir: paths.speechCacheDir,
        })
      : silentSynthesizer,
  );
  const player = use('player', () =>
    mac
      ? createAfplayPlayer({ helper: { bin: paths.playBin, source: paths.playSource }, logger })
      : createSilentPlayer(logger),
  );
  const sfx = use('sfx', () => (mac ? createSfxPlayer({ dir: paths.sfxDir, player }) : silentSfx));
  const recorder = use('recorder', () => createFfmpegRecorder({ device: config.listen.device }));
  const transcriber = use('transcriber', () =>
    createWhisperTranscriber({
      modelDir: paths.modelsDir,
      model: config.asr.model,
      ...(config.asr.bin ? { bin: config.asr.bin } : {}),
    }),
  );
  const search = use('search', () => createSearch(config.anysearch));
  const model = use('model', () => createLanguageModel(config.llm));

  let context: Context;
  // 记忆只读会话日志；日志由下面的上下文打开，用到时 context 已经建好
  const memory = use('memory', () =>
    config.memory.enabled
      ? createYoyoMemory({
          store: openMemoryStore(db),
          sessions: { list: (session, options) => context.store.list(session, options) },
          config: config.memory,
          model,
          logger,
          ...createSystemOneModels(config.memory, logger, [config.llm.apiKey, ...memorySecrets(config.memory)]),
        })
      : null,
  );

  // 子 agent 的类型：内置的加上 ~/.yoyo/agents/*.md
  const agents = config.tasks.enabled ? loadAgentProfiles(paths.agentsDir, logger) : [];

  // agent 的 yoyo 工具：另起进程跑命令行，只开 agent 那部分
  const cli = overrides.cli ?? createCliRunner(paths);
  // Skill：名字和说明进模型的上下文，全文按需读；目录先建好，主人看得到往哪放，沙箱也放行得了
  const skills =
    config.llm.tools && config.skills.enabled && !overrides.tools
      ? createYoyoSkills({ config: () => live.get().skills, paths, logger })
      : null;
  if (skills) mkdirSync(paths.skillsDir, { recursive: true, mode: 0o700 });
  // 读写文件：工作区能读能写，别处按 files.readable、files.denyRead
  const fileAccess = config.llm.tools
    ? createFileAccess({ config: config.files, paths, ...(skills ? { extra: () => skills.directories() } : {}) })
    : null;
  // 跑命令：沙箱程序找得到才有 bash，找不到记一行，不退回不加沙箱的跑法
  const { sandbox: bash, problem: bashProblem } = fileAccess
    ? prepareBash({
        files: config.files,
        sandbox: config.sandbox,
        paths,
        access: fileAccess,
        readable: skills?.dirs ?? [],
        logger,
      })
    : { sandbox: null, problem: null };
  // 开关是 ask 的工具：模型调了只记一条批准请求，批准以后常驻进程照这张表做
  const actions: ActionTable = new Map();
  const askDeps = { actions, gate: createApprovalGate({ repos }) };
  let mcp: YoyoMcp | null = null;
  /** 管理页开在哪，MCP 登录完浏览器回到它那里。没开管理页就没法登录，只用存着的。 */
  let webOrigin = 'http://127.0.0.1';
  const logins = createMcpLogins({
    file: paths.mcpLoginsFile,
    vault:
      overrides.vault ??
      (mac ? createKeychainVault({ service: 'yoyo', account: 'mcp-logins' }) : createFileVault(paths.mcpLoginsKeyFile)),
  });
  let tools = overrides.tools;
  if (!tools && config.llm.tools) {
    const local = createYoyoTools({ repos, search, cli, tasks: config.tasks.enabled, agents, skills: skills !== null });
    if (fileAccess) addFileTools(local, { access: fileAccess, repos, allow: config.files, ...askDeps });
    if (fileAccess && bash) {
      addBashTool(local, { access: fileAccess, repos, sandbox: bash, config: config.files, ...askDeps });
    }
    // yoyo 自己改配置：只认模型能改的几项，改了记一笔，常驻进程盯着文件就地换上
    const settings = settingsAccess(paths.configFile, repos.activity);
    addSettingsTools(local, {
      permission: config.settings.agent,
      values: (keys) => settings.values(keys),
      edit: (path, value) => settings.edit([{ path, value }], 'agent'),
      undo: () => settings.undo('agent', 'agent'),
      ...askDeps,
    });
    tools = local;
    mcp = await connectMcp(config.mcpServers, tools, logger, {
      sandbox: { config: config.sandbox, dataDir: paths.dataDir, configFile: paths.configFile },
      current: () => live.get().mcpServers,
      gate: askDeps.gate,
      auth: createMcpAuth({ store: logins, redirectUrl: () => webOrigin + LOGIN_CALLBACK, clientName: 'yoyo' }),
      loggedIn: (name) => logins.has(name),
      ...(overrides.mcpWaitMs !== undefined ? { waitMs: overrides.mcpWaitMs } : {}),
      ...(overrides.mcpQuestions ? { questions: true } : {}),
    });
  }
  // recall 工具绑定在记忆这个执行环境上。只有回复给工具（碎碎念是 tools: false），所以只有回复用得到
  const recaller = tools && config.llm.tools && memory ? memory.memory : null;
  if (tools && recaller) for (const definition of await recaller.tools()) tools.add(definition);
  // 非本地工具的执行环境：MCP hub、记忆和 Skill，上下文和 harness 分发工具时都要用
  const executors = [...(mcp ? [mcp] : []), ...(recaller ? [recaller] : []), ...(skills ? [skills.skills] : [])];
  if (tools && skills) skills.skills.registerInto(tools);
  /** 每一轮之前重新扫一遍 Skill：放进来的、改了的、关掉的这一轮就算数。 */
  const beforeRun = skills ? { beforeRun: () => skills.refresh() } : {};

  const base: ContextSource[] = [
    taskSource({ host, repos }),
    ...(config.clipboard.enabled ? [clipboardSource(repos)] : []),
    ...(config.tasks.enabled ? [agentTasksSource(repos)] : []),
  ];
  const sources = memory ? [...base, ...memorySources(memory.memory, { host, repos })] : base;
  // 两个记忆来源的查询不一样：碎碎念只收按任务召回的那个，回复只收按用户话召回的那个
  const names = base.map((source) => source.name);
  const factSources: FactSources | undefined = memory
    ? { whisper: [...names, WHISPER_MEMORY_SOURCE], reply: [...names, MEMORY_SOURCE] }
    : undefined;
  try {
    context =
      overrides.context ??
      (await createYoyoContext({
        db,
        petId: config.pet.id,
        sources,
        logger,
        ...(tools ? { tools } : {}),
        ...(executors.length > 0 ? { executors } : {}),
        ...(model ? { model } : {}),
        ...(config.context.maxTokens ? { maxTokens: config.context.maxTokens } : {}),
      }));
  } catch (error) {
    // 已经连上的 MCP 进程不能留着，不然进程退不出去
    await mcp?.close().catch(() => {});
    throw error;
  }

  const harness = use('harness', () =>
    createYoyoHarness(context, { logger, ...beforeRun, ...(executors.length > 0 ? { executors } : {}) }),
  );
  // 语音的后处理：只有会合成语音、又配了模型才有。自己一条队，不和主线程的运行互相等
  const enhancer = use('enhancer', () =>
    model && speechReady(config.speech)
      ? createSpeechEnhancer({
          context,
          runs: createOrchestrator({ harness, logger }),
          model,
          logger,
          secrets: [config.llm.apiKey].filter(Boolean),
        })
      : null,
  );

  const director = use('director', () =>
    createDirector({
      config: live,
      paths,
      logger,
      host,
      synthesizer,
      enhancer,
      player,
      sfx,
      recorder,
      transcriber,
      search,
      opener,
      repos,
      context,
      model,
    }),
  );

  // 间隔的决策模型有自己的配置，不借记忆的；密钥一并从报错里抹掉。`intervalSec`、`pace` 就地改了，按新的再挑一个
  const secrets = [config.llm.apiKey, ...memorySecrets(config.memory), ...paceSecrets(config.pace)].filter(Boolean);
  const pacer = use('pacer', () =>
    followPacer(
      derived(
        live,
        (now) => [now.intervalSec, now.pace],
        (now) =>
          createWhisperPacer({
            config: now.pace,
            fallbackMs: whisperIntervalMs(now.intervalSec),
            logger,
            context,
            work: () => host.workStatus(),
            secrets,
          }),
      ),
    ),
  );

  // 碎碎念和回复都是 `record: false`：运行不写 `ctx.run.*`，不占会话，崩溃也没有断掉的运行要恢复，所以这里不配 `owner`，也不 `recover`。
  // 以后打开 `record` 时要做两件事：createYoyoOrchestrator 里的 createOrchestrator 配 `owner: 'yoyo'`（常驻进程和命令行共用一个库），
  // 并在 `start()` 和第一次 `submit` 之前 `await orchestrator.recover()`，否则崩溃留下的未结束运行会让会话一直 `session_busy`。
  const orchestrator = use('orchestrator', () =>
    createYoyoOrchestrator({
      config: live,
      paths,
      logger,
      repos,
      clipboard,
      search,
      context,
      harness,
      director,
      model,
      memory,
      pacer,
      ...(factSources ? { factSources } : {}),
      ...(tools
        ? {
            // 转告那一轮用的：没有主人看着，要先问的 MCP 工具不给
            toolNames: () =>
              tools
                .list()
                .map((definition) => definition.name)
                .filter((name) => mcp?.permission(name) !== 'ask'),
          }
        : {}),
      ...(overrides.resume?.schedule ? { state: overrides.resume.schedule } : {}),
    }),
  );

  // 子 agent：另一份注册表（本地工具、拆 todo 和交结果的工具，加上主线程那边 MCP 和记忆的工具，没有派子任务的），
  // 另一个上下文和 harness（同一个存储），和自己的编排器（`record: true`，所以配 owner、开始前 recover）
  let tasks: TaskRunner | null = null;
  if (config.tasks.enabled) {
    const worker = createYoyoTools({ repos, search, cli });
    if (fileAccess) addFileTools(worker, { access: fileAccess, repos, allow: config.files, ...askDeps });
    if (fileAccess && bash) {
      addBashTool(worker, { access: fileAccess, repos, sandbox: bash, config: config.files, ...askDeps });
    }
    addTaskWorkerTools(worker, { repos, files: artifactFiles, ...(fileAccess ? { access: fileAccess } : {}) });
    if (recaller) {
      for (const definition of tools?.list() ?? []) {
        if (definition.executor === recaller.name) worker.add(definition, { replace: true });
      }
    }
    skills?.skills.registerInto(worker);
    // 晚连上的、断了又连上的，工具也跟着进来
    mcp?.registerInto(worker);
    const taskContext = createTaskContext(context, {
      sources,
      tools: worker,
      ...(executors.length > 0 ? { executors } : {}),
      model,
      logger,
    });
    const taskHarness = createYoyoHarness(taskContext, {
      logger,
      ...beforeRun,
      ...(executors.length > 0 ? { executors } : {}),
    });
    tasks = createTaskRunner({
      repos,
      logger,
      runs: createOrchestrator({ harness: taskHarness, store: context.store, owner: 'yoyo-tasks', logger }),
      model,
      main: context,
      concurrency: config.tasks.concurrency,
      // 结果写回主会话以后，叫醒主线程转告主人
      onFinished: (task) => orchestrator.relayTask(task.id),
      onAsked: (task) => orchestrator.relayTask(task.id),
      answerTimeoutMs: config.tasks.answerTimeout * 3_600_000,
      maxTokens: config.tasks.maxTokens,
      agents,
      toolNames: () => {
        // 挑工具在这一轮开始之前：第一个 Skill 刚放进来时，工具这时才有
        skills?.refresh();
        return worker.list().map((definition) => definition.name);
      },
      // 类型写了 model：服务商、地址和密钥照 llm，只换模型名
      modelFor: (id) => createLanguageModel({ ...config.llm, model: id }),
      ...(factSources ? { sources: factSources.reply } : {}),
      secrets: [config.llm.apiKey].filter(Boolean),
    });
  }

  // 批准了的照做，结果交回主线程（叫醒它转告）或等批准的子任务
  const approvals: ApprovalRunner | null = fileAccess
    ? createApprovalRunner({
        repos,
        logger,
        actions: { get: (tool) => actions.get(tool) ?? mcp?.action(tool) },
        main: context,
        onDecided: (approval) => orchestrator.relayApproval(approval.id),
        timeoutMs: config.files.askTimeout * 3_600_000,
      })
    : null;

  let channel: Promise<Channel> | null = null;
  let web: Promise<WebServer | null> | null = null;
  let hotkey: HotkeyHelper | null = null;
  let closed = false;

  return {
    get config() {
      return live.get();
    },
    reconfigure(next) {
      live.set(next);
      mcp?.repermit();
    },
    paths,
    logger,
    db,
    repos,
    host,
    synthesizer,
    enhancer,
    player,
    sfx,
    recorder,
    transcriber,
    clipboard,
    opener,
    artifactFiles,
    search,
    model,
    tools,
    context,
    memory,
    pacer,
    harness,
    director,
    orchestrator,
    tasks,
    approvals,
    openChannel() {
      if (closed) return Promise.reject(new Error('yoyo 已经关闭'));
      if (!channel) {
        const pending = startChannel({
          // 桌宠的请求在 yoyo 里跑完整的一轮：右键对话走回复的 agent，桌宠自己的碎碎念走碎碎念的
          answer: (ask, signal) =>
            ask.kind === 'whisper' ? orchestrator.petWhisper(signal) : orchestrator.chat(ask.text, signal),
          kv: repos.kv,
          logger,
        });
        channel = pending;
        // 没开成就允许下次再试。
        pending.catch(() => {
          if (channel === pending) channel = null;
        });
      }
      return channel;
    },
    openWeb() {
      if (closed) return Promise.reject(new Error('yoyo 已经关闭'));
      if (!config.web.enabled) return Promise.resolve(null);
      if (!web) {
        const { resume } = overrides;
        const open = (port: number): Promise<WebServer> =>
          startWeb({
            config: live,
            paths,
            repos,
            context,
            // 记忆没打开时库里也可能有以前记的，照样能看、能删；只删不整理，不用模型
            memory:
              memory ??
              createYoyoMemory({ store: openMemoryStore(db), sessions: context.store, config: config.memory }),
            host,
            schedule: () => orchestrator.state,
            talk: (text, signal, onDelta) => orchestrator.talk(text, signal, onDelta),
            agents,
            files: artifactFiles,
            // 工作台里点了批准：常驻进程马上照做，不等下一次轮到
            onApproved: () => approvals?.poke(),
            ...(opener.reveal ? { reveal: (path: string) => opener.reveal?.(path) } : {}),
            app: paths.appBundle !== null,
            bashProblem,
            mcp: () => mcp?.states() ?? [],
            ...(mcp ? { mcpLogin: mcp } : {}),
            ...(mac ? { openUrl: (url: string) => opener.open(url) } : {}),
            logger,
            port,
            ...(resume?.webToken ? { token: resume.webToken } : {}),
          });
        // 没固定端口时接着用上一个的；被别人占了就随机挑一个
        const reused = !config.web.port && resume?.webPort ? resume.webPort : 0;
        const pending = open(config.web.port || reused)
          .catch((error: unknown) => (reused ? open(0) : Promise.reject(error)))
          .then((server) => {
            // 令牌只在这个地址里：命令行的 `yoyo web open` 从这里取
            repos.kv.set('web-url', server.url);
            webOrigin = server.origin;
            return server;
          });
        web = pending;
        pending.catch(() => {
          if (web === pending) web = null;
        });
      }
      return web;
    },
    startHotkey() {
      if (!mac || !config.hotkey.enabled) return;
      // 换配置时旧的应用关掉、新的再起一个，所以只留一个
      hotkey?.stop();
      hotkey = startHotkeyHelper({
        bin: paths.hotkeyBin,
        source: paths.hotkeySource,
        inboxFile: paths.inboxFile,
        logger,
      });
    },
    async close() {
      if (closed) return;
      closed = true;
      hotkey?.stop();
      hotkey = null;
      try {
        // 正在做的子任务放回排队，下次接着做
        await tasks?.close();
        await approvals?.close();
      } catch (error) {
        logger.warn(`子任务没停好：${errorText(error)}`);
      }
      try {
        await orchestrator.close();
      } catch (error) {
        logger.warn(`编排器没关好：${errorText(error)}`);
      }
      const opened = channel;
      channel = null;
      try {
        // 没开成的渠道不用关。
        const current = opened ? await opened.catch(() => null) : null;
        await current?.close();
      } catch (error) {
        logger.warn(`对话渠道没关好：${errorText(error)}`);
      }
      try {
        const page = web ? await web.catch(() => null) : null;
        web = null;
        await page?.close();
      } catch (error) {
        logger.warn(`管理页没关好：${errorText(error)}`);
      }
      try {
        await mcp?.close();
      } catch (error) {
        logger.warn(`MCP 没关好：${errorText(error)}`);
      }
    },
  };
}
