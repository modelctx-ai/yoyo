/**
 * 加、停、删 `mcpServers` 里的一台，工作台和命令行共用。别的配置原样留着，写之前和常驻进程启动时一样检查、原子写；
 * 改了常驻进程自己按新配置重建。`env`、`headers` 里常有密钥：列出来时不带，错误和行为记录里也不写。
 */
import { homedir } from 'node:os';

import { z } from 'zod';

import { parseConfig, type Config } from './config.ts';
import { SettingsError, isObject, readRaw, writeRaw, type Json } from './settings.ts';

/** 名字会接在工具名前面（`notes__search`），所以只收这些字。 */
const NAME = /^[A-Za-z0-9][A-Za-z0-9_-]{0,31}$/;

const words = z.array(z.string().trim().min(1)).default([]);
const pairs = z.record(z.string().trim().min(1), z.string()).default({});

const inputSchema = z.object({
  name: z.string().trim(),
  /** 一条命令（照终端里的写法），或者 http(s) 网址。 */
  target: z.string().trim().min(1),
  /** 命令的环境变量。 */
  env: pairs,
  /** 网址的请求头。 */
  headers: pairs,
  /** 命令关进沙箱时另外放行哪里；`false` 不进沙箱。网址不看它。 */
  sandbox: z
    .union([z.literal(false), z.object({ allowedDomains: words, allowWrite: words })])
    .default({ allowedDomains: [], allowWrite: [] }),
});

export type NewServer = z.input<typeof inputSchema>;

/** 照终端的规矩把一行命令拆成词：认单双引号和反斜杠，词开头的 `~/` 换成主目录。不认变量、管道这些。 */
export function splitCommand(line: string, home: string = homedir()): string[] {
  const out: string[] = [];
  const pattern = /(?:[^\s"'\\]|\\.|"(?:[^"\\]|\\.)*"|'[^']*')+/gs;
  const rest = line.replace(pattern, (word) => {
    const plain = word.replace(/\\(.)|"((?:[^"\\]|\\.)*)"|'([^']*)'/gs, (_all, escaped, double, single) =>
      String(escaped ?? double?.replace(/\\(["\\$`])/g, '$1') ?? single),
    );
    out.push(word === '~' || word.startsWith('~/') ? home + plain.slice(1) : plain);
    return '';
  });
  if (rest.trim()) throw new SettingsError('命令的引号没配上对');
  return out;
}

function serversOf(raw: Record<string, Json>): Record<string, Json> {
  const servers = raw['mcpServers'];
  return isObject(servers) ? servers : {};
}

function webAddress(text: string): boolean {
  return /^https?:\/\//i.test(text);
}

/** 加一台。命令缺省关进沙箱（只管这一台，不看 `sandbox.enabled`）；工具除了服务器自己说只读的，都先问。 */
export function addServer(file: string, input: unknown): { readonly name: string; readonly config: Config } {
  const parsed = inputSchema.safeParse(input);
  if (!parsed.success) throw new SettingsError('要给名字，和一条命令或一个网址');
  const { name, target, env, headers, sandbox } = parsed.data;
  if (!NAME.test(name)) throw new SettingsError('名字只能用字母、数字、- 和 _，最多 32 个字');
  const raw = readRaw(file);
  const servers = serversOf(raw);
  if (Object.hasOwn(servers, name)) throw new SettingsError(`已经有一台叫 ${name} 的`, 409);
  let server: Record<string, Json>;
  if (webAddress(target)) {
    if (!URL.canParse(target)) throw new SettingsError('这个网址不对');
    server = { url: target, ...(Object.keys(headers).length > 0 ? { headers } : {}) };
  } else {
    const [command = '', ...args] = splitCommand(target);
    if (!command) throw new SettingsError('要给名字，和一条命令或一个网址');
    server = {
      command,
      ...(args.length > 0 ? { args } : {}),
      ...(Object.keys(env).length > 0 ? { env } : {}),
      sandbox,
    };
  }
  server = { ...server, permissions: { '*': 'auto' } };
  raw['mcpServers'] = { ...servers, [name]: server };
  return { name, config: writeRaw(file, raw) };
}

function existing(raw: Record<string, Json>, name: string): Record<string, Json> {
  const servers = serversOf(raw);
  if (!Object.hasOwn(servers, name)) throw new SettingsError(`没有叫 ${name} 的 MCP 服务器`, 404);
  return servers;
}

const PERMISSIONS = ['allow', 'ask', 'deny', 'auto'];

/** 定一个工具怎么给；`tool` 写 `*` 管没单独写的。返回改没改。 */
export function permitTool(file: string, name: string, tool: string, permission: string): boolean {
  if (!PERMISSIONS.includes(permission)) throw new SettingsError(`只能是 ${PERMISSIONS.join('、')}`);
  if (!tool.trim()) throw new SettingsError('要说是哪个工具');
  const raw = readRaw(file);
  const servers = existing(raw, name);
  const server = servers[name];
  if (!isObject(server)) throw new SettingsError(`${name} 的配置不对，要有 command 或 url`);
  const permissions = isObject(server['permissions']) ? server['permissions'] : {};
  if (Object.hasOwn(permissions, tool) && permissions[tool] === permission) return false;
  raw['mcpServers'] = { ...servers, [name]: { ...server, permissions: { ...permissions, [tool]: permission } } };
  writeRaw(file, raw);
  return true;
}

/** 停一台（配置留着，不连），或者再开。写错的那种开关不了。 */
export function toggleServer(file: string, name: string, enabled: boolean): boolean {
  const raw = readRaw(file);
  const servers = existing(raw, name);
  const server = servers[name];
  if (!isObject(server)) throw new SettingsError(`${name} 的配置不对，要有 command 或 url`);
  if (serverEnabled(server) === enabled) return false;
  const { enabled: _was, ...rest } = server;
  raw['mcpServers'] = { ...servers, [name]: enabled ? rest : { ...rest, enabled: false } };
  writeRaw(file, raw);
  return true;
}

export function removeServer(file: string, name: string): void {
  const raw = readRaw(file);
  const { [name]: _gone, ...rest } = existing(raw, name);
  raw['mcpServers'] = rest;
  writeRaw(file, raw);
}

function serverEnabled(server: unknown): boolean {
  const flag = isObject(server) ? server['enabled'] : undefined;
  return flag !== false && flag !== 'false';
}

export interface ServerEntry {
  readonly name: string;
  /** 命令行或网址。 */
  readonly target: string;
  readonly enabled: boolean;
}

/** 配置里写着的几台，不带 `env`、`headers`。 */
export function listServers(file: string): ServerEntry[] {
  return Object.entries(parseConfig(readRaw(file)).mcpServers).map(([name, server]) => {
    const fields = isObject(server) ? server : {};
    const args = Array.isArray(fields['args']) ? fields['args'] : [];
    const parts = [fields['command'], ...args].filter((item) => typeof item === 'string' || typeof item === 'number');
    const target = typeof fields['command'] === 'string' ? parts.join(' ') : fields['url'];
    return { name, target: typeof target === 'string' ? target : '', enabled: serverEnabled(server) };
  });
}
