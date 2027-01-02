import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { describe, test } from 'vite-plus/test';

import { memoryLogger } from '../runtime/testing.ts';
import { createYoyoSkills, problemText, skillState } from './skills.ts';

function put(directory: string, text: string): void {
  mkdirSync(directory, { recursive: true });
  writeFileSync(join(directory, 'SKILL.md'), text);
}

function rig() {
  const home = realpathSync(mkdtempSync(join(tmpdir(), 'yoyo-home-')));
  return { home, paths: { skillsDir: join(home, '.yoyo', 'skills') } };
}

describe('Skill', () => {
  test('先看数据目录下的，再看 skills.dirs 里的（~ 算主目录）；同名的以前面的为准；链进来的按真实目录放行', () => {
    const { home, paths } = rig();
    put(join(paths.skillsDir, 'weekly'), '---\nname: weekly\ndescription: 我的\n---\n甲');
    put(join(home, '.agents', 'skills', 'weekly'), '---\nname: weekly\ndescription: 别人的\n---\n乙');
    put(join(home, 'repo', 'pdf'), '---\nname: pdf\ndescription: 读 PDF\n---\n丙');
    symlinkSync(join(home, 'repo', 'pdf'), join(home, '.agents', 'skills', 'pdf'));
    const logger = memoryLogger();
    const made = createYoyoSkills({
      config: () => ({ dirs: ['~/.agents/skills'], disabled: [] }),
      paths,
      home,
      logger,
    });
    assert.deepEqual(made.dirs, [paths.skillsDir, join(home, '.agents', 'skills')]);
    assert.deepEqual(made.directories().toSorted(), [join(paths.skillsDir, 'weekly'), join(home, 'repo', 'pdf')]);
    assert.match(made.skills.load('weekly')!, /甲/);
    const line = `Skill ${join(home, '.agents', 'skills', 'weekly', 'SKILL.md')}：用不了，跳过：和 ${join(paths.skillsDir, 'weekly', 'SKILL.md')} 重名（weekly）`;
    assert.deepEqual(logger.lines, [line]);
    made.refresh();
    assert.deepEqual(logger.lines, [line], '没变的不重复记');
  });

  test('disabled 每次刷新现读；作者设了不让模型用的看得到、不放行', () => {
    const { home, paths } = rig();
    put(join(paths.skillsDir, 'a'), '---\nname: a\ndescription: 甲\n---\n');
    put(join(paths.skillsDir, 'b'), '---\nname: b\ndescription: 乙\ndisable-model-invocation: true\n---\n');
    let disabled: string[] = [];
    const made = createYoyoSkills({ config: () => ({ dirs: [], disabled }), paths, home });
    assert.deepEqual(made.skills.scan().skills.map(skillState), ['开着', '作者设了不让模型用']);
    assert.deepEqual(made.directories(), [join(paths.skillsDir, 'a')]);
    disabled = ['a'];
    made.refresh();
    assert.deepEqual(made.skills.scan().skills.map(skillState), ['关着', '作者设了不让模型用']);
    assert.equal(made.skills.definition(), undefined);
  });

  test('ctx-skills 报的问题都有中文，认不出的原样给', () => {
    const { home, paths } = rig();
    put(join(paths.skillsDir, 'bad-yaml'), '---\nname: [\n---\n');
    put(join(paths.skillsDir, 'list'), '---\n- a\n---\n');
    put(join(paths.skillsDir, 'nodesc'), '---\nname: nodesc\n---\n');
    put(join(paths.skillsDir, 'huge'), `---\nname: huge\n---\n${'x'.repeat(1024 * 1024)}`);
    put(join(paths.skillsDir, 'noname'), '---\ndescription: 甲\n---\n');
    put(join(paths.skillsDir, 'odd'), `---\nname: Odd Name\ndescription: ${'长'.repeat(1025)}\n---\n`);
    const { problems } = createYoyoSkills({ config: () => ({ dirs: [], disabled: [] }), paths, home }).skills.scan();
    const said = problems.map((item) => `${dirname(item.path).split('/').at(-1)}：${problemText(item)}`);
    assert.match(said[0]!, /^bad-yaml：用不了，跳过：frontmatter 读不懂：/);
    assert.deepEqual(said.slice(1), [
      'huge：用不了，跳过：SKILL.md 超过 1 MB，太大了',
      'list：用不了，跳过：frontmatter 要写成「键: 值」',
      'nodesc：用不了，跳过：要写 description，模型按它挑',
      'noname：没写 name，用目录名',
      'odd：name「Odd Name」和目录名不一样',
      'odd：name「Odd Name」只该用小写字母、数字和单个 -，最多 64 个字',
      'odd：description 有 1025 个字，只用前 1024 个',
    ]);
    assert.equal(problemText({ message: 'EACCES: denied', skipped: true }), '用不了，跳过：EACCES: denied');
  });
});
