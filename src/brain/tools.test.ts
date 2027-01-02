import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { describe, test } from 'vite-plus/test';

import {
  createContext,
  createMemoryStore,
  createOrchestrator,
  type LocalToolRegistry,
  type ToolOutput,
} from '@modelctx-ai/ctx';
import { MockLanguageModelV4 } from 'ai/test';

import type { ActivityRecord, ScheduleItem } from '../kernel/types.ts';
import type { Repos, WebSearch } from '../ports/index.ts';
import { generateReply } from './compose.ts';
import { recordUser, yoyoProjection } from './context.ts';
import { createYoyoHarness } from './harness.ts';
import { mergeAgents, parseAgentFile } from '../features/tasks/agents.ts';
import { createAgentTask } from '../features/tasks/tasks.ts';
import { createArtifactFiles } from '../storage/artifacts.ts';
import { createRepos } from '../storage/repos.ts';
import { parseConfig } from '../app/config.ts';
import { resolvePaths } from '../app/paths.ts';
import { createFileAccess } from './files.ts';
import { addTaskWorkerTools, createYoyoTools, splitCommand } from './tools.ts';

type DoGenerateResult = Awaited<ReturnType<MockLanguageModelV4['doGenerate']>>;

const usage = {
  inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 1, text: 1, reasoning: 0 },
};

/** 只在内存里的 Repos，够工具用。 */
function memoryRepos(): Repos & { readonly events: ActivityRecord[] } {
  const schedule: ScheduleItem[] = [];
  const events: ActivityRecord[] = [];
  const kv = new Map<string, string>();
  const sqlite = createRepos(new DatabaseSync(':memory:'));
  return {
    events,
    contacts: { list: () => [], insert: () => {}, remove: () => false },
    schedule: {
      list: () => schedule.toSorted((a, b) => a.time.localeCompare(b.time)),
      insert: (item) => {
        schedule.push(item);
      },
      markFired: (id, occurrence) => {
        const index = schedule.findIndex((item) => item.id === id);
        const found = schedule[index];
        if (found) schedule[index] = { ...found, lastFired: occurrence };
      },
      update: (next) => {
        const index = schedule.findIndex((item) => item.id === next.id);
        if (index >= 0) schedule[index] = next;
        return index >= 0;
      },
      remove: () => false,
    },
    clipboard: { list: () => [], insert: () => {} },
    memes: { read: () => null, write: () => {} },
    activity: {
      record: (event) => {
        events.push({ ...event, at: new Date(0).toISOString() });
      },
      list: (limit = 20) => events.slice(-limit),
    },
    spoken: { recent: () => [], remember: () => {} },
    kv: {
      get: (key) => kv.get(key) ?? null,
      set: (key, value) => {
        kv.set(key, value);
      },
    },
    tasks: { list: () => [] },
    agentTasks: sqlite.agentTasks,
    artifacts: sqlite.artifacts,
    approvals: sqlite.approvals,
    approvalGrants: sqlite.approvalGrants,
  };
}

function searcher(result: string | Error, queries: string[] = []): WebSearch {
  return {
    search: async (query) => {
      queries.push(query);
      if (result instanceof Error) throw result;
      return result;
    },
  };
}

/** 经注册表包好的工具执行一次，拆出结果：文字是字符串，JSON 是原值。 */
async function run(registry: LocalToolRegistry, name: string, input: unknown = {}): Promise<unknown> {
  const picked = registry.toolSet([name])[name];
  assert.ok(picked?.execute, `没有工具 ${name}`);
  const output = (await picked.execute(input, { toolCallId: 'c1', messages: [], context: {} })) as ToolOutput;
  if (output.type === 'text') return output.text;
  if (output.type === 'json') return output.value;
  throw new Error(`工具 ${name} 的结果是 ${output.type}`);
}

/** 2026-10-23（周五）14:10，本地时间。 */
const NOW = new Date(2026, 9, 23, 14, 10);

/** 在 `now` 这一刻加一条提醒，返回它落到的日期。 */
async function dateOf(now: Date, input: Record<string, unknown>): Promise<string | null> {
  const tools = createYoyoTools({ repos: memoryRepos(), search: null, now: () => now });
  return ((await run(tools, 'add_alarm', { title: '提醒', ...input })) as ScheduleItem).date;
}

const TAIPEI = JSON.stringify({ name: '台北', latitude: 25.0375, longitude: 121.5637 });

