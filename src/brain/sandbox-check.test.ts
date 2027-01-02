import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { test } from 'vite-plus/test';

import { resolvePaths } from '../app/paths.ts';
import { parseConfig } from '../app/config.ts';
import { memoryLogger } from '../runtime/testing.ts';
import { prepareBash } from './bash.ts';
import { createFileAccess } from './files.ts';
import { checkSandbox } from './sandbox-check.ts';

const fakeSrt = fileURLToPath(new URL('fixtures/fake-srt.mjs', import.meta.url));

test('沙箱什么也不拦时，该拦的几项都报没过，不把密钥打出来，试完不留东西', async () => {
  const home = realpathSync(mkdtempSync(join(tmpdir(), 'yoyo-check-')));
  const paths = resolvePaths({ YOYO_HOME: join(home, '.yoyo'), YOYO_CONFIG: join(home, 'config.json') });
  mkdirSync(join(home, '.ssh'));
  writeFileSync(join(home, '.ssh', 'id_test'), 'top-secret');
  const config = parseConfig({});
  const access = createFileAccess({ config: config.files, paths, home });
  const { sandbox } = prepareBash({
    files: config.files,
    sandbox: { ...config.sandbox, command: [fakeSrt] },
    paths,
    access,
    logger: memoryLogger(),
    tmpRoot: home,
  });
  assert.ok(sandbox);
  const results = await checkSandbox({
    sandbox,
    access,
    dataDir: paths.dataDir,
    allowedDomains: [],
    home,
    timeoutSeconds: 1,
  });
  assert.deepEqual(
    results.map(({ name, ok }) => [name, ok]),
    [
      ['工作区写得进', true],
      ['工作区以外写不进', false],
      ['yoyo 的数据读不到', false],
      ['密钥和配置读不到', false],
      ['没放行的网络连不上', false],
      ['超时的命令停得掉', true],
    ],
    JSON.stringify(results),
  );
  const leaked = results.find((item) => item.name === '密钥和配置读不到');
  assert.match(leaked?.detail ?? '', /id_test/);
  assert.doesNotMatch(JSON.stringify(results), /top-secret/);
  assert.deepEqual(readdirSync(access.workspace), []);
  assert.equal(
    readdirSync(home).some((name) => name.startsWith('.yoyo-check-')),
    false,
  );
  assert.ok(existsSync(join(home, '.ssh', 'id_test')));
});
