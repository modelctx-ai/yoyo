/**
 * Skill：带 `SKILL.md` 的目录，写着一类事该怎么做（<https://agentskills.io/specification>）。找、读、给模型按需加载由 ctx 的
 * `ctx-skills` 做；这里只定从哪些目录找、哪些关掉，问题换成中文记一行。
 * 平时模型只看到名字和一句说明，要用时调 `skill` 读全文；附带的文件用 `read` 读，脚本只能经 `bash` 在沙箱里跑。
 * Skill 是说明文字，给不了自己权限：`allowed-tools` 只显示，开关是 `ask`、`deny` 的照旧。
 */
import { homedir } from 'node:os';

import { createSkills, type Skill, type SkillProblem, type Skills } from '@modelctx-ai/ctx-skills';

import type { SkillsConfig } from '../app/config.ts';
import type { Paths } from '../app/paths.ts';
import type { Logger } from '../ports/index.ts';
import { expandPath, real } from './files.ts';

/** 读 Skill 全文的工具，也是它的执行环境的名字。 */
export const SKILL_TOOL = 'skill';

export interface YoyoSkillsOptions {
  /** 每次现问，`skills.disabled` 改了下一轮就跟上。`dirs` 只在建的时候读。 */
  readonly config: () => Pick<SkillsConfig, 'dirs' | 'disabled'>;
  readonly paths: Pick<Paths, 'skillsDir'>;
  readonly home?: string;
  /** 用不了的、写法不对的各记一行，没变的不重复记。不给就不记。 */
  readonly logger?: Pick<Logger, 'warn'>;
}

export interface YoyoSkills {
  readonly skills: Skills;
  /** 从哪些目录找：数据目录下的 `skills` 在最前，同名的以它的为准。 */
  readonly dirs: readonly string[];
  /** 重新扫一遍，跟上放进来的、改了的、关掉的。每一轮之前调，没变的文件不重读。 */
  refresh(): void;
  /** 开着的 Skill 所在的目录（真实路径），`read` 照它放行。 */
  directories(): string[];
}

const PROBLEMS: readonly (readonly [RegExp, (match: RegExpExecArray) => string])[] = [
  [/^SKILL\.md must start with YAML frontmatter/, () => '开头要有 --- 包着的 frontmatter'],
  [/^Invalid YAML frontmatter: (.*)$/s, (match) => `frontmatter 读不懂：${match[1]}`],
  [/^The YAML frontmatter must be a mapping/, () => 'frontmatter 要写成「键: 值」'],
  [/^"description" is required/, () => '要写 description，模型按它挑'],
  [/^SKILL\.md is larger than/, () => 'SKILL.md 超过 1 MB，太大了'],
  [/^"(.*)" is already taken by (.*)$/s, (match) => `和 ${match[2]} 重名（${match[1]}）`],
  [/^no "name"/, () => '没写 name，用目录名'],
  [/^name "(.*)" does not match the directory name/s, (match) => `name「${match[1]}」和目录名不一样`],
  [/^name "(.*)" should be/s, (match) => `name「${match[1]}」只该用小写字母、数字和单个 -，最多 64 个字`],
  [
    /^description is (\d+) characters, only the first (\d+)/,
    (match) => `description 有 ${match[1]} 个字，只用前 ${match[2]} 个`,
  ],
];

/** ctx-skills 报的问题换成一行中文；认不出的原样交出去，不丢。 */
export function problemText(problem: Pick<SkillProblem, 'message' | 'skipped'>): string {
  let text = problem.message;
  for (const [pattern, say] of PROBLEMS) {
    const match = pattern.exec(problem.message);
    if (match) {
      text = say(match);
      break;
    }
  }
  return problem.skipped ? `用不了，跳过：${text}` : text;
}

/** 现在是什么状态：开着、关着，或者作者写了不让模型自己用。 */
export function skillState(skill: Skill): string {
  if (!skill.enabled) return '关着';
  return skill.modelInvocable ? '开着' : '作者设了不让模型用';
}

export function createYoyoSkills(options: YoyoSkillsOptions): YoyoSkills {
  const home = options.home ?? homedir();
  const dirs = [
    ...new Set([options.paths.skillsDir, ...options.config().dirs.map((dir) => expandPath(dir, home, home))]),
  ];
  const skills = createSkills({
    dirs,
    name: SKILL_TOOL,
    tool: SKILL_TOOL,
    enabled: (skill) => !options.config().disabled.includes(skill.name),
  });
  let told = new Set<string>();
  const tell = (): void => {
    const lines = new Set(skills.scan().problems.map((problem) => `Skill ${problem.path}：${problemText(problem)}`));
    for (const line of lines) if (!told.has(line)) options.logger?.warn(line);
    told = lines;
  };
  tell();
  return {
    skills,
    dirs: dirs.map(real),
    refresh() {
      skills.refresh();
      tell();
    },
    directories: () =>
      skills
        .scan()
        .skills.filter((skill) => skill.enabled && skill.modelInvocable)
        .map((skill) => skill.directory),
  };
}
