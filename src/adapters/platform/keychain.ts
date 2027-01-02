import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';

import type { KeyVault } from '../../ports/index.ts';

/** `security` 找不到这一条时的退出码（errSecItemNotFound）。 */
const NOT_FOUND = 44;
/** 钥匙串锁着时系统会弹窗问密码，主人不在就别一直等。 */
const TIMEOUT_MS = 60_000;
const KEY = /^[0-9a-f]{64}$/;

function security(args: readonly string[], input?: string): Promise<{ readonly code: unknown; readonly out: string }> {
  return new Promise((resolve) => {
    const child = execFile('/usr/bin/security', [...args], { timeout: TIMEOUT_MS }, (error, out) =>
      resolve({ code: error ? error.code : 0, out }),
    );
    child.stdin?.on('error', () => {
      /* 程序没起来：上面的回调会说 */
    });
    child.stdin?.end(input);
  });
}

/**
 * 密钥放 macOS 钥匙串，用系统自带的 `security` 存取。密钥从标准输入交过去，不放在命令行参数里：参数本机别的程序看得到。
 * 防的是文件被拷走（备份、网盘）；同一个用户跑的程序也能用 `security` 读它。
 */
export function createKeychainVault(options: { readonly service: string; readonly account: string }): KeyVault {
  const { service, account } = options;
  let cached: Buffer | undefined;

  async function read(): Promise<Buffer | null> {
    const { code, out } = await security(['find-generic-password', '-s', service, '-a', account, '-w']);
    if (code === NOT_FOUND) return null;
    const key = out.trim();
    if (code !== 0 || !KEY.test(key)) throw new Error('钥匙串读不了，解锁以后再试');
    return Buffer.from(key, 'hex');
  }

  return {
    async key(create) {
      cached ??= (await read()) ?? undefined;
      if (cached || !create) return cached ?? null;
      // 已经有了就不覆盖（`-U` 才覆盖）：别的 yoyo 进程可能刚存了一把，以读回来的为准
      const fresh = randomBytes(32).toString('hex');
      await security(['-i'], `add-generic-password -s ${service} -a ${account} -w ${fresh}\n`);
      cached = (await read()) ?? undefined;
      if (!cached) throw new Error('钥匙串写不进去，解锁以后再试');
      return cached;
    },
  };
}

/** 不是 macOS 时用：密钥放一个只给自己读写的文件。 */
export function createFileVault(file: string): KeyVault {
  const read = (): Buffer | null => {
    try {
      const key = readFileSync(file, 'utf8').trim();
      return KEY.test(key) ? Buffer.from(key, 'hex') : null;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
      throw error;
    }
  };
  return {
    async key(create) {
      const found = read();
      if (found || !create) return found;
      const fresh = randomBytes(32);
      writeFileSync(file, `${fresh.toString('hex')}\n`, { mode: 0o600 });
      return fresh;
    },
  };
}
