import { setTimeout as delay } from 'node:timers/promises';

import {
  errorOutput,
  type ExecutionContext,
  type JsonValue,
  type Logger as CtxLogger,
  type ToolCall,
  type ToolOutput,
  type ToolRegistry,
} from '@modelctx-ai/ctx';
import {
  connectorFor,
  createMcpHub,
  namespaced,
  type McpAuth,
  type McpAuthTarget,
  type McpConnector,
  type McpHub,
  type McpOAuthConfig,
  type McpServerConfig,
  type McpServers,
} from '@modelctx-ai/ctx-mcp';

import type { McpServersConfig, SandboxConfig } from '../app/config.ts';
import { errorText } from '../app/log.ts';
import { ApprovalError } from '../features/approvals/approvals.ts';
import { mcpScope } from '../features/approvals/grants.ts';
import { QUESTION_TOOL } from '../features/approvals/questions.ts';
import { TaskError } from '../features/tasks/tasks.ts';
import type { Logger } from '../ports/index.ts';
import type { Action, ApprovalGate } from './action.ts';
import { createMcpQuestions, stepText } from './mcp-questions.ts';
import {
  callSummary,
  gatedDefinition,
  gatedRegistry,
  mcpPermission,
  outputText,
  type McpPermission,
} from './mcp-permissions.ts';
import { prepareSandbox, sandboxGrant, sandboxed, type PrepareSandboxOptions } from './sandbox.ts';

export interface McpSandboxOptions extends PrepareSandboxOptions {
  readonly config: SandboxConfig;
}

export interface ConnectMcpOptions {
  /** 测试用：换掉真正的连接方式。 */
  readonly connector?: McpConnector;
  /** `sandbox` 配置和 yoyo 自己的位置（`YOYO_HOME`、`config.json`）。不给或没打开就不加沙箱。 */
  readonly sandbox?: McpSandboxOptions;
  /** 现在的 `mcpServers`：工具的开关每次都从这里读，改了不用重连。不给就按连接时的。 */
  readonly current?: () => McpServersConfig;
  /** 开关是 `ask` 的工具调了，交给它记批准请求；不给就只拒绝。 */
  readonly gate?: ApprovalGate;
  /** 服务器中途要主人填东西时，经 `gate` 问主人。答案要交回这个进程里的连接，所以只有常驻进程给；不给就告诉服务器不支持。 */
  readonly questions?: boolean;
  /** 远程服务器的登录：存着的令牌用来连接；不给就不登录，要登录的服务器连不上。 */
  readonly auth?: McpAuth;
  /** 这一台存着登录没有。 */
  readonly loggedIn?: (name: string) => boolean;
  /** 测试用：断开以后每次重连前等多久，毫秒；缺省 `RECONNECT_DELAYS_MS`。 */
  readonly reconnectDelaysMs?: readonly number[];
  /** 最多等这么久就返回，没连上的在后台接着连，连上了工具自己进注册表。缺省 `CONNECT_WAIT_MS`，0 是不等。 */
  readonly waitMs?: number;
}

/** 连一台最多这么久：`npx`、`uvx` 头一次跑要先下载。服务器自己写了 `timeoutMs` 按写的。 */
const CONNECT_TIMEOUT_MS = 60_000;
/** 命令行跑一次就走，等这么久还没连上的工具这次就不用了。 */
const CONNECT_WAIT_MS = 15_000;

/** 用着的服务器断开以后，第几次重连前等多久：5 秒、30 秒、2 分钟、10 分钟、10 分钟，都没连上就不再试。 */
export const RECONNECT_DELAYS_MS: readonly number[] = [5_000, 30_000, 120_000, 600_000, 600_000];
/** 重连上以后这么久之内又断了，接着上一次的次数往后排，不从头来：免得一连上就崩的服务器被一直拉起来。 */
const STABLE_MS = 60_000;

type Fields = Readonly<Record<string, unknown>>;

