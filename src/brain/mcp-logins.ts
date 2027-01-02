/**
 * 远程 MCP 服务器登录以后的令牌存在哪：`mcp-logins.json`，一台一条，用 AES-256-GCM 封着，密钥在 `KeyVault`（macOS 钥匙串）。
 * 令牌不直接放钥匙串：服务器给的可能很长，`security` 一行收不下。名字是明文，删一台不用开钥匙串。
 * 令牌不进日志、报错和接口。
 */
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

import type { McpCredentials, McpCredentialStore } from '@modelctx-ai/ctx-mcp';

import type { KeyVault } from '../ports/index.ts';

const ALGORITHM = 'aes-256-gcm';
const IV_BYTES = 12;
const TAG_BYTES = 16;

type Sealed = Readonly<Record<string, string>>;

export interface McpLogins extends McpCredentialStore {
  /** 存着这一台的。不开钥匙串。 */
  has(server: string): boolean;
}

function readSealed(file: string): Sealed {
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(file, 'utf8'));
  } catch (error) {
    // 没有这个文件，或者内容坏了：当没登录过
    if (error instanceof SyntaxError || (error as NodeJS.ErrnoException).code === 'ENOENT') return {};
    throw error;
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return {};
  return Object.fromEntries(
    Object.entries(raw).filter((entry): entry is [string, string] => typeof entry[1] === 'string'),
  );
}

function writeSealed(file: string, entries: Sealed): void {
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  const temp = `${file}.${process.pid}.tmp`;
  writeFileSync(temp, `${JSON.stringify(entries, null, 2)}\n`, { mode: 0o600 });
  renameSync(temp, file);
}

/** 服务器的名字一起验：一台的换到另一台名下就打不开。 */
function seal(key: Buffer, server: string, credentials: McpCredentials): string {
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv(ALGORITHM, key, iv).setAAD(Buffer.from(server));
  const body = Buffer.concat([cipher.update(JSON.stringify(credentials), 'utf8'), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), body]).toString('base64');
}

/** 打不开（换过密钥、文件改坏了）当没登录过，重新登录就好。 */
function unseal(key: Buffer, server: string, sealed: string): McpCredentials | undefined {
  const bytes = Buffer.from(sealed, 'base64');
  try {
    const decipher = createDecipheriv(ALGORITHM, key, bytes.subarray(0, IV_BYTES), { authTagLength: TAG_BYTES })
      .setAAD(Buffer.from(server))
      .setAuthTag(bytes.subarray(IV_BYTES, IV_BYTES + TAG_BYTES));
    const body = Buffer.concat([decipher.update(bytes.subarray(IV_BYTES + TAG_BYTES)), decipher.final()]);
    return JSON.parse(body.toString('utf8')) as McpCredentials;
  } catch {
    return undefined;
  }
}

/** 删掉一台的登录。命令行和工作台删服务器时用。 */
export function forgetLogin(file: string, server: string): void {
  const entries = readSealed(file);
  if (!Object.hasOwn(entries, server)) return;
  const { [server]: _gone, ...rest } = entries;
  writeSealed(file, rest);
}

export function createMcpLogins(options: { readonly file: string; readonly vault: KeyVault }): McpLogins {
  const { file, vault } = options;
  // 连接每发一个请求都来要令牌：文件没变就不重读、不重解
  let read: { readonly stamp: string; readonly entries: Sealed } | undefined;
  const opened = new Map<string, { readonly sealed: string; readonly credentials: McpCredentials | undefined }>();

  function entriesNow(): Sealed {
    const stat = statSync(file, { throwIfNoEntry: false });
    const stamp = stat ? `${stat.ino}:${stat.mtimeMs}:${stat.size}` : '';
    if (read?.stamp !== stamp) read = { stamp, entries: readSealed(file) };
    return read.entries;
  }
  const sealedOf = (server: string): string | undefined => {
    const entries = entriesNow();
    return Object.hasOwn(entries, server) ? entries[server] : undefined;
  };

  return {
    has: (server) => sealedOf(server) !== undefined,
    async load(server) {
      const sealed = sealedOf(server);
      if (sealed === undefined) return undefined;
      const known = opened.get(server);
      if (known?.sealed === sealed) return known.credentials;
      const key = await vault.key(false);
      const credentials = key ? unseal(key, server, sealed) : undefined;
      opened.set(server, { sealed, credentials });
      return credentials;
    },
    async save(server, credentials) {
      if (!credentials) {
        forgetLogin(file, server);
        opened.delete(server);
        return;
      }
      const key = await vault.key(true);
      if (!key) throw new Error('没有地方放登录的密钥');
      const sealed = seal(key, server, credentials);
      // 读和写之间不等别的：同时续几台的令牌也不会互相盖掉
      writeSealed(file, { ...readSealed(file), [server]: sealed });
      opened.set(server, { sealed, credentials });
    },
  };
}