function forecast(status = 200): { fetch: typeof fetch; urls: string[] } {
  const urls: string[] = [];
  const fake = async (input: string | URL | Request) => {
    urls.push(input instanceof Request ? input.url : String(input));
    if (status !== 200) return new Response('{}', { status });
    const time = Array.from({ length: 8 }, (_, i) => `2026-10-23T${String(14 + i).padStart(2, '0')}:00`);
    return Response.json({
      hourly: {
        time,
        temperature_2m: [20, 20.4, 21, 21, 19, 18, 18, 17],
        precipitation_probability: [0, 0, 10, 10, 60, 70, 20, 0],
        weather_code: [0, 0, 2, 2, 61, 61, 3, 3],
      },
    });
  };
  return { fetch: fake, urls };
}

describe('brain/tools', () => {
  test('注册表里有搜索、天气、闹钟；没有搜索就不给 web_search', () => {
    const repos = memoryRepos();
    const full = createYoyoTools({ repos, search: searcher('x') });
    assert.deepEqual(
      full.list().map((info) => `${info.name}@${info.source}`),
      ['web_search@local', 'weather_forecast@local', 'list_alarms@local', 'add_alarm@local', 'update_alarm@local'],
    );
    const offline = createYoyoTools({ repos, search: null });
    assert.deepEqual(
      offline.list().map((info) => info.name),
      ['weather_forecast', 'list_alarms', 'add_alarm', 'update_alarm'],
    );
  });

  test('web_search 调搜索并记一条 search；搜不到或出错也回一句话', async () => {
    const repos = memoryRepos();
    const queries: string[] = [];
    const found = createYoyoTools({ repos, search: searcher('台北今天晴，28 度', queries) });
    assert.equal(await run(found, 'web_search', { query: '台北天气' }), '台北今天晴，28 度');
    assert.deepEqual(queries, ['台北天气']);
    assert.deepEqual(
      repos.events.map((event) => `${event.type}:${String(event['query'])}`),
      ['search:台北天气'],
    );
    assert.equal(await run(createYoyoTools({ repos, search: searcher('  ') }), 'web_search', { query: 'x' }), '没搜到');
    assert.equal(
      await run(createYoyoTools({ repos, search: searcher(new Error('anysearch 退出 1')) }), 'web_search', {
        query: 'x',
      }),
      '搜索没做成：anysearch 退出 1',
    );
    assert.equal(repos.events.length, 1, '没搜到不记');
  });

  test('weather_forecast 用存过的地点查接下来几个小时，不带「快下班啦」', async () => {
    const repos = memoryRepos();
    repos.kv.set('place', TAIPEI);
    const { fetch, urls } = forecast();
    const tools = createYoyoTools({ repos, search: null, fetch, now: () => NOW });
    assert.equal(
      await run(tools, 'weather_forecast'),
      '台北接下来几个小时，14点左右 20 度，晴；16点左右 21 度，多云；18点左右 19 度，下雨，降雨大概 60%。出门记得带伞。',
    );
    assert.equal(urls.length, 1);
    assert.match(urls[0]!, /^https:\/\/api\.open-meteo\.com\/v1\/forecast\?latitude=25\.0375/);
  });

  test('weather_forecast 查不到就照实说', async () => {
    const repos = memoryRepos();
    repos.kv.set('place', TAIPEI);
    const tools = createYoyoTools({ repos, search: null, fetch: forecast(500).fetch, now: () => NOW });
    assert.equal(await run(tools, 'weather_forecast'), '天气没查到：天气接口 500');
  });

  test('yoyo 工具：一行命令拆成参数交给命令行，输出原样交回；跑不成说一句', async () => {
    const calls: (readonly string[])[] = [];
    const tools = createYoyoTools({
      repos: memoryRepos(),
      search: null,
      cli: async (argv) => {
        calls.push(argv);
        if (argv[0] === 'boom') throw new Error('命令跑太久，停下了');
        return argv[0] === 'quiet' ? '' : '#1\t在做\t1/2\t整理周报';
      },
    });
    assert.equal(await run(tools, 'yoyo', { command: 'task list --state running' }), '#1\t在做\t1/2\t整理周报');
    assert.equal(await run(tools, 'yoyo', { command: 'quiet' }), '（没有输出）');
    assert.equal(await run(tools, 'yoyo', { command: 'boom' }), '命令没跑成：命令跑太久，停下了');
    assert.deepEqual(calls[0], ['task', 'list', '--state', 'running']);
    assert.equal(
      createYoyoTools({ repos: memoryRepos(), search: null })
        .list()
        .some((info) => info.name === 'yoyo'),
      false,
    );
  });

  test('拆命令：引号里的算一个，开头的 yoyo 去掉', () => {
    assert.deepEqual(splitCommand('yoyo search "本周 周报" --in tasks'), ['search', '本周 周报', '--in', 'tasks']);
    assert.deepEqual(splitCommand('  task  show 3 '), ['task', 'show', '3']);
    assert.deepEqual(splitCommand("search '周报'"), ['search', '周报']);
    assert.deepEqual(splitCommand(''), []);
  });

  test('子任务：主线程能派、取消（看用 yoyo 命令行）；子 agent 那份没有派的，只有拆 todo、标状态、交结果、交不了', async () => {
    const repos = memoryRepos();
    const main = createYoyoTools({ repos, search: null, tasks: true, now: () => NOW });
    assert.deepEqual(
      main
        .list()
        .map((info) => info.name)
        .filter((name) => name.startsWith('task_')),
      ['task_create', 'task_cancel', 'task_answer'],
    );
    const worker = createYoyoTools({ repos, search: null });
    addTaskWorkerTools(worker, { repos, now: () => NOW });
    assert.deepEqual(
      worker
        .list()
        .map((info) => info.name)
        .filter((name) => name.startsWith('task_')),
      ['task_plan', 'task_todo', 'task_ask', 'task_finish', 'task_fail'],
    );

    assert.equal(
      await run(main, 'task_create', { title: '整理周报', goal: '本周进展', criteria: ['三个项目都有'] }),
      '开了子任务 #1「整理周报」，交给 general，排队等着做',
    );
    assert.equal(await run(main, 'task_create', { title: ' ', goal: 'x', criteria: [] }), '标题不能空着');
    assert.equal(repos.agentTasks.get(1)?.origin, 'main');

    // 子 agent 的工具只对在做的任务有效，规则不让做的原样交回去
    assert.equal(await run(worker, 'task_plan', { id: 1, todos: ['收集'] }), '子任务 #1 现在是「排队」，不能再改');
    repos.agentTasks.update(1, { state: 'running' }, NOW.getTime());
    assert.equal(await run(worker, 'task_plan', { id: 1, todos: ['收集', '写'] }), 'todo 定好了，一共 2 项');
    assert.equal(await run(worker, 'task_todo', { id: 1, index: 1, state: 'done' }), '改好了，还剩 1 项');
    assert.equal(
      await run(worker, 'task_finish', { id: 1, result: '周报', checks: [] }),
      '还有 todo 没做完：2. 写。做完或跳过再交',
    );
    assert.equal(
      await run(worker, 'task_todo', { id: 1, index: 2, state: 'done' }),
      '改好了，todo 都做完了；对一遍验收标准再交结果',
    );
    const checks = [{ criterion: '三个项目都有', met: true, evidence: '有' }];
    assert.equal(await run(worker, 'task_finish', { id: 1, result: '周报', checks }), '交好了，子任务 #1 做完');
    assert.equal(await run(main, 'task_cancel', { id: 1 }), '子任务 #1 已经「做完」');
  });

  test('子任务中途问主人：子 agent 用 task_ask 问，这一轮停下；主线程用 task_answer 按编号交回回答；对不上的原样交回去', async () => {
    const repos = memoryRepos();
    const main = createYoyoTools({ repos, search: null, tasks: true, now: () => NOW });
    const worker = createYoyoTools({ repos, search: null });
    addTaskWorkerTools(worker, { repos, now: () => NOW });
    for (const title of ['做封面', '做正文']) createAgentTask(repos, { title, goal: '目标', origin: 'main' }, NOW);
    assert.equal(
      await run(worker, 'task_ask', { id: 1, question: '蓝色还是绿色？' }),
      '子任务 #1 现在是「排队」，不能提问',
    );
    repos.agentTasks.update(1, { state: 'running' }, NOW.getTime());
    repos.agentTasks.update(2, { state: 'running' }, NOW.getTime());
    assert.equal(await run(worker, 'task_ask', { id: 1, question: ' ' }), '问题不能空着');
    assert.match(
      String(await run(worker, 'task_ask', { id: 1, question: '蓝色还是绿色？' })),
      /^问题记下了，子任务 #1 等主人回答。这一轮到此为止/,
    );
    assert.equal(repos.agentTasks.get(1)?.state, 'waiting');
    assert.equal(
      await run(worker, 'task_ask', { id: 1, question: '再问一个' }),
      '子任务 #1 已经有一个问题在等主人回答了，一次只问一个',
    );
    assert.equal(
      await run(worker, 'task_todo', { id: 1, index: 1, state: 'done' }),
      '子任务 #1 现在是「等回答」，不能再改',
    );

    // 主线程：编号对上才交，别的子任务不受影响
    assert.equal(await run(main, 'task_answer', { id: 2, answer: '蓝色' }), '子任务 #2 现在是「在做」，没有在等回答');
    assert.equal(await run(main, 'task_answer', { id: 1, answer: ' ' }), '回答不能空着');
    assert.equal(await run(main, 'task_answer', { id: 9, answer: '蓝色' }), '没有子任务 #9');
    assert.equal(
      await run(main, 'task_answer', { id: 1, answer: '蓝色' }),
      '回答交给子任务 #1「做封面」了，它排队接着做',
    );
    const task = repos.agentTasks.get(1);
    assert.deepEqual([task?.state, task?.answer], ['queued', '蓝色']);
    assert.equal(repos.agentTasks.get(2)?.answer, null);
    assert.match(main.get('task_answer')?.description ?? '', /只对「等回答」的子任务有效/);
    assert.equal(worker.get('task_answer'), undefined, '子 agent 不能替主人回答');
    assert.equal(main.get('task_ask'), undefined, '主线程不提问');
  });

  test('task_deliver 用 path 交工作区里的文件：按读文件的规则查，名字缺省用原来的', async () => {
    const repos = memoryRepos();
    const home = mkdtempSync(join(tmpdir(), 'yoyo-deliver-'));
    const paths = resolvePaths({ YOYO_HOME: join(home, '.yoyo'), YOYO_CONFIG: join(home, '.yoyo', 'config.json') });
    const access = createFileAccess({ config: parseConfig({}).files, paths, home });
    const files = createArtifactFiles(paths.artifactsDir);
    const worker = createYoyoTools({ repos, search: null });
    addTaskWorkerTools(worker, { repos, now: () => NOW, files, access });
    createAgentTask(repos, { title: '画图', goal: '画进度图', origin: 'main' }, NOW);
    repos.agentTasks.update(1, { state: 'running' }, NOW.getTime());
    writeFileSync(join(access.workspace, '进度.png'), Buffer.from([137, 80, 78, 71, 0, 1]));
    assert.equal(
      await run(worker, 'task_deliver', { id: 1, path: '进度.png' }),
      '交好了：进度.png（6 B），子任务 #1 一共交了 1 个文件',
    );
    assert.deepEqual([...files.read(1, '进度.png')!], [137, 80, 78, 71, 0, 1]);
    assert.equal(
      await run(worker, 'task_deliver', { id: 1, path: '进度.png', name: '图.png' }),
      '交好了：图.png（6 B），子任务 #1 一共交了 2 个文件',
    );
    assert.match(String(await run(worker, 'task_deliver', { id: 1, path: '~/.yoyo/config.json' })), /不给读写/);
    assert.equal(await run(worker, 'task_deliver', { id: 1, path: 'nope.md' }), '没有这个文件');
    assert.equal(await run(worker, 'task_deliver', { id: 1, path: 'a', content: 'b' }), 'content 和 path 只给一个');
    assert.equal(await run(worker, 'task_deliver', { id: 1 }), '要给 content，或者用 path 交工作区里的文件');

    const plain = createYoyoTools({ repos, search: null });
    addTaskWorkerTools(plain, { repos, now: () => NOW, files });
    assert.equal(
      await run(plain, 'task_deliver', { id: 1, path: '进度.png' }),
      '这里不能用 path 交，把内容写进 content',
    );
  });

  test('task_deliver：给了放文件的地方才有；交进在做的那个子任务，规则不让的原样交回', async () => {
    const repos = memoryRepos();
    const files = createArtifactFiles(join(mkdtempSync(join(tmpdir(), 'yoyo-deliver-')), 'artifacts'));
    const worker = createYoyoTools({ repos, search: null });
    addTaskWorkerTools(worker, { repos, now: () => NOW, files });
    assert.ok(worker.get('task_deliver'));
    const plain = createYoyoTools({ repos, search: null });
    addTaskWorkerTools(plain, { repos, now: () => NOW });
    assert.equal(plain.get('task_deliver'), undefined);

    createAgentTask(repos, { title: '整理周报', goal: '本周进展', origin: 'main' }, NOW);
    assert.equal(
      await run(worker, 'task_deliver', { id: 1, name: '周报.md', content: '# 周报' }),
      '子任务 #1 现在是「排队」，不能再改',
    );
    repos.agentTasks.update(1, { state: 'running' }, NOW.getTime());
    assert.equal(
      await run(worker, 'task_deliver', { id: 1, name: '../周报.md', content: '# 周报' }),
      '交好了：周报.md（8 B），子任务 #1 一共交了 1 个文件',
    );
    assert.equal(Buffer.from(files.read(1, '周报.md')!).toString('utf8'), '# 周报');
  });

  test('task_create：说明里列出子 agent 类型，能挑一种，挑了没有的回一句话', async () => {
    const repos = memoryRepos();
    const agents = mergeAgents([
      parseAgentFile('---\nname: reviewer\ndescription: 看 PR\n---\n看', 'reviewer', 'r.md'),
    ]);
    const main = createYoyoTools({ repos, search: null, tasks: true, agents, now: () => NOW });
    const definition = main.get('task_create');
    assert.match(definition?.description ?? '', /general：什么都能做.*\nresearch：.*\nreviewer：看 PR\nwriter：/s);
    assert.equal(
      await run(main, 'task_create', { title: '看 PR', goal: '看 #25 的描述', criteria: [], agent: 'reviewer' }),
      '开了子任务 #1「看 PR」，交给 reviewer，排队等着做',
    );
    assert.equal(
      await run(main, 'task_create', { title: '写代码', goal: '写', criteria: [], agent: 'coder' }),
      '没有「coder」这种子 agent，有：general、research、reviewer、writer',
    );
  });

  test('add_alarm 存进日程并记 schedule-add；写错了回校验文案；list_alarms 列出来', async () => {
    const repos = memoryRepos();
    const tools = createYoyoTools({ repos, search: null, now: () => NOW });
    const saved = (await run(tools, 'add_alarm', { title: '喝水', time: '15:30', repeat: 'daily' })) as ScheduleItem;
    assert.equal(saved.title, '喝水');
    assert.equal(saved.kind, 'alarm');
    assert.equal(saved.repeat, 'daily');
    assert.equal(saved.date, null);
    assert.match(saved.id, /^s_/);
    assert.deepEqual(
      repos.events.map((event) => event.type),
      ['schedule-add'],
    );
    assert.equal(await run(tools, 'add_alarm', { title: '开会', time: '25:00' }), '时间要写成 HH:MM');
    assert.equal(
      await run(tools, 'add_alarm', { title: '周会', time: '09:00', repeat: 'weekly' }),
      'weekly 要指定 weekday，0 是周日',
    );
    const weekly = (await run(tools, 'add_alarm', {
      title: '周会',
      time: '09:00',
      repeat: 'weekly',
      weekday: 1,
      kind: 'task',
    })) as ScheduleItem;
    assert.equal(weekly.weekday, 1);
    assert.equal(weekly.kind, 'task');
    assert.deepEqual(
      ((await run(tools, 'list_alarms')) as ScheduleItem[]).map((item) => `${item.time} ${item.title}`),
      ['09:00 周会', '15:30 喝水'],
    );
  });

  test('主线程能加到点让 yoyo 做的日程；子任务不能加，也不能改', async () => {
    const repos = memoryRepos();
    const main = createYoyoTools({ repos, search: null, now: () => NOW, tasks: true });
    const input = { title: '整理邮件', time: '09:00', repeat: 'daily', kind: 'work', goal: '列出要回的' };
    const saved = (await run(main, 'add_alarm', input)) as ScheduleItem;
    assert.deepEqual([saved.kind, saved.goal], ['work', '列出要回的']);
    const edited = (await run(main, 'update_alarm', { id: saved.id, goal: '只看重要的' })) as ScheduleItem;
    assert.equal(edited.goal, '只看重要的');

    const worker = createYoyoTools({ repos, search: null, now: () => NOW });
    assert.match(String(await run(worker, 'update_alarm', { id: saved.id, title: '别的' })), /只有主人和主线程能改/);
    const schema = JSON.stringify(worker.list().find((info) => info.name === 'add_alarm')?.inputSchema);
    assert.doesNotMatch(schema, /"work"/);
  });

  test('update_alarm 改日程、暂停、恢复，记 schedule-edit、schedule-pause、schedule-resume；写错了回说明', async () => {
    const repos = memoryRepos();
    const tools = createYoyoTools({ repos, search: null, now: () => NOW });
    const saved = (await run(tools, 'add_alarm', { title: '喝水', time: '15:30', repeat: 'daily' })) as ScheduleItem;
    const moved = (await run(tools, 'update_alarm', { id: saved.id, time: '16:00', title: '喝温水' })) as ScheduleItem;
    assert.deepEqual([moved.time, moved.title, moved.repeat, moved.enabled], ['16:00', '喝温水', 'daily', true]);
    const paused = (await run(tools, 'update_alarm', { id: saved.id, enabled: false })) as ScheduleItem;
    assert.equal(paused.enabled, false);
    assert.equal(((await run(tools, 'list_alarms')) as ScheduleItem[])[0]?.enabled, false, 'list_alarms 看得出暂停');
    const resumed = (await run(tools, 'update_alarm', { id: saved.id, enabled: true })) as ScheduleItem;
    assert.equal(resumed.enabled, true);
    // 改成一次性，日期认「明天」
    const once = (await run(tools, 'update_alarm', { id: saved.id, repeat: 'none', date: '明天' })) as ScheduleItem;
    assert.deepEqual([once.repeat, once.date], [null, '2026-10-24']);
    assert.deepEqual(
      repos.events.map((event) => event.type),
      ['schedule-add', 'schedule-edit', 'schedule-pause', 'schedule-resume', 'schedule-edit'],
    );
    assert.equal(await run(tools, 'update_alarm', { id: saved.id, time: '25:00' }), '时间要写成 HH:MM');
    assert.equal(
      await run(tools, 'update_alarm', { id: 's_nope', title: '喝水' }),
      '没有这条日程：s_nope，先用 list_alarms 看编号',
    );
  });

  test('一次性提醒不写日期就取最近的那个时间点，也认今天、明天、后天', async () => {
    assert.equal(await dateOf(NOW, { time: '15:00' }), '2026-10-23');
    assert.equal(await dateOf(NOW, { time: '14:10' }), '2026-10-23');
    assert.equal(await dateOf(NOW, { time: '09:00' }), '2026-10-24');
    assert.equal(await dateOf(NOW, { time: '09:00', date: '今天' }), '2026-10-23');
    assert.equal(await dateOf(NOW, { time: '09:00', date: '明天' }), '2026-10-24');
    assert.equal(await dateOf(NOW, { time: '09:00', date: '后天' }), '2026-10-25');
    assert.equal(await dateOf(NOW, { time: '09:00', date: '2026-12-01' }), '2026-12-01');
    assert.equal(await dateOf(new Date(2026, 9, 31, 23, 0), { time: '08:00' }), '2026-11-01');
  });

  test('回复时模型真的能调到 add_alarm，参数按 schema 校验后交给日程', async () => {
    const repos = memoryRepos();
    const model = new MockLanguageModelV4({
      doGenerate: [
        {
          content: [
            {
              type: 'tool-call',
              toolCallId: 'c1',
              toolName: 'add_alarm',
              input: JSON.stringify({ title: '开周会', time: '08:00', date: '明天' }),
            },
          ],
          finishReason: { unified: 'tool-calls', raw: 'tool_calls' },
          usage,
          warnings: [],
        } satisfies DoGenerateResult,
        {
          content: [{ type: 'text', text: '好，明早八点叫你开周会。' }],
          finishReason: { unified: 'stop', raw: 'stop' },
          usage,
          warnings: [],
        } satisfies DoGenerateResult,
      ],
    });
    const context = createContext({
      store: createMemoryStore(),
      session: 'pet:main',
      projection: yoyoProjection,
      tools: createYoyoTools({ repos, search: null, now: () => NOW }),
    });
    await recordUser(context, '明天早上八点提醒我开周会', 1);
    const runs = createOrchestrator({ harness: createYoyoHarness(context) });
    const line = await generateReply(context, runs, { tone: 'warm', model, tools: true });
    assert.equal(line.text, '好，明早八点叫你开周会。');
    assert.deepEqual(
      repos.schedule.list().map((item) => `${item.date} ${item.time} ${item.title}`),
      ['2026-10-24 08:00 开周会'],
    );
    assert.deepEqual(
      model.doGenerateCalls[0]!.tools?.map((item) => item.name),
      ['weather_forecast', 'list_alarms', 'add_alarm', 'update_alarm'],
    );
  });
});
