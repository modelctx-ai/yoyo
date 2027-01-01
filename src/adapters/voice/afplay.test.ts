import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { describe, test } from 'vite-plus/test';

import { memoryLogger } from '../../runtime/testing.ts';
import { createAfplayPlayer } from './afplay.ts';

/** 假的播放程序：把参数写到旁边的 .args 文件，再按给定的退出码退出。 */
function fakeBin(exitCode: number): string {
  const file = join(mkdtempSync(join(tmpdir(), 'yoyo-')), 'afplay');
  writeFileSync(
    file,
    String.raw`#!/bin/sh
printf '%s\n' "$@" > "$0.args"
exit ${exitCode}
`,
    { mode: 0o755 },
  );
  return file;
}

function fakeHelper(script: string): string {
  const file = join(mkdtempSync(join(tmpdir(), 'yoyo-')), 'yoyo-play');
  writeFileSync(file, `#!/bin/sh\n${script}\n`, { mode: 0o755 });
  return file;
}

async function* pieces(...items: readonly (string | Error)[]): AsyncGenerator<Uint8Array> {
  for (const item of items) {
    if (item instanceof Error) throw item;
    yield Buffer.from(item);
  }
}

function argsOf(bin: string): string[] {
  return readFileSync(`${bin}.args`, 'utf8').split('\n').slice(0, -1);
}

async function waitFor(check: () => boolean): Promise<void> {
  const deadline = Date.now() + 5_000;
  while (!check()) {
    if (Date.now() > deadline) throw new Error('等太久了');
    await delay(20);
  }
}

describe('afplay', () => {
  test('不给音量只传文件，给了音量加 -v', async () => {
    const bin = fakeBin(0);
    const player = createAfplayPlayer({ bin });
    await player.play('/tmp/在呢.mp3');
    assert.deepEqual(argsOf(bin), ['/tmp/在呢.mp3']);
    await player.play('/tmp/在呢.mp3', { volume: 0.5 });
    assert.deepEqual(argsOf(bin), ['-v', '0.5', '/tmp/在呢.mp3']);
  });

  test('退出码不是 0 就报错', async () => {
    const player = createAfplayPlayer({ bin: fakeBin(3) });
    await assert.rejects(player.play('/tmp/a.mp3'), { message: 'afplay 退出 3' });
  });

  test('找不到播放程序时 play 报错，fire 不报错', async () => {
    const player = createAfplayPlayer({ bin: join(tmpdir(), 'yoyo-没有这个程序') });
    await assert.rejects(player.play('/tmp/a.mp3'), { code: 'ENOENT' });
    assert.doesNotThrow(() => player.fire('/tmp/a.mp3', { volume: 0.18 }));
    await delay(100);
  });

  test('边收边播：助手在就一段段喂给它，不落文件', async () => {
    const bin = fakeBin(0);
    const helper = fakeHelper('cat > "$0.heard"');
    await createAfplayPlayer({ bin, helper: { bin: helper, source: '' } }).stream(pieces('一', '二'));
    assert.equal(readFileSync(`${helper}.heard`, 'utf8'), '一二');
    assert.equal(existsSync(`${bin}.args`), false);
  });

  test('助手没放出声音就收齐了用 afplay 播，放到一半出错才报错', async () => {
    const bin = fakeBin(0);
    const silent = fakeHelper('exit 3');
    await createAfplayPlayer({ bin, helper: { bin: silent, source: '' } }).stream(pieces('一', '二'));
    const [file] = argsOf(bin);
    assert.match(file ?? '', /yoyo-.*\.mp3$/);
    assert.equal(existsSync(file ?? ''), false, '临时文件删掉');

    const failing = fakeHelper('cat >/dev/null; exit 1');
    await assert.rejects(createAfplayPlayer({ bin, helper: { bin: failing, source: '' } }).stream(pieces('一')), {
      message: '播放助手退出 1',
    });
  });

  test('中途断了：播完收到的再报错', async () => {
    const helper = fakeHelper('cat > "$0.heard"');
    const player = createAfplayPlayer({ helper: { bin: helper, source: '' } });
    await assert.rejects(player.stream(pieces('一', new Error('断了'))), { message: '断了' });
    assert.equal(readFileSync(`${helper}.heard`, 'utf8'), '一');
  });

  test('助手还没编译：这次收齐了播，后台编好下次用；编不成记一行', async () => {
    const bin = fakeBin(0);
    const dir = mkdtempSync(join(tmpdir(), 'yoyo-'));
    const source = join(dir, 'play.swift');
    writeFileSync(source, '#!/bin/sh\ncat > "$0.heard"\n', { mode: 0o755 });
    // 假的 swiftc：-O -o <产物> <源码>
    const swiftc = fakeHelper('cp "$4" "$3"');
    const helper = { bin: join(dir, 'bin', 'yoyo-play'), source, swiftc };
    const player = createAfplayPlayer({ bin, helper });
    await player.stream(pieces('一'));
    assert.equal(argsOf(bin).length, 1);
    await waitFor(() => existsSync(helper.bin));
    await player.stream(pieces('二'));
    assert.equal(readFileSync(`${helper.bin}.heard`, 'utf8'), '二');

    const logger = memoryLogger();
    const broken = { ...helper, bin: join(dir, 'bin', 'nope'), swiftc: fakeHelper('exit 1') };
    await createAfplayPlayer({ bin, helper: broken, logger }).stream(pieces('一'));
    await waitFor(() => logger.lines.length > 0);
    assert.match(logger.lines.join(), /没编译成/);
  });

  test('fire 在后台播放，不等结束', async () => {
    const bin = fakeBin(0);
    createAfplayPlayer({ bin }).fire('/tmp/keys.wav', { volume: 0.18 });
    await waitFor(() => existsSync(`${bin}.args`) && argsOf(bin).length === 3);
    assert.deepEqual(argsOf(bin), ['-v', '0.18', '/tmp/keys.wav']);
  });
});
