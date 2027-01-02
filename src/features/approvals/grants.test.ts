import assert from 'node:assert/strict';
import { test } from 'vite-plus/test';

import { memoryRepos } from '../../runtime/testing.ts';
import { ApprovalError, requestApproval } from './approvals.ts';
import {
  approveAlways,
  commandScope,
  covers,
  folderScope,
  forgetServerGrants,
  isGranted,
  mcpScope,
  revokeGrant,
} from './grants.ts';

const NOW = new Date(2027, 0, 2, 15, 0, 0);

const commandKey = (command: string): string => commandScope(command).key;
const folderKey = (kind: 'read' | 'write', folder: string): string => folderScope(kind, folder, folder).key;

test('命令的同类：普通命令按开头的程序，git 这类连子命令，能跑别的代码的和连着写的只认一模一样的', () => {
  assert.deepEqual(commandScope('ls -la notes'), { key: 'bash:ls', label: '跑 ls 命令' });
  assert.deepEqual(commandScope('git status --short'), { key: 'bash:git status', label: '跑 git status 命令' });
  assert.equal(commandKey('grep -n "周报" a.md'), 'bash:grep');
  for (const command of [
    'python3 plot.py',
    'bash -c ls',
    'env ls',
    'find . -delete',
    './run.sh',
    'FOO=1 ls',
    'git -C .. push',
    'ls; rm a',
    'ls && rm a',
    'ls | sh',
    'ls $(rm a)',
    'ls `rm a`',
    'ls > a.md',
    'ls\nrm a',
    'ls \\\nrm',
  ]) {
    assert.equal(commandKey(command), `bash=${command}`, command);
    assert.equal(covers('bash:ls', commandKey(command)), false, command);
  }
  assert.equal(covers(commandKey('git status'), commandKey('git push')), false);
  assert.ok(commandScope(`python3 ${'x'.repeat(200)}`).label.length < 80);
});

test('目录的同类：子目录也算，名字像的、上一层的、读换成写的都不算', () => {
  assert.ok(covers(folderKey('write', '/w/notes'), folderKey('write', '/w/notes/2027')));
  for (const asked of [folderKey('write', '/w/notes2'), folderKey('write', '/w'), folderKey('read', '/w/notes')]) {
    assert.equal(covers(folderKey('write', '/w/notes'), asked), false, asked);
  }
});

test('答应一类：这条批准，已经在等的同类一起批准，更窄的并进来；收回以后不算；只能批一次的说清楚', () => {
  const repos = memoryRepos({ now: () => NOW });
  const ask = (folder: string | null): number =>
    requestApproval(
      repos,
      {
        tool: 'write',
        summary: `写 ${folder}`,
        input: {},
        task: null,
        scope: folder === null ? undefined : folderScope('write', folder, folder),
      },
      NOW,
    ).id;
  const [narrow, wide, inner, other, once] = ['/w/a/b', '/w/a', '/w/a/c', '/w/z', null].map(ask) as [
    number,
    number,
    number,
    number,
    number,
  ];
  repos.approvalGrants.add({ tool: 'write', ...folderScope('write', '/w/a/b', '/w/a/b') }, 0);
  const { grant } = approveAlways(repos, wide, NOW, 'web');
  assert.deepEqual(
    repos.approvalGrants.list().map((item) => item.label),
    ['写和改 /w/a 里的'],
  );
  assert.deepEqual(
    [narrow, wide, inner, other, once].map((id) => repos.approvals.get(id)?.state),
    ['approved', 'approved', 'approved', 'pending', 'pending'],
  );
  assert.ok(isGranted(repos, folderScope('write', '/w/a/d/e', '')));
  assert.throws(() => approveAlways(repos, once, NOW, 'web'), /只能批这一次/);
  assert.throws(() => approveAlways(repos, wide, NOW, 'web'), ApprovalError);
  assert.throws(() => approveAlways(repos, 99, NOW, 'web'), /没有批准请求 #99/);

  assert.equal(revokeGrant(repos, grant.id, 'web').label, '写和改 /w/a 里的');
  assert.equal(isGranted(repos, folderScope('write', '/w/a', '')), false);
  assert.throws(() => revokeGrant(repos, grant.id, 'web'), /没有答应过的/);
});

test('MCP：删了服务器或重新定了工具怎么给，以前答应过的不算；别的不动', () => {
  const repos = memoryRepos({ now: () => NOW });
  const add = (server: string, tool: string): unknown =>
    repos.approvalGrants.add({ tool, ...mcpScope(server, tool) }, 0);
  add('mail', 'send');
  add('mail', 'list');
  add('mail2', 'send');
  repos.approvalGrants.add({ tool: 'bash', ...commandScope('ls') }, 0);
  const labels = (): string[] => repos.approvalGrants.list().map((item) => item.label);
  forgetServerGrants(repos, 'mail', 'send');
  assert.deepEqual(labels(), ['跑 ls 命令', '用 mail2 的 send 工具', '用 mail 的 list 工具']);
  forgetServerGrants(repos, 'mail');
  assert.deepEqual(labels(), ['跑 ls 命令', '用 mail2 的 send 工具']);
});
