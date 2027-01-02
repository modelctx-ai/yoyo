import assert from 'node:assert/strict';
import {
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, test } from 'vite-plus/test';

import { folderScope } from '../features/approvals/grants.ts';
import type { Archiver } from '../ports/index.ts';
import { openDatabase } from '../storage/db.ts';
import { createRepos } from '../storage/repos.ts';
import { fillSecrets, restoreBackup, saveBackup, withoutSecrets } from './backup.ts';
import { resolvePaths, type Paths } from './paths.ts';
import { MASK } from './settings.ts';

const NOW = new Date(2027, 0, 2, 15, 30, 0);

/** 不开子进程：内容放在旁边的目录里，文件只记它在哪。 */
const archiver: Archiver = {
  pack(dir, file) {
    const box = mkdtempSync(join(tmpdir(), 'yoyo-box-'));
    cpSync(dir, box, { recursive: true, verbatimSymlinks: true });
    writeFileSync(file, box);
  },
  unpack: (file, dir) => cpSync(readFileSync(file, 'utf8'), dir, { recursive: true, verbatimSymlinks: true }),
};

interface Mac {
  readonly home: string;
  readonly paths: Paths;
}

function mac(): Mac {
  const home = mkdtempSync(join(tmpdir(), 'yoyo-mac-'));
  const dataDir = join(home, '.yoyo');
  mkdirSync(dataDir);
  return { home, paths: resolvePaths({ YOYO_HOME: dataDir, YOYO_CONFIG: join(dataDir, 'config.json') }) };
}

const readConfig = (paths: Paths): Record<string, unknown> =>
  JSON.parse(readFileSync(paths.configFile, 'utf8')) as Record<string, unknown>;

/** 用过一阵的一台：有联系人、答应过的目录、粘贴板、工作区、链过来的 Skill、登录过的服务器。 */
function used(): Mac {
  const { home, paths } = mac();
  const repos = createRepos(openDatabase(paths.dbFile));
  repos.contacts.insert({ id: 'c1', name: '小林', yoyo: '林林', note: '', createdAt: NOW.toISOString() });
  repos.approvalGrants.add({ tool: 'write', ...folderScope('write', join(paths.workspaceDir, 'notes'), 'notes') }, 0);
  repos.kv.set('channel-token', 'pet-token-123');
  repos.kv.set('place', '台北');
  openDatabase(paths.dbFile).prepare('INSERT INTO clipboard (text, at) VALUES (?, ?)').run('clip-secret-456', 'x');
  mkdirSync(join(paths.workspaceDir, 'notes'), { recursive: true });
  writeFileSync(join(paths.workspaceDir, 'notes', '周报.md'), '三件事');
  symlinkSync('/没有这个', join(paths.workspaceDir, 'broken'));
  const shared = join(home, 'skills', 'weekly');
  mkdirSync(shared, { recursive: true });
  writeFileSync(join(shared, 'SKILL.md'), '---\nname: weekly\n---\n');
  mkdirSync(paths.skillsDir);
  mkdirSync(join(home, 'more-skills'));
  symlinkSync(shared, join(paths.skillsDir, 'weekly'));
  symlinkSync('/没有这个', join(paths.skillsDir, 'gone'));
  mkdirSync(paths.modelsDir);
  writeFileSync(join(paths.modelsDir, 'big.bin'), 'x');
  writeFileSync(paths.mcpLoginsFile, '{"notion":"sealed","mail":"sealed"}');
  writeFileSync(
    paths.configFile,
    JSON.stringify({
      intervalSec: 900,
      llm: { apiKey: 'sk-1', model: 'm', baseUrl: 'https://x.test/v1' },
      files: { readable: [join(home, 'Documents'), `${home}2/other`] },
      skills: { dirs: ['~/more-skills', '~/nope'] },
    }),
  );
  return { home, paths };
}

const save = (from: Mac, more: { readonly keys?: boolean; readonly out?: string } = {}) =>
  saveBackup({
    ...from,
    db: openDatabase(from.paths.dbFile),
    version: '0.2.9',
    now: NOW,
    keys: false,
    archiver,
    ...more,
  });
