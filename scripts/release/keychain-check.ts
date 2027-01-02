/** 在 macOS 上真的用一回钥匙串：没有就是 null，现做一把，换一个进程还读得到同一把。CI 用。 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';

import { createKeychainVault } from '../../src/adapters/platform/keychain.ts';

const account = process.argv[2] ?? `check-${process.pid}`;
const vault = createKeychainVault({ service: 'yoyo-check', account });
if (process.argv[2]) {
  process.stdout.write((await vault.key(false))?.toString('hex') ?? 'null');
} else {
  assert.equal(await vault.key(false), null);
  try {
    const key = (await vault.key(true))!;
    assert.equal(key.length, 32);
    // 两个进程同时第一次用：后来的不覆盖，用先存的那把
    const late = createKeychainVault({ service: 'yoyo-check', account });
    assert.ok(key.equals((await late.key(true))!));
    const again = execFileSync(process.execPath, [import.meta.filename, account], { encoding: 'utf8' });
    assert.equal(again, key.toString('hex'));
  } finally {
    execFileSync('/usr/bin/security', ['delete-generic-password', '-s', 'yoyo-check', '-a', account], {
      stdio: 'ignore',
    });
  }
  process.stdout.write('钥匙串能用\n');
}