function isRecord(value: unknown): value is Fields {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function textOf(value: unknown): string | undefined {
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  return typeof value === 'string' ? value : undefined;
}

/** 下面这些可选字段写错了就当没写，不连累整台服务器。 */
function words(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  return value.map(textOf).filter((item): item is string => item !== undefined);
}

/** 毫秒数：不小于 0 的数，可以写成字符串；0 是不限时（ctx-mcp 的写法）。 */
function millis(value: unknown): number | undefined {
  const number = typeof value === 'string' && value.trim() ? Number(value) : value;
  return typeof number === 'number' && Number.isFinite(number) && number >= 0 ? number : undefined;
}

function pairs(value: unknown): Record<string, string> | undefined {
  if (!isRecord(value)) return undefined;
  const out: Record<string, string> = {};
  for (const [key, item] of Object.entries(value)) {
    const text = textOf(item);
    if (text !== undefined) out[key] = text;
  }
  return out;
}

/** 主人在服务器那边自己建的应用。没写 `clientId` 的当没写：登录时自己登记。 */
function oauthOf(value: unknown): McpOAuthConfig | undefined {
  if (!isRecord(value)) return undefined;
  const clientId = textOf(value['clientId'])?.trim();
  if (!clientId) return undefined;
  const clientSecret = textOf(value['clientSecret'])?.trim();
  const issuer = textOf(value['issuer'])?.trim();
  const scope = textOf(value['scope'])?.trim();
  return {
    clientId,
    ...(clientSecret ? { clientSecret } : {}),
    ...(issuer ? { issuer } : {}),
    ...(scope ? { scope } : {}),
  };
}

function enabledOf(value: unknown): boolean | undefined {
  if (value === true || value === 'true') return true;
  if (value === false || value === 'false') return false;
  return undefined;
}

/**
 * 一台服务器的配置：有 `command` 走 stdio，有 `url` 走远程。两样都没有返回 null。
 * `type` 只认 `http`、`sse`，别的按缺省（Streamable HTTP）。
 */
export function mcpServerOf(raw: unknown): McpServerConfig | null {
  if (!isRecord(raw)) return null;
  const enabled = enabledOf(raw['enabled']);
  const include = words(raw['include']);
  const exclude = words(raw['exclude']);
  const timeoutMs = millis(raw['timeoutMs']);
  const callTimeoutMs = millis(raw['callTimeoutMs']);
  const shared = {
    ...(enabled !== undefined ? { enabled } : {}),
    ...(include ? { include } : {}),
    ...(exclude ? { exclude } : {}),
    ...(timeoutMs !== undefined ? { timeoutMs } : {}),
    ...(callTimeoutMs !== undefined ? { callTimeoutMs } : {}),
  };
  const command = textOf(raw['command'])?.trim();
  if (command) {
    const args = words(raw['args']);
    const env = pairs(raw['env']);
    const cwd = textOf(raw['cwd'])?.trim();
    return { command, ...(args ? { args } : {}), ...(env ? { env } : {}), ...(cwd ? { cwd } : {}), ...shared };
  }
  const url = textOf(raw['url'])?.trim();
  if (url) {
    const type = raw['type'] === 'http' || raw['type'] === 'sse' ? raw['type'] : undefined;
    const headers = pairs(raw['headers']);
    const oauth = oauthOf(raw['oauth']);
    return {
      url,
      ...(type ? { type } : {}),
      ...(headers ? { headers } : {}),
      ...(oauth ? { oauth } : {}),
      ...shared,
    };
  }
  return null;
}

/** 挑出写对了的服务器。写错的记一行中文，跳过，不挡启动。 */
export function validMcpServers(servers: McpServersConfig, logger: Logger): McpServers {
  const out: Record<string, McpServerConfig> = {};
  for (const [name, raw] of Object.entries(servers)) {
    const server = mcpServerOf(raw);
    if (server) out[name] = server;
    else logger.warn(`MCP ${name} 的配置不对，要有 command 或 url，先跳过`);
  }
  return out;
}

/**
 * 要放进沙箱的 stdio 服务器改成经沙箱程序启动，返回改写后的服务器、放进沙箱的名字和启动不了的原因。
 * 放不放见 `sandboxGrant`。沙箱程序找不到、`policy` 读不出或设置写不下时记一行，这些服务器都不启动，
 * 不退回到不加沙箱运行；`url` 的和写了 `"sandbox": false` 的照常连。
 */
export function applySandbox(
  valid: McpServers,
  raw: McpServersConfig,
  sandbox: McpSandboxOptions | undefined,
  logger: Logger,
): {
  readonly servers: McpServers;
  readonly boxed: ReadonlySet<string>;
  readonly blocked: ReadonlyMap<string, string>;
} {
  const boxed = new Set<string>();
  const blocked = new Map<string, string>();
  const out: Record<string, McpServerConfig> = { ...valid };
  if (!sandbox) return { servers: out, boxed, blocked };
  for (const [name, server] of Object.entries(valid)) {
    const grant = sandboxGrant(raw[name], server, sandbox.config.enabled);
    if (!grant) continue;
    try {
      out[name] = sandboxed(server, prepareSandbox(sandbox.config, sandbox, grant));
      boxed.add(name);
    } catch (error) {
      delete out[name];
      blocked.set(name, errorText(error));
    }
  }
  // 几台多半是同一个原因，合成一行
  for (const reason of new Set(blocked.values())) {
    const names = [...blocked].filter(([, why]) => why === reason).map(([name]) => name);
    logger.warn(`${reason}，这些 MCP 要进沙箱，不启动：${names.join('、')}`);
  }
  return { servers: out, boxed, blocked };
}

/** 超时和网址连不上换成中文，别的原样。 */
function reasonText(error: string): string {
  if (error === 'fetch failed') return '网址连不上';
  const match = /^timed out after (\d+)ms$/.exec(error);
  return match ? `等了 ${waitText(Number(match[1]))}没回应` : error;
}

const LOGIN_REQUIRED = '要登录';

/** 登录没成的错误换成中文。`@ai-sdk/mcp` 会把服务器回的原文写进报错，里面可能有令牌：只认得几种，别的不带原文。 */
function loginProblem(error: unknown): Error {
  const text = errorText(error);
  if (text.includes('does not support dynamic client registration'))
    return new Error('这台不让 yoyo 自己登记，要在 config.json 里给它写 oauth.clientId');
  if (text.includes('expired or was not started here')) return new Error('这次登录过期了，回 yoyo 再点一次登录');
  if (text.startsWith('Authorization was refused')) return new Error('授权没有同意');
  if (text.startsWith('Incompatible auth server') || text.startsWith('OAuth authorization URL is not allowed'))
    return new Error(`它的登录 yoyo 用不了：${text}`);
  if (text === 'fetch failed') return new Error(reasonText(text));
  const status = /^HTTP (\d{3})\b/.exec(text)?.[1];
  return new Error(status ? `授权服务器回了 ${status}` : '授权服务器的回答不对');
}

function errorOf(data: Readonly<Record<string, unknown>> | undefined): string {
  const error = data?.['error'];
  return typeof error === 'string' && error ? error : '原因不明';
}

/**
 * ctx-mcp 的告警换成一行中文。没连上、断开了不在这里说：连接的结果和重连由 `connectMcp` 按状态记。
 * 认不出的原样交出去，不丢。
 */
export function mcpLogger(logger: Pick<Logger, 'warn'>): CtxLogger {
  return {
    warn(message, data) {
      let match: RegExpExecArray | null;
      if (/^MCP server ".*" (failed to connect|disconnected)$/.test(message)) return;
      if ((match = /^MCP server "(.*)" failed to refresh tools$/.exec(message))) {
        logger.warn(`MCP ${match[1]} 的工具列表没刷新成，先用原来的：${errorOf(data)}`);
      } else if ((match = /^MCP server "(.*)" failed to close$/.exec(message))) {
        logger.warn(`MCP ${match[1]} 没关干净：${errorOf(data)}`);
      } else if ((match = /^MCP tool "(.*)" from server "(.*)" skipped: name already registered$/.exec(message))) {
        logger.warn(`MCP ${match[2]} 的工具 ${match[1]} 和已有的工具重名，跳过`);
      } else if ((match = /^MCP tool "(.*)" from server "(.*)" skipped$/.exec(message))) {
        logger.warn(`MCP ${match[2]} 的工具 ${match[1]} 收不进来，跳过：${errorOf(data)}`);
      } else {
        logger.warn(message, data);
      }
    },
  };
}

/** 「5 秒」「2 分钟」：重连的日志用。 */
function waitText(ms: number): string {
  return ms >= 60_000 && ms % 60_000 === 0 ? `${ms / 60_000} 分钟` : `${Math.max(1, Math.round(ms / 1000))} 秒`;
}

export interface McpToolState {
  /** 服务器上的原名。 */
  readonly name: string;
  /** 服务器自己说它只读。 */
  readonly readOnly: boolean;
}

/** 一台服务器现在怎么样，给工作台看。写错的、沙箱不成没启动的也在里面。 */
export interface McpServerState {
  readonly name: string;
  readonly state: 'connected' | 'connecting' | 'failed' | 'disabled';
  readonly tools: readonly McpToolState[];
  /** 没连上的原因。 */
  readonly error?: string;
  /** 要主人登录才连得上。 */
  readonly loginRequired?: true;
  /** 用登录连着的，能退出。 */
  readonly loggedIn?: true;
  /** 在沙箱里。 */
  readonly boxed: boolean;
}

export interface YoyoMcp extends McpHub {
  /** 配置里的每一台，按写的顺序。 */
  states(): McpServerState[];
  /** 工具现在怎么给；不是 MCP 的、没连着的是 null。 */
  permission(tool: string): McpPermission | null;
  /** 主人批准以后照做的动作；不是哪台服务器的工具就没有。刚重启还没连上的，做的时候等它连。 */
  action(tool: string): Action | undefined;
  /** 开始登录一台，返回要在浏览器里打开的地址。 */
  login(name: string): Promise<URL>;
  /** 浏览器带着授权回来了：换成令牌存好，接着在后台连。返回是哪台。 */
  finishLogin(callback: URL): Promise<string>;
  /** 退出登录：删掉本机的令牌，连接跟着断开。 */
  logout(name: string): Promise<void>;
  /** 开关改了：把写过的注册表按新的重写一遍，不重连。 */
  repermit(): void;
}

/**
 * 连上 mcpServers 里的服务器，把它们的工具写进注册表。一台都没配就返回 null。最多等 `waitMs`，没连上的接着在后台连。
 * 用着的服务器自己断了（进程退出、连接断开），ctx-mcp 撤掉它的工具；这里按 `RECONNECT_DELAYS_MS` 隔一阵重连，
 * 连上了工具回到注册表，几次都没连上就不再试。`close` 之后不再重连。
 */
export async function connectMcp(
  servers: McpServersConfig,
  registry: ToolRegistry,
  logger: Logger,
  options: ConnectMcpOptions = {},
): Promise<YoyoMcp | null> {
  if (Object.keys(servers).length === 0) return null;
  const written = validMcpServers(servers, logger);
  const { servers: valid, boxed, blocked } = applySandbox(written, servers, options.sandbox, logger);
  const delays = options.reconnectDelaysMs ?? RECONNECT_DELAYS_MS;
  const base = options.connector ?? connectorFor('yoyo');
  const retrying = new Map<string, ReturnType<typeof setTimeout>>();
  /** 最近一次重连上的时刻和那是第几次。 */
  const recovered = new Map<string, { readonly at: number; readonly attempt: number }>();
  /** 正在退出登录的：断开是主人要的。 */
  const leaving = new Set<string>();
  let closing = false;

  function retry(name: string, attempt: number): void {
    const timer = setTimeout(() => {
      void (async () => {
        const status = (await hub.connect()).find((item) => item.name === name);
        if (closing) return;
        retrying.delete(name);
        if (status?.state === 'connected') {
          recovered.set(name, { at: Date.now(), attempt });
          logger.info(`MCP ${name} 重新连上了，${status.tools.length} 个工具`);
        } else if (status?.state === 'failed' && status.loginRequired) {
          logger.warn(`MCP ${name} ${LOGIN_REQUIRED}，在工作台的「能力」里点登录`);
        } else if (attempt + 1 < delays.length) {
          const why = status?.state === 'failed' ? `：${reasonText(status.error)}` : '';
          logger.warn(`MCP ${name} 还没连上${why}，${waitText(delays[attempt + 1]!)}后再试`);
          retry(name, attempt + 1);
        } else {
          logger.warn(`MCP ${name} 重连了 ${delays.length} 次都没连上，先不连了，重启 yoyo 再试`);
        }
      })().catch((error: unknown) => logger.warn(`MCP ${name} 重连出错：${errorText(error)}`));
    }, delays[attempt]);
    timer.unref?.();
    retrying.set(name, timer);
  }

  // 连接自己断了：ctx-mcp 先处理（摘掉工具、状态记成失败），这里再安排重连。连接中途断的算这次没连上，不在这里管。
  const connector: McpConnector = (name, config, connect = {}) =>
    base(name, config, {
      ...connect,
      onClose: (reason) => {
        const live = hub.status().find((item) => item.name === name)?.state === 'connected';
        connect.onClose?.(reason);
        if (!live || closing || retrying.has(name)) return;
        const last = recovered.get(name);
        const attempt = last && Date.now() - last.at < STABLE_MS ? last.attempt + 1 : 0;
        const why = reason ?? '连接关了';
        if (attempt >= delays.length) {
          logger.warn(`MCP ${name} 断开了：${why}；重连上又断了 ${delays.length} 次，先不连了，重启 yoyo 再试`);
          return;
        }
        logger.warn(`MCP ${name} 断开了：${why}，${waitText(delays[attempt]!)}后重连`);
        retry(name, attempt);
      },
    });

  /** 用着的时候令牌续不了：ctx-mcp 撤掉工具，重连也没用，只记一行。 */
  const watched = (auth: McpAuth): McpAuth => ({
    ...auth,
    provider: (name, target, onLoginRequired) =>
      auth.provider(name, target, () => {
        const live = hub.status().find((item) => item.name === name)?.state === 'connected';
        onLoginRequired?.();
        if (live && !closing && !leaving.has(name))
          logger.warn(`MCP ${name} 的登录失效了，在工作台的「能力」里重新登录`);
      }),
  });

  const questions = options.questions && options.gate ? createMcpQuestions(options.gate, logger) : null;
  const hub = createMcpHub(valid, {
    clientName: 'yoyo',
    logger: mcpLogger(logger),
    connector,
    timeoutMs: CONNECT_TIMEOUT_MS,
    ...(questions ? { onInput: (request) => questions.onInput(request) } : {}),
    ...(options.auth ? { auth: watched(options.auth) } : {}),
  });
  const current = options.current ?? (() => servers);
  const execute = (call: ToolCall, context: ExecutionContext): Promise<ToolOutput> => hub.execute(call, context);

  /** 一个工具的原名、哪台的、是不是只读。原名和注解是 `@ai-sdk/mcp` 记在 `metadata` 里的。 */
  function toolOf(name: string, server: string, tools = hub.toolSet()): McpToolState {
    const tool: unknown = tools[name];
    const metadata = isRecord(tool) && isRecord(tool['metadata']) ? tool['metadata'] : {};
    const original = metadata['toolName'];
    const annotations = isRecord(metadata['annotations']) ? metadata['annotations'] : {};
    return {
      name: typeof original === 'string' ? original : name.slice(namespaced(server, '').length),
      readOnly: annotations['readOnlyHint'] === true,
    };
  }

  function ownerOf(name: string): string | undefined {
    return hub.status().find((status) => status.state === 'connected' && status.tools.includes(name))?.name;
  }

  function permission(name: string): McpPermission | null {
    const server = ownerOf(name);
    if (server === undefined) return null;
    const tool = toolOf(name, server);
    return mcpPermission(current()[server], tool.name, tool.readOnly);
  }

  const views = new Map<ToolRegistry, ToolRegistry>();
  function registerInto(target: ToolRegistry): number {
    const view = views.get(target) ?? gatedRegistry(target, (name) => permission(name) ?? 'deny');
    views.set(target, view);
    return hub.registerInto(view);
  }

  registerInto(registry);
  const connected = (async () => {
    for (const status of await hub.connect()) {
      if (closing) return;
      const where = boxed.has(status.name) ? '（在沙箱里）' : '';
      if (status.state === 'connected') logger.info(`MCP ${status.name} 已连上${where}，${status.tools.length} 个工具`);
      else if (status.state === 'failed' && status.loginRequired)
        logger.warn(`MCP ${status.name} ${LOGIN_REQUIRED}，在工作台的「能力」里点登录`);
      else if (status.state === 'failed') logger.warn(`MCP ${status.name} 没连上：${reasonText(status.error)}`);
      else logger.info(`MCP ${status.name} 没启用`);
    }
  })().catch((error: unknown) => logger.warn(`MCP 连接出错：${errorText(error)}`));
  const waited = new AbortController();
  await Promise.race([
    connected,
    delay(options.waitMs ?? CONNECT_WAIT_MS, undefined, { signal: waited.signal }).catch(() => {}),
  ]);
  waited.abort();

  function targetOf(name: string): McpAuthTarget {
    const server = valid[name];
    if (!options.auth || !server || !('url' in server)) throw new Error('这台不用登录');
    return { url: server.url, ...(server.oauth ? { oauth: server.oauth } : {}) };
  }

  const stop = (): void => {
    closing = true;
    for (const timer of retrying.values()) clearTimeout(timer);
    retrying.clear();
  };
  return {
    ...hub,
    registerInto,
    permission,
    repermit() {
      for (const view of views.values()) hub.registerInto(view);
    },
    async login(name) {
      const target = targetOf(name);
      try {
        return await options.auth!.login(name, target);
      } catch (error) {
        throw loginProblem(error);
      }
    },
    async finishLogin(callback) {
      if (!options.auth) throw new Error('这里没法登录');
      const name = await options.auth.finish(callback).catch((error: unknown) => Promise.reject(loginProblem(error)));
      logger.info(`MCP ${name} 登录好了`);
      void (async () => {
        const status = (await hub.connect()).find((item) => item.name === name);
        if (closing) return;
        if (status?.state === 'connected') logger.info(`MCP ${name} 已连上，${status.tools.length} 个工具`);
        else if (status?.state === 'failed') logger.warn(`MCP ${name} 没连上：${reasonText(status.error)}`);
      })().catch((error: unknown) => logger.warn(`MCP ${name} 连接出错：${errorText(error)}`));
      return name;
    },
    async logout(name) {
      targetOf(name);
      leaving.add(name);
      try {
        await options.auth!.logout(name);
        // 没了令牌，再问它一声就会要登录，连接在那时断开、工具撤掉
        await hub.refresh(name);
      } finally {
        leaving.delete(name);
      }
      logger.info(`MCP ${name} 退出登录了`);
    },
    async tools() {
      return (await hub.tools()).flatMap((item) => gatedDefinition(item, permission(item.name) ?? 'deny') ?? []);
    },
    async execute(call, context) {
      const how = permission(call.name);
      if (how === 'deny') return errorOutput('主人关掉了这个工具，没有做。');
      const server = ownerOf(call.name);
      if (server === undefined) return hub.execute(call, context);
      const tool = toolOf(call.name, server).name;
      if (how === 'ask') {
        if (!options.gate) return errorOutput('这个工具要主人批准，这里没法批准，没有做。');
        const { session, runId } = context;
        const summary = callSummary(server, tool, call.input);
        const scope = mcpScope(server, tool);
        const asked = { tool: call.name, input: call.input, summary, session, runId, scope };
        try {
          if (!options.gate.granted(asked)) return { type: 'text', text: options.gate.request(asked) };
        } catch (error) {
          if (error instanceof TaskError || error instanceof ApprovalError) return errorOutput(error.message);
          throw error;
        }
      }
      if (!questions) return hub.execute(call, context);
      const step = await questions.run({ server, tool }, call, context, execute);
      return 'output' in step ? step.output : { type: 'text', text: step.text };
    },
    action(name) {
      if (name === QUESTION_TOOL) return questions?.action;
      const server = Object.keys(valid)
        .filter((key) => name.startsWith(namespaced(key, '')))
        .toSorted((a, b) => b.length - a.length)[0];
      if (server === undefined) return undefined;
      const original = name.slice(namespaced(server, '').length);
      return {
        summarize: (raw) => callSummary(server, original, raw),
        async perform(raw, signal, session = 'approval') {
          // 批准以后 yoyo 正好重启：等第一次连完再做
          await connected;
          if (permission(name) === 'deny') return '没做成：这个工具后来关掉了';
          const call = { id: `approval-${name}`, name, input: raw as JsonValue };
          const context = { session, ...(signal ? { signal } : {}) };
          if (!questions) return outputText(await hub.execute(call, context));
          return stepText(await questions.run({ server, tool: original }, call, context, execute), server);
        },
      };
    },
    states() {
      const all = hub.toolSet();
      const live = new Map(hub.status().map((status) => [status.name, status]));
      return Object.keys(servers).map((name) => {
        const status = live.get(name);
        const at = { name, boxed: boxed.has(name) };
        if (written[name]?.enabled === false) return { ...at, state: 'disabled', tools: [] };
        if (status?.state === 'connected')
          return {
            ...at,
            state: 'connected',
            tools: status.tools.map((tool) => toolOf(tool, name, all)),
            ...(options.loggedIn?.(name) ? { loggedIn: true } : {}),
          };
        if (status?.state === 'failed' && status.loginRequired)
          return { ...at, state: 'failed', error: LOGIN_REQUIRED, loginRequired: true, tools: [] };
        const problem = blocked.get(name) ?? (written[name] ? undefined : '要有 command 或 url');
        const error = status?.state === 'failed' ? reasonText(status.error) : problem;
        return { ...at, tools: [], ...(error ? { state: 'failed', error } : { state: 'connecting' }) };
      });
    },
    async close() {
      stop();
      await hub.close();
    },
    async dispose() {
      stop();
      await hub.dispose();
    },
  };
}