const restore = (to: Mac, file: string, version: string | null = '0.2.9') =>
  restoreBackup({ ...to, file, version, now: NOW, archiver });

describe('备份', () => {
  test('换一台导回来：对话库、工作区、Skill、配置都在，旧主目录换成新的；密钥没带，说清楚要填哪些', () => {
    const from = used();
    const saved = save(from);
    assert.equal(saved.file, join(from.home, 'yoyo-备份-2027-01-02-153000.tar.gz'));
    assert.equal(statSync(saved.file).mode & 0o777, 0o600);
    assert.deepEqual(saved.hidden, ['llm.apiKey']);
    assert.deepEqual(saved.outside, ['~/more-skills']);
    assert.equal(
      readdirSync(from.paths.dataDir).some((name) => name.startsWith('.backup-')),
      false,
    );
    const box = readFileSync(saved.file, 'utf8');
    assert.deepEqual(readdirSync(box).toSorted(), [
      'agents',
      'artifacts',
      'backup.json',
      'config.json',
      'skills',
      'workspace',
      'yoyo.db',
    ]);
    const bytes = readFileSync(join(box, 'yoyo.db'));
    for (const secret of ['pet-token-123', 'clip-secret-456']) assert.equal(bytes.includes(secret), false, secret);
    assert.equal(readFileSync(join(box, 'config.json'), 'utf8').includes('sk-1'), false);

    const to = mac();
    const restored = restore(to, saved.file);
    assert.deepEqual(restored, { at: NOW, kept: null, missing: ['llm.apiKey'], logins: ['notion', 'mail'] });
    const repos = createRepos(openDatabase(to.paths.dbFile));
    assert.deepEqual(
      repos.contacts.list().map((contact) => contact.name),
      ['小林'],
    );
    assert.equal(repos.kv.get('place'), '台北');
    assert.deepEqual(
      repos.approvalGrants.list().map((grant) => grant.key),
      [`write:${join(to.paths.workspaceDir, 'notes')}`],
    );
    assert.equal(readFileSync(join(to.paths.workspaceDir, 'notes', '周报.md'), 'utf8'), '三件事');
    assert.ok(lstatSync(join(to.paths.workspaceDir, 'broken')).isSymbolicLink());
    assert.ok(lstatSync(join(to.paths.skillsDir, 'weekly')).isDirectory(), '链过来的 Skill 带的是内容');
    assert.deepEqual(readdirSync(to.paths.skillsDir), ['weekly']);
    const config = readConfig(to.paths);
    assert.deepEqual(config['files'], { readable: [join(to.home, 'Documents'), `${from.home}2/other`] });
    assert.equal(config['intervalSec'], 900);
    assert.equal(statSync(to.paths.configFile).mode & 0o777, 0o600);
  });

  test('同一台导回来：现在的挪到旁边不删，密钥用现在的；要带密钥就带上', () => {
    const one = used();
    const saved = save(one);
    const db = openDatabase(one.paths.dbFile);
    createRepos(db).contacts.remove('c1');
    db.close();
    writeFileSync(join(one.paths.workspaceDir, 'later.md'), '后来写的');
    writeFileSync(one.paths.configFile, JSON.stringify({ llm: { apiKey: 'sk-2' } }));
    const restored = restore(one, saved.file);
    assert.deepEqual([restored.missing, restored.logins], [[], []]);
    assert.ok(restored.kept);
    assert.equal(existsSync(join(one.paths.workspaceDir, 'later.md')), false);
    assert.equal(readFileSync(join(restored.kept, 'workspace', 'later.md'), 'utf8'), '后来写的');
    assert.ok(existsSync(join(restored.kept, 'yoyo.db')));
    assert.ok(existsSync(join(restored.kept, 'config.json')));
    assert.ok(existsSync(join(one.paths.modelsDir, 'big.bin')), '没带的原样留着');
    assert.equal((readConfig(one.paths)['llm'] as Record<string, unknown>)['apiKey'], 'sk-2');

    const other = used();
    const full = save(other, { keys: true, out: join(other.home, 'all.tar.gz') });
    assert.deepEqual([full.file, full.hidden], [join(other.home, 'all.tar.gz'), []]);
    const to = mac();
    assert.deepEqual(restore(to, full.file).missing, []);
    assert.equal((readConfig(to.paths)['llm'] as Record<string, unknown>)['apiKey'], 'sk-1');
    assert.throws(() => save(other, { out: full.file }), /已经有了/);
    assert.throws(() => save(other, { out: join(other.home, 'no', 'x.tar.gz') }), /没有 .*no 这个目录/);
  });

  test('不是备份、坏的、更新的 yoyo 存的：不导，现在的一动不动', () => {
    const from = used();
    const { file } = save(from);
    const box = readFileSync(file, 'utf8');
    const to = used();
    const before = readdirSync(to.paths.dataDir).toSorted();
    const refused = (pattern: RegExp, version: string | null = '0.2.9'): void => {
      assert.throws(() => restore(to, file, version), pattern);
      assert.deepEqual(readdirSync(to.paths.dataDir).toSorted(), before);
    };
    refused(/更新的 yoyo（0\.2\.9）存的/, '0.2.8');
    writeFileSync(join(box, 'config.json'), '{"llm":');
    refused(/读不了/);
    writeFileSync(join(box, 'yoyo.db'), '不是库');
    refused(/库读不了/);
    writeFileSync(join(box, 'backup.json'), '{}');
    refused(/不是 yoyo 的备份/);
    writeFileSync(file, '/没有这个');
    refused(/不是 yoyo 的备份/);
    assert.throws(() => restore(to, join(to.home, 'nope.tar.gz')), /没有 .* 这个文件/);
  });

  test('放进来时出错：挪走的都放回去', () => {
    const { file } = save(used());
    const to = used();
    // 配置的位置放不进去：库和目录已经换了，要退回来
    const stuck = { ...to, paths: { ...to.paths, configFile: join(to.home, 'no', 'config.json') } };
    assert.throws(() => restore(stuck, file), /没导成，原来的都放回去了/);
    assert.deepEqual(
      readdirSync(to.paths.dataDir).filter((name) => /restore/.test(name)),
      [],
    );
    assert.ok(existsSync(join(to.paths.modelsDir, 'big.bin')));
    assert.ok(lstatSync(join(to.paths.skillsDir, 'weekly')).isSymbolicLink(), '还是原来那份');
  });
});

