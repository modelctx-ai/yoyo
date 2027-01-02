import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, test } from 'vite-plus/test';

import { createFileVault } from '../adapters/platform/keychain.ts';
import type { KeyVault } from '../ports/index.ts';
import { createMcpLogins, forgetLogin } from './mcp-logins.ts';

const credentials = (token: string) => ({
  url: 'https://docs.example/mcp',
  tokens: { access_token: token, token_type: 'Bearer' },
});

function setup() {
  const home = mkdtempSync(join(tmpdir(), 'yoyo-logins-'));
  const file = join(home, 'mcp-logins.json');
  const real = createFileVault(join(home, 'mcp-logins.key'));
  let asked = 0;
  const vault: KeyVault = { key: (create) => ((asked += 1), real.key(create)) };
  const open = (with_ = vault) => createMcpLogins({ file, vault: with_ });
  return { home, file, open, asks: () => asked };
}

describe('brain/mcp-logins', () => {
  test('存下来重开还在；文件和密钥只给自己读写，文件里看不到令牌', async () => {
    const { home, file, open } = setup();
    const logins = open();
    assert.equal(logins.has('docs'), false);
    await Promise.all([logins.save('docs', credentials('secret-a')), logins.save('mail', credentials('secret-b'))]);
    assert.deepEqual(await open().load('docs'), credentials('secret-a'));
    assert.deepEqual(await open().load('mail'), credentials('secret-b'), '同时存两台不会互相盖掉');
    assert.doesNotMatch(readFileSync(file, 'utf8'), /secret|docs\.example/);
    for (const path of [file, join(home, 'mcp-logins.key')]) assert.equal(statSync(path).mode & 0o777, 0o600);
  });

  test('没登录过的不开钥匙串；文件没变不重复开', async () => {
    const { open, asks } = setup();
    const logins = open();
    assert.equal(await logins.load('docs'), undefined);
    await logins.save('docs', undefined);
    assert.equal(asks(), 0);
    await logins.save('docs', credentials('a'));
    for (let i = 0; i < 3; i += 1) await logins.load('docs');
    assert.equal(asks(), 1);
  });

  test('别的进程删了、换了都看得到；密钥没了、内容坏了、换到别台名下都当没登录过', async () => {
    const { file, open } = setup();
    const logins = open();
    await logins.save('docs', credentials('a'));
    await open().save('docs', credentials('b'));
    assert.equal((await logins.load('docs'))?.tokens?.access_token, 'b');
    const saved = readFileSync(file, 'utf8');

    forgetLogin(file, 'docs');
    assert.equal(logins.has('docs'), false);
    assert.equal(await logins.load('docs'), undefined);

    writeFileSync(file, saved.replace('"docs"', '"mail"'));
    assert.equal(await open().load('mail'), undefined);
    writeFileSync(file, saved);
    assert.equal(await open({ key: async () => null }).load('docs'), undefined);
    for (const bad of ['{"docs":"AA=="}', '{"docs":1}', '[]', '{']) {
      writeFileSync(file, bad);
      assert.equal(await open().load('docs'), undefined, bad);
    }
  });

  test('钥匙串锁着就说读不了，不当成没登录过', async () => {
    const { open } = setup();
    await open().save('docs', credentials('a'));
    const locked: KeyVault = { key: () => Promise.reject(new Error('钥匙串读不了，解锁以后再试')) };
    await assert.rejects(open(locked).load('docs'), /解锁/);
  });
});
