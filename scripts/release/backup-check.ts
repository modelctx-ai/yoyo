/** 真的用系统的 tar 打一回、取一回：中文文件名、链接、权限都还在，别人读不到。CI 在 macOS 上用。 */
import assert from 'node:assert/strict';
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  readlinkSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { createArchiver } from '../../src/adapters/platform/archive.ts';

const root = mkdtempSync(join(tmpdir(), 'yoyo-backup-check-'));
const long = `${'很长的文件名'.repeat(8)}.md`;
try {
  const [from, to, file] = [join(root, 'from'), join(root, 'to'), join(root, 'yoyo-备份.tar.gz')];
  mkdirSync(join(from, 'workspace', '周报'), { recursive: true });
  mkdirSync(to);
  writeFileSync(join(from, 'workspace', '周报', long), '三件事');
  writeFileSync(join(from, 'run.sh'), '#!/bin/sh\n', { mode: 0o700 });
  symlinkSync('run.sh', join(from, 'link'));
  writeFileSync(file, '', { mode: 0o600 });
  const archiver = createArchiver();
  archiver.pack(from, file);
  assert.equal(statSync(file).mode & 0o777, 0o600);
  archiver.unpack(file, to);
  assert.deepEqual(new Set(readdirSync(to)), new Set(['link', 'run.sh', 'workspace']));
  assert.equal(readFileSync(join(to, 'workspace', '周报', long), 'utf8'), '三件事');
  assert.equal(readlinkSync(join(to, 'link')), 'run.sh');
  assert.equal(statSync(join(to, 'run.sh')).mode & 0o777, 0o700);
  assert.throws(() => archiver.unpack(join(to, 'run.sh'), to));
  process.stdout.write('备份能打能取\n');
} finally {
  rmSync(root, { recursive: true, force: true });
}
