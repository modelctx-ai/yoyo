/** 备份用系统的 `tar` 打成 `.tar.gz`、再取出来。不装 yoyo 也打得开。 */
import { execFileSync } from 'node:child_process';

import type { Archiver } from '../../ports/index.ts';

export function createArchiver(): Archiver {
  // macOS 的 tar：不另存 `._` 文件；从 app 里跑没有语言环境，中文文件名要给一个才认
  const locale = process.platform === 'darwin' ? 'en_US.UTF-8' : 'C.UTF-8';
  const tar = (...args: string[]): void => {
    execFileSync('tar', args, {
      stdio: ['ignore', 'ignore', 'pipe'],
      env: { ...process.env, LC_ALL: locale, COPYFILE_DISABLE: '1' },
    });
  };
  return {
    pack: (dir, file) => tar('-czf', file, '-C', dir, '.'),
    unpack: (file, dir) => tar('-xzf', file, '-C', dir),
  };
}