test('配置里的密钥：名字像的、MCP 的 env 和 headers、跟在参数和网址里的都不带；导回时同一位置有就用', () => {
  const raw = {
    speech: { apiKey: '', baseUrl: 'https://api.test' },
    llm: { apiKey: 'a', maxTokens: 5 },
    mcpServers: {
      mail: { command: 'npx', args: ['-y', 'mail', '--token', 'b', '--api-key=c', '--port=1'], env: { MAIL: 'd' } },
      web: { url: 'https://h.test/mcp?api_key=e', headers: { 'X-Any': 'f' } },
      plain: { url: 'https://h.test/mcp', oauth: { clientId: 'id', clientSecret: 'g' } },
    },
  };
  const masked = withoutSecrets(raw);
  assert.deepEqual(masked, {
    speech: { apiKey: '', baseUrl: 'https://api.test' },
    llm: { apiKey: MASK, maxTokens: 5 },
    mcpServers: {
      mail: { command: 'npx', args: ['-y', 'mail', '--token', MASK, MASK, '--port=1'], env: { MAIL: MASK } },
      web: { url: MASK, headers: { 'X-Any': MASK } },
      plain: { url: 'https://h.test/mcp', oauth: { clientId: 'id', clientSecret: MASK } },
    },
  });
  assert.deepEqual(fillSecrets(masked, raw), { config: raw, missing: [] });
  const other = { mcpServers: { mail: { ...raw.mcpServers.mail, args: ['-y', 'other', '--token', 'z', 'y', 'x'] } } };
  const filled = fillSecrets(masked, other);
  assert.deepEqual(filled.missing, [
    'llm.apiKey',
    'mcpServers.mail.args[3]',
    'mcpServers.mail.args[4]',
    'mcpServers.web.url',
    'mcpServers.web.headers.X-Any',
    'mcpServers.plain.oauth.clientSecret',
  ]);
});
