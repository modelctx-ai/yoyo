import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { DatabaseSync } from 'node:sqlite';
import { describe, onTestFinished, test, vi } from 'vite-plus/test';

import type { LocalToolRegistry } from '@modelctx-ai/ctx';
import { MockLanguageModelV4 } from 'ai/test';

import { startLoginServer } from '../brain/fixtures/login-server.ts';
import { silentSfx, silentSynthesizer } from '../adapters/voice/silent.ts';
import { decideApproval } from '../features/approvals/approvals.ts';
import { localDateKey } from '../kernel/time.ts';
import type { Director } from '../runtime/director.ts';
import { fakeDirector, memoryLogger } from '../runtime/testing.ts';
import { parseConfig } from './config.ts';
import { createApp } from './container.ts';
import { resolvePaths, type Paths } from './paths.ts';

function tempPaths(): Paths {
  const home = mkdtempSync(join(tmpdir(), 'yoyo-'));
  return resolvePaths({ YOYO_HOME: home, YOYO_CONFIG: join(home, 'config.json') });
}

const LLM = { baseUrl: 'http://127.0.0.1:9/v1', apiKey: 'llm-key', model: 'mock-model' };

function withTools(files: object, sandbox: object) {
  return parseConfig({ stage: 'console', llm: { ...LLM, tools: true }, files, sandbox, skills: { dirs: [] } });
}

function memoryTables(app: { readonly db: DatabaseSync }): string[] {
  return (
    app.db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE 'memory_%'").all() as {
      name: string;
    }[]
  )
    .map((row) => row.name)
    .toSorted();
}

function mockText(text: string): MockLanguageModelV4 {
  return new MockLanguageModelV4({
    doGenerate: {
      content: [{ type: 'text', text }],
      finishReason: { unified: 'stop', raw: 'stop' },
      usage: {
        inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
        outputTokens: { total: 1, text: 1, reasoning: 0 },
      },
      warnings: [],
    },
  });
}

/** 第几次模型调用里 `<memory>` 出现了几次（指令和消息都算）。 */
function memoryBlocks(model: MockLanguageModelV4, call: number): number {
  return JSON.stringify(model.doGenerateCalls[call]!.prompt).split('<memory>').length - 1;
}

/** 浏览器从授权服务器跳过来：跨站，没有令牌。 */
const jump = (target: URL) => fetch(target, { headers: { 'sec-fetch-site': 'cross-site' } });

