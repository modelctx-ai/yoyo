import { execFile, spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { promisify } from 'node:util';

import type { AudioPlayer, Logger, PlayOptions } from '../../ports/index.ts';

export interface AfplayOptions {
  /** 播放程序，缺省 macOS 自带的 afplay。测试时换成假的。 */
  readonly bin?: string;
  /** 边收边播的助手（play.swift）：afplay 只认整个文件。不给就收齐了再用 afplay 播。 */
  readonly helper?: {
    /** 助手的可执行文件。不在就在后台把源码编译到这里，编好之前收齐了再播。 */
    readonly bin: string;
    readonly source: string;
    /** Swift 编译器，缺省 swiftc。测试时换成假的。 */
    readonly swiftc?: string;
  };
  readonly logger?: Logger;
}

/** 助手一点声音都没放出来时的退出码，和 play.swift 里的一致。 */
const SILENT_EXIT = 3;

function argsFor(file: string, options: PlayOptions | undefined): string[] {
  return options?.volume === undefined ? [file] : ['-v', String(options.volume), file];
}

/** 起助手。`done` 是退出码，没起来算一点声音都没放出来。 */
function startHelper(file: string) {
  const child = spawn(file, [], { stdio: ['pipe', 'ignore', 'ignore'] });
  child.stdin.on('error', () => {
    /* 助手先退了，看退出码 */
  });
  const done = new Promise<number | null>((resolve) => {
    child.once('error', () => resolve(SILENT_EXIT));
    child.once('exit', resolve);
  });
  return { stdin: child.stdin, done };
}

/** 用 afplay 播放本地音频；边合成边到的交给播放助手。 */
export function createAfplayPlayer(options: AfplayOptions = {}): AudioPlayer {
  const bin = options.bin ?? 'afplay';
  const { helper, logger } = options;
  let building = false;

  function play(file: string, playOptions?: PlayOptions): Promise<void> {
    return new Promise((resolve, reject) => {
      const child = spawn(bin, argsFor(file, playOptions), { stdio: 'ignore' });
      child.once('error', reject);
      child.once('exit', (code) => {
        if (code === 0) resolve();
        else reject(new Error(`afplay 退出 ${code}`));
      });
    });
  }

  /** 在后台编译助手，一个进程只试一次。先编到旁边再改名，不会用到编了一半的。 */
  async function build(target: NonNullable<AfplayOptions['helper']>): Promise<void> {
    if (building) return;
    building = true;
    const part = `${target.bin}.${process.pid}.part`;
    try {
      mkdirSync(dirname(target.bin), { recursive: true, mode: 0o700 });
      await promisify(execFile)(target.swiftc ?? 'swiftc', ['-O', '-o', part, target.source]);
      renameSync(part, target.bin);
    } catch {
      rmSync(part, { force: true });
      logger?.warn('播放助手没编译成，语音等整句合成完再放');
    }
  }

  async function playWhole(chunks: readonly Uint8Array[]): Promise<void> {
    const file = join(tmpdir(), `yoyo-${randomUUID()}.mp3`);
    writeFileSync(file, Buffer.concat(chunks), { mode: 0o600 });
    try {
      await play(file);
    } finally {
      rmSync(file, { force: true });
    }
  }

  return {
    play,
    async stream(audio) {
      const ready = helper !== undefined && existsSync(helper.bin);
      if (helper && !ready) void build(helper);
      const running = ready ? startHelper(helper.bin) : null;
      const chunks: Uint8Array[] = [];
      let broken: { readonly error: unknown } | null = null;
      try {
        for await (const chunk of audio) {
          chunks.push(chunk);
          // 一句话最多几百 KB，不等助手读完
          if (running?.stdin.writable) running.stdin.write(chunk);
        }
      } catch (error) {
        broken = { error };
      }
      running?.stdin.end();
      const code = running ? await running.done : SILENT_EXIT;
      if (code === SILENT_EXIT) await playWhole(chunks);
      else if (code !== 0) throw new Error(`播放助手退出 ${code}`);
      if (broken) throw broken.error;
    },
    fire(file, playOptions) {
      try {
        const child = spawn(bin, argsFor(file, playOptions), { stdio: 'ignore', detached: true });
        child.once('error', () => {
          /* 后台播放是附带的，放不出来也不管 */
        });
        child.unref();
      } catch {
        /* 同上 */
      }
    },
  };
}
