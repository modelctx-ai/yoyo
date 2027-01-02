import assert from 'node:assert/strict';
import { describe, test } from 'vite-plus/test';

import { splitCommand } from './mcp-servers.ts';

const split = (line: string) => splitCommand(line, '/home/me');

describe('splitCommand', () => {
  test('照终端拆词：引号、反斜杠、开头的 ~/；引号没配对就报错', () => {
    assert.deepEqual(split('  npx -y  pkg '), ['npx', '-y', 'pkg']);
    assert.deepEqual(split(`node "~/my files/a.js" '$x "y"' a\\ b --p="1 2"`), [
      'node',
      '~/my files/a.js',
      '$x "y"',
      'a b',
      '--p=1 2',
    ]);
    assert.deepEqual(split('fs ~/Documents ~ a~/b'), ['fs', '/home/me/Documents', '/home/me', 'a~/b']);
    assert.deepEqual(split('a ""'), ['a', '']);
    assert.throws(() => split('node "a'), /引号没配上对/);
  });
});