describe('container', () => {
  test('控制台舞台：没配的搜索、模型、工具都留空；close 可以调两次', async () => {
    const app = await createApp(parseConfig({ stage: 'console' }), tempPaths(), { logger: memoryLogger() });
    assert.equal(app.host.name, 'console');
    assert.equal(app.search, null);
    assert.equal(app.model, null);
    assert.equal(app.tools, undefined);
    assert.equal(app.context.session, 'pet:main');
    assert.equal(typeof app.director.speak, 'function');
    assert.equal(typeof app.harness.run, 'function');
    assert.equal(typeof app.orchestrator.whisper, 'function');
    await app.close();
    await app.close();
    await assert.rejects(app.openChannel(), /已经关闭/);
  });

  test('桌宠舞台用 dsh-pet；配了 anysearch 才有搜索，llm.tools 打开才有工具', async () => {
    const config = parseConfig({
      pet: { id: 'desk' },
      llm: { ...LLM, tools: true },
      anysearch: { script: '/opt/anysearch/cli.js' },
    });
    const app = await createApp(config, tempPaths(), { logger: memoryLogger() });
    assert.equal(app.host.name, 'dsh-pet');
    assert.ok(app.search);
    assert.ok(app.model);
    assert.ok(app.tools && app.tools.size > 0);
    assert.equal(app.context.session, 'pet:desk');
    for (const name of ['get_settings', 'change_setting', 'undo_setting']) assert.ok(app.tools.has(name), name);
    await app.close();

    // settings.agent 是 deny：yoyo 不能改自己的配置
    const locked = await createApp(parseConfig({ ...config, settings: { agent: 'deny' } }), tempPaths(), {
      logger: memoryLogger(),
    });
    assert.ok(locked.tools && !locked.tools.has('change_setting') && !locked.tools.has('get_settings'));
    await locked.close();
  });

  test('模型和语音都配了才有语音后处理', async () => {
    vi.stubEnv('FISH_API_KEY', '');
    onTestFinished(() => void vi.unstubAllEnvs());
    const speech = { apiKey: 'fish-key' };
    for (const [raw, expected] of [
      [{ llm: LLM, speech }, true],
      [{ speech }, false],
      [{ llm: LLM }, false],
    ] as const) {
      const app = await createApp(parseConfig({ stage: 'console', ...raw }), tempPaths(), { logger: memoryLogger() });
      assert.equal(app.enhancer !== null, expected);
      await app.close();
    }
  });

  test('overrides 换掉任意一项，null 也算', async () => {
    const director = { choose: async () => null } as unknown as Director;
    const app = await createApp(parseConfig({ stage: 'console', llm: LLM }), tempPaths(), {
      logger: memoryLogger(),
      model: null,
      director,
    });
    assert.equal(app.model, null);
    assert.equal(app.director, director);
    await app.close();
  });

  test('memory 缺省关着：没有记忆、记忆表和记忆来源', async () => {
    const app = await createApp(parseConfig({ stage: 'console', llm: LLM }), tempPaths(), { logger: memoryLogger() });
    assert.equal(app.memory, null);
    assert.deepEqual(memoryTables(app), []);
    assert.deepEqual(await app.context.builder.facts(app.context.session), []);
    await app.close();
  });

  test('memory.enabled：记忆表建在 yoyo.db 里，两个记忆来源注册进上下文，两个 agent 各收一份', async () => {
    const model = mockText('在呢，周三下午开会');
    const app = await createApp(
      parseConfig({ stage: 'console', llm: LLM, listen: { enabled: true }, memory: { enabled: true } }),
      tempPaths(),
      {
        logger: memoryLogger(),
        model,
        director: fakeDirector([], { choose: async () => null, hear: async () => '周三下午开周会' }),
      },
    );
    assert.ok(app.memory);
    assert.deepEqual(memoryTables(app), [
      'memory_core',
      'memory_fact_docs',
      'memory_fact_terms',
      'memory_facts',
      'memory_meta',
      'memory_notes',
      'memory_procedures',
    ]);
    await app.memory.store.core.set('主人叫小王', 1);
    assert.deepEqual(
      (await app.context.builder.facts(app.context.session)).map((fact) => fact.source),
      ['memory', 'memory-whisper'],
    );
    // 碎碎念说完听一句、回复：两轮各只带一份记忆
    await app.orchestrator.whisper();
    assert.equal(model.doGenerateCalls.length, 2);
    assert.equal(memoryBlocks(model, 0), 1);
    assert.equal(memoryBlocks(model, 1), 1);
    assert.match(JSON.stringify(model.doGenerateCalls[1]!.prompt[0]), /主人叫小王/, '回复接在指令后面');
    await app.close();
  });

  test('读写文件：llm.tools 打开才有，按 files 的开关挑；工作区建在数据目录下', async () => {
    const paths = tempPaths();
    const app = await createApp(
      parseConfig({ stage: 'console', llm: { ...LLM, tools: true }, files: { edit: 'deny' } }),
      paths,
      { logger: memoryLogger() },
    );
    assert.deepEqual(
      ['read', 'write', 'edit'].map((name) => app.tools?.has(name)),
      [true, true, false],
    );
    assert.ok(existsSync(paths.workspaceDir));
    await app.close();
  });

  test('先问：ask 的工具照样有；主线程调了只记请求，批准后常驻进程照做、结果写回主会话、叫醒主线程转告', async () => {
    const usage = {
      inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
      outputTokens: { total: 1, text: 1, reasoning: 0 },
    };
    const toolCall = {
      content: [
        {
          type: 'tool-call' as const,
          toolCallId: 'w1',
          toolName: 'write',
          input: JSON.stringify({ path: 'notes/周报.md', content: '# 周报\n' }),
        },
      ],
      finishReason: { unified: 'tool-calls' as const, raw: 'tool_calls' },
      usage,
      warnings: [],
    };
    const say = (text: string) => ({
      content: [{ type: 'text' as const, text }],
      finishReason: { unified: 'stop' as const, raw: 'stop' },
      usage,
      warnings: [],
    });
    const model = new MockLanguageModelV4({
      doGenerate: [toolCall, say('周报要你在工作台里批准才写'), say('周报写好了，在 notes 里')],
    });
    const calls: string[] = [];
    const paths = tempPaths();
    const app = await createApp(
      parseConfig({ stage: 'console', llm: { ...LLM, tools: true }, files: { write: 'ask' } }),
      paths,
      { logger: memoryLogger(), model, director: fakeDirector(calls, { choose: async () => null }) },
    );
    assert.equal(app.tools?.has('write'), true, 'ask 的工具照样有');
    assert.match(app.tools?.get('write')?.description ?? '', /要主人在工作台里批准才会真的做/);
    assert.equal(await app.orchestrator.chat('把周报写进 notes'), '周报要你在工作台里批准才写');
    assert.match(
      JSON.stringify(model.doGenerateCalls[1]?.prompt),
      /要主人在工作台里批准才会做：「写 notes\/周报.md（新建，1 行，9 B）」（批准请求 #1）/,
    );
    const [request] = app.repos.approvals.list();
    assert.deepEqual([request?.state, request?.task, request?.tool], ['pending', null, 'write']);
    assert.equal(existsSync(join(paths.workspaceDir, 'notes', '周报.md')), false, '没批准不写');

    // 主人在工作台里批准；常驻进程看一遍：照做、写回主会话
    decideApproval(app.repos, request!.id, 'approved', new Date(), 'web');
    await app.approvals!.step();
    assert.equal(readFileSync(join(paths.workspaceDir, 'notes', '周报.md'), 'utf8'), '# 周报\n');
    const events = (await app.context.entries()).filter((entry) => entry.type === 'event' && entry.kind === 'approval');
    assert.match(
      events[0]?.type === 'event' ? (events[0].text ?? '') : '',
      /批准请求 #1「写 notes\/周报.md（新建，1 行，9 B）」：主人在工作台里批准了，已经照做/,
    );
    // 下一拍：叫醒主线程转告，桌宠说出来
    await app.orchestrator.tick();
    assert.ok(calls.includes('speak:周报写好了，在 notes 里'), calls.join('\n'));
    assert.match(
      JSON.stringify(model.doGenerateCalls[2]?.prompt),
      /<approval-notification>[^]*<status>approved<\/status>/,
    );
    const offered = model.doGenerateCalls[2]?.tools?.map((item) => item.name) ?? [];
    assert.equal(offered.includes('write'), false, '转告那一轮不给读写文件的工具，ask 也一样');
    await app.close();
  });

  test('没有读写文件的工具（llm.tools 关着）：没有批准的常驻进程', async () => {
    const app = await createApp(parseConfig({ stage: 'console', llm: LLM }), tempPaths(), { logger: memoryLogger() });
    assert.equal(app.approvals, null);
    await app.close();
  });

  test('bash：沙箱程序找得到才有，找不到记一行；llm.tools 没开或者 files.bash 是 deny 就没有', async () => {
    const missing = memoryLogger();
    const without = await createApp(withTools({}, { command: '/nowhere/srt' }), tempPaths(), { logger: missing });
    assert.equal(without.tools?.has('bash'), false);
    assert.equal(without.tools?.has('read'), true, '别的工具照常');
    assert.deepEqual(
      missing.lines.filter((line) => line.startsWith('没有 bash 工具')),
      ['没有 bash 工具：沙箱程序 /nowhere/srt 找不到（命令一律经沙箱跑，不退回不加沙箱的跑法）'],
    );
    await without.close();

    const fake = fileURLToPath(new URL('../brain/fixtures/fake-srt.mjs', import.meta.url));
    const logger = memoryLogger();
    const paths = tempPaths();
    const withSandbox = await createApp(withTools({}, { command: fake }), paths, { logger });
    assert.equal(withSandbox.tools?.has('bash'), true);
    assert.deepEqual(
      logger.lines.filter((line) => line.startsWith('没有 bash 工具')),
      [],
    );
    assert.ok(readdirSync(join(paths.dataDir, 'sandbox')).length > 0, '设置文件写在数据目录里');
    await withSandbox.close();

    const denied = memoryLogger();
    const off = await createApp(withTools({ bash: 'deny' }, { command: fake }), tempPaths(), { logger: denied });
    assert.equal(off.tools?.has('bash'), false);
    assert.equal(
      denied.lines.some((line) => line.includes('bash')),
      false,
      '不给就不找也不记',
    );
    await off.close();
  });

  test('skill 工具：放进来的下一轮就有，目录读得到写不了，单独关掉就没有；skills.enabled 关着整个没有', async () => {
    const paths = tempPaths();
    const raw = { stage: 'console', llm: { ...LLM, tools: true }, files: { bash: 'deny' }, skills: { dirs: [] } };
    const logger = memoryLogger();
    const model = mockText('好');
    const app = await createApp(parseConfig(raw), paths, { logger, model });
    assert.equal(existsSync(paths.skillsDir), true, '目录建好了');
    assert.equal(app.tools?.has('skill'), false, '一个都没有就没有这个工具');

    const add = (name: string, text: string): void => {
      mkdirSync(join(paths.skillsDir, name));
      writeFileSync(join(paths.skillsDir, name, 'SKILL.md'), text);
    };
    add('weekly', '---\nname: weekly\ndescription: 写周报时用\n---\n\n先列项目。\n');
    add('broken', '没有 frontmatter');
    writeFileSync(join(paths.skillsDir, 'weekly', 'template.md'), '模板');
    await app.orchestrator.chat('帮我写周报');
    const offered = model.doGenerateCalls.at(-1)!.tools ?? [];
    const skill = offered.find((item) => item.name === 'skill');
    assert.match(skill?.type === 'function' ? (skill.description ?? '') : '', /- weekly：写周报时用/);
    assert.match(JSON.stringify(offered.find((item) => item.name === 'task_create')), /照某个 skill 做/);
    assert.deepEqual(
      logger.lines.filter((line) => line.startsWith('Skill ')),
      [`Skill ${join(paths.skillsDir, 'broken', 'SKILL.md')}：用不了，跳过：开头要有 --- 包着的 frontmatter`],
    );

    const call = async (name: string, input: unknown): Promise<string> => {
      const picked = (app.tools as LocalToolRegistry).toolSet([name])[name]!;
      return JSON.stringify(await picked.execute!(input, { toolCallId: 'c', messages: [], context: {} }));
    };
    const template = join(realpathSync(paths.skillsDir), 'weekly', 'template.md');
    assert.match(await call('read', { path: template }), /模板/);
    assert.match(await call('write', { path: template, content: '改' }), /不给读写|只能写在工作区里/);
    assert.match(await call('read', { path: join(paths.skillsDir, 'broken', 'SKILL.md') }), /不给读写/);

    app.reconfigure(parseConfig({ ...raw, skills: { dirs: [], disabled: ['weekly'] } }));
    await app.orchestrator.chat('再来');
    assert.equal(app.tools?.has('skill'), false, '就地关掉');
    assert.match(await call('read', { path: template }), /不给读写/);
    await app.close();

    const off = await createApp(parseConfig({ ...raw, skills: { enabled: false } }), tempPaths(), { logger });
    assert.equal(existsSync(off.paths.skillsDir), false);
    await off.close();
  });

  test('recall 工具：只在记忆打开、llm.tools 打开时注册，只交给回复，调用走记忆这个执行环境', async () => {
    const off = await createApp(parseConfig({ stage: 'console', llm: { ...LLM, tools: true } }), tempPaths(), {
      logger: memoryLogger(),
    });
    assert.equal(off.tools?.has('recall'), false, '记忆没开');
    await off.close();
    const plain = await createApp(parseConfig({ stage: 'console', llm: LLM, memory: { enabled: true } }), tempPaths(), {
      logger: memoryLogger(),
    });
    assert.equal(plain.tools, undefined, 'llm.tools 没开就没有注册表');
    await plain.close();

    const usage = {
      inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
      outputTokens: { total: 1, text: 1, reasoning: 0 },
    };
    const model = new MockLanguageModelV4({
      doGenerate: [
        {
          content: [{ type: 'text', text: '主人还在忙项目吗' }],
          finishReason: { unified: 'stop', raw: 'stop' },
          usage,
          warnings: [],
        },
        {
          content: [
            { type: 'tool-call', toolCallId: 'c1', toolName: 'recall', input: JSON.stringify({ query: '项目' }) },
          ],
          finishReason: { unified: 'tool-calls', raw: 'tool_calls' },
          usage,
          warnings: [],
        },
        {
          content: [{ type: 'text', text: '你在做项目 Y 呀' }],
          finishReason: { unified: 'stop', raw: 'stop' },
          usage,
          warnings: [],
        },
      ],
    });
    const app = await createApp(
      parseConfig({
        stage: 'console',
        llm: { ...LLM, tools: true },
        listen: { enabled: true },
        memory: { enabled: true },
      }),
      tempPaths(),
      {
        logger: memoryLogger(),
        model,
        director: fakeDirector([], { choose: async () => null, hear: async () => '我在做什么项目来着' }),
      },
    );
    assert.equal(app.tools?.has('recall'), true);
    await app.memory!.store.facts.add({
      subject: 'user',
      text: '主人在做项目 Y',
      topic: 'work',
      validFrom: 1,
      confidence: 0.9,
      salience: 0.8,
      sources: [{ session: 'pet:main', from: 1, upTo: 1 }],
    });
    await app.orchestrator.whisper();
    assert.equal(model.doGenerateCalls.length, 3);
    assert.equal(model.doGenerateCalls[0]!.tools, undefined, '碎碎念不给工具');
    assert.ok(
      model.doGenerateCalls[1]!.tools?.some((item) => item.name === 'recall'),
      '回复给 recall',
    );
    const result = JSON.stringify(model.doGenerateCalls[2]!.prompt.filter((message) => message.role === 'tool'));
    assert.match(result, /主人在做项目 Y/, '工具结果是记忆里的事实');
    await app.close();
  });

  test('对话渠道只开一次，记下地址和令牌，关闭应用时一起关', async () => {
    const app = await createApp(parseConfig({ stage: 'console', llm: LLM }), tempPaths(), { logger: memoryLogger() });
    const channel = await app.openChannel();
    assert.equal(await app.openChannel(), channel);
    assert.match(channel.baseUrl, /^http:\/\/127\.0\.0\.1:\d+/);
    assert.equal(app.repos.kv.get('channel-base'), channel.baseUrl);
    assert.equal(app.repos.kv.get('channel-token'), channel.token);
    await app.close();
    await assert.rejects(fetch(`${channel.baseUrl}/chat/completions`, { method: 'POST', body: '{}' }));
  });

  test('管理页只开一次，地址带令牌记进 kv，关闭应用时一起关；关掉 web 就不开', async () => {
    const app = await createApp(parseConfig({ stage: 'console' }), tempPaths(), { logger: memoryLogger() });
    const web = await app.openWeb();
    assert.ok(web);
    assert.equal(await app.openWeb(), web);
    assert.equal(app.repos.kv.get('web-url'), web.url);
    const status = await fetch(`${web.origin}/api/status`, { headers: { authorization: `Bearer ${web.token}` } });
    assert.equal(((await status.json()) as { stage: string }).stage, 'console');
    await app.close();
    await assert.rejects(fetch(`${web.origin}/`));
    await assert.rejects(app.openWeb(), /已经关闭/);

    const off = await createApp(parseConfig({ stage: 'console', web: { enabled: false } }), tempPaths(), {
      logger: memoryLogger(),
    });
    assert.equal(await off.openWeb(), null);
    await off.close();
  });

  test('碎碎念间隔：没配 pace.decision 是固定间隔，借不到 memory.decision；配了是决策的；配得不对记一行、按固定间隔', async () => {
    const decision = { provider: 'typesafe', model: 'jev-latest', apiKey: 'jev-key' };
    const plain = await createApp(
      parseConfig({ stage: 'console', intervalSec: 600, memory: { enabled: true, decision } }),
      tempPaths(),
      { logger: memoryLogger() },
    );
    assert.equal(plain.pacer.name, 'fixed');
    assert.deepEqual(
      await plain.pacer.next({
        now: 0,
        tone: 'warm',
        line: { text: '嗨', kind: 'whisper' },
        talked: false,
        unanswered: 1,
        sinceTalkMs: null,
      }),
      {
        source: 'fixed',
        ms: 600_000,
      },
    );
    // 就地换上：读到的是新的配置，间隔跟着变
    plain.reconfigure(parseConfig({ stage: 'console', intervalSec: 900, memory: { enabled: true, decision } }));
    assert.equal(plain.config.intervalSec, 900);
    const after = await plain.pacer.next({
      now: 0,
      tone: 'warm',
      line: { text: '嗨', kind: 'whisper' },
      talked: false,
      unanswered: 1,
      sinceTalkMs: null,
    });
    assert.equal(after.ms, 900_000);
    await plain.close();

    const decided = await createApp(parseConfig({ stage: 'console', pace: { decision } }), tempPaths(), {
      logger: memoryLogger(),
    });
    assert.notEqual(decided.pacer.name, 'fixed');
    await decided.close();

    const logger = memoryLogger();
    const wrong = await createApp(
      parseConfig({ stage: 'console', pace: { decision: { provider: 'typesafe', apiKey: 'jev-key' } } }),
      tempPaths(),
      { logger },
    );
    assert.equal(wrong.pacer.name, 'fixed');
    assert.ok(logger.lines.some((line) => line.includes('pace.decision 不对')));
    assert.ok(!logger.lines.join('\n').includes('jev-key'));
    await wrong.close();
  });

  test('要登录的 MCP：工作台里登录、浏览器跳回来就连上；退出就断开，令牌不留也不进日志', async () => {
    const server = await startLoginServer();
    onTestFinished(() => server.close());
    const paths = tempPaths();
    const raw = { stage: 'console', llm: { ...LLM, tools: true }, mcpServers: { docs: { url: server.url } } };
    writeFileSync(paths.configFile, JSON.stringify(raw));
    const logger = memoryLogger();
    const overrides = { logger, platform: 'linux' as const, model: mockText('嗯') };
    const app = await createApp(parseConfig(raw), paths, overrides);
    onTestFinished(() => app.close());
    const web = (await app.openWeb())!;
    const call = async (method: string, path: string, body?: unknown): Promise<any> => {
      const response = await fetch(`${web.origin}${path}`, {
        method,
        headers: { authorization: `Bearer ${web.token}`, 'content-type': 'application/json' },
        ...(body ? { body: JSON.stringify(body) } : {}),
      });
      return { status: response.status, ...((await response.json()) as object) };
    };
    const docs = async () => (await call('GET', '/api/abilities')).servers[0];
    assert.equal((await docs()).loginRequired, true);
    assert.ok(logger.lines.some((line) => line.includes('MCP docs 要登录')));

    const { url } = await call('POST', '/api/mcp/docs/login', {});
    const back = server.approve(new URL(url));
    assert.equal(back.origin + back.pathname, `${web.origin}/oauth/callback`);
    const forged = new URL(back);
    forged.searchParams.set('state', 'guess');
    assert.equal((await jump(forged)).status, 400);
    const landed = await jump(back);
    assert.equal(landed.status, 200);
    assert.match(await landed.text(), /docs 登录好了/);
    assert.match(await (await jump(back)).text(), /登录过期了/, '一次登录只认一次');
    await vi.waitFor(async () => assert.equal((await docs()).loggedIn, true));
    assert.ok(app.tools?.has('docs__search'));

    // 重启以后不用再登录
    const again = await createApp(parseConfig(raw), paths, overrides);
    assert.ok(again.tools?.has('docs__search'));
    await again.close();

    assert.equal((await call('DELETE', '/api/mcp/docs/login')).status, 200);
    assert.equal((await docs()).loginRequired, true);
    assert.equal(app.tools?.has('docs__search'), false);
    assert.equal(readFileSync(paths.mcpLoginsFile, 'utf8').trim(), '{}');
    assert.doesNotMatch(logger.lines.join('\n'), /access-|refresh-|code=/);

    // 删掉这一台，登录一起删
    await call('GET', '/api/abilities');
    writeFileSync(paths.mcpLoginsFile, '{"docs":"AA=="}');
    assert.equal((await call('DELETE', '/api/mcp/docs')).status, 200);
    assert.equal(readFileSync(paths.mcpLoginsFile, 'utf8').trim(), '{}');
  });

  test('换配置重建时接着用上一个的排期、管理页端口和令牌；端口被占了就随机挑', async () => {
    const first = await createApp(parseConfig({ stage: 'console' }), tempPaths(), { logger: memoryLogger() });
    const web = await first.openWeb();
    assert.ok(web);
    const port = Number(new URL(web.origin).port);
    await first.close();

    const resume = { schedule: { nextWhisper: 42, lastTalk: 7 }, webPort: port, webToken: web.token };
    const second = await createApp(parseConfig({ stage: 'console' }), tempPaths(), { logger: memoryLogger(), resume });
    assert.equal(second.orchestrator.state.nextWhisper, 42);
    assert.equal(second.orchestrator.state.lastTalk, 7);
    const again = await second.openWeb();
    assert.equal(again?.origin, web.origin);
    assert.equal(again?.url, web.url, '开着的页面接着能用');

    // 端口还被上一个占着：随机挑一个，令牌照旧
    const third = await createApp(parseConfig({ stage: 'console' }), tempPaths(), { logger: memoryLogger(), resume });
    const moved = await third.openWeb();
    assert.notEqual(moved?.origin, web.origin);
    assert.equal(moved?.token, web.token);
    await second.close();
    await third.close();
  });

  test('控制台舞台、没配语音、不是 macOS：只出字，不合成也不播放，按键助手不起', async () => {
    const logger = memoryLogger();
    const paths = tempPaths();
    const app = await createApp(parseConfig({ stage: 'console' }), paths, { logger, platform: 'linux' });
    assert.equal(app.synthesizer, silentSynthesizer);
    assert.equal(app.sfx, silentSfx);
    assert.equal(await app.synthesizer.synthesize('你好', '[happy]'), '');
    await app.player.play('/x.mp3');
    app.player.fire('/x.mp3');
    assert.deepEqual(logger.lines, ['这台机器不是 macOS，没有 afplay，语音和配音都不播放'], '只说一次');
    app.startHotkey();
    assert.equal(existsSync(paths.binDir), false);

    // 导演用真时钟：先记下今天报过天气，免得赶上下班时间去联网查
    app.repos.kv.set('weather-date', localDateKey(new Date()));
    logger.lines.length = 0;
    const result = await app.orchestrator.whisper();
    assert.ok(result);
    assert.equal(logger.lines[0], `[${result.line.action}] ${result.line.text}`);
    assert.equal(existsSync(paths.speechCacheDir), false, '没有合成');
    assert.equal(existsSync(paths.sfxDir), false, '也没有生成配音');
    await app.close();
  });

  test('语音配齐用 Fish；macOS 上用 afplay 和配音', async () => {
    const config = parseConfig({ stage: 'console', speech: { apiKey: 'fish-key' } });
    const app = await createApp(config, tempPaths(), { logger: memoryLogger(), platform: 'darwin' });
    assert.notEqual(app.synthesizer, silentSynthesizer);
    assert.notEqual(app.sfx, silentSfx);
    await assert.rejects(app.player.play('/不存在/x.mp3'), '真的去调 afplay');
    await app.close();
  });
});
