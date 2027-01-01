import assert from 'node:assert/strict';
import { describe, test } from 'vite-plus/test';

import {
  createContext,
  createMemoryStore,
  createOrchestrator,
  createToolRegistry,
  defineSource,
  tool,
  type Context,
  type ContextSource,
  type LanguageModel,
  type ToolRegistry,
} from '@modelctx-ai/ctx';
import { APICallError } from 'ai';
import { MockLanguageModelV4 } from 'ai/test';
import { z } from 'zod';

import type { Line, Tone } from '../kernel/types.ts';
import { REPLY_AGENT, WHISPER_AGENT } from './agents.ts';
import {
  generateChat,
  generateReply,
  generateWhisper,
  parseWhisper,
  replyRequest,
  whisperRequest,
  type ComposeOptions,
  type ReplyOptions,
  type Runs,
} from './compose.ts';
import { recordLine, recordUser, yoyoProjection } from './context.ts';
import { createYoyoHarness } from './harness.ts';
import {
  COMPACT_INSTRUCTIONS,
  TONE_HINT,
  replyInstructions,
  searchPrompt,
  whisperInstructions,
  whisperPrompt,
} from './prompts.ts';

type DoGenerateResult = Awaited<ReturnType<MockLanguageModelV4['doGenerate']>>;

const usage = {
  inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 1, text: 1, reasoning: 0 },
};

function textResult(text: string): DoGenerateResult {
  return { content: [{ type: 'text', text }], finishReason: { unified: 'stop', raw: 'stop' }, usage, warnings: [] };
}

function toolCallResult(id: string, toolName: string, input: unknown): DoGenerateResult {
  return {
    content: [{ type: 'tool-call', toolCallId: id, toolName, input: JSON.stringify(input) }],
    finishReason: { unified: 'tool-calls', raw: 'tool_calls' },
    usage,
    warnings: [],
  };
}

function spoken(kind: Line['kind'], text: string): Line {
  return { text, kind, tone: 'brisk', cue: '[confident]', action: '写代码' };
}

const FACTS: readonly ContextSource[] = [
  defineSource('task', () => '当前任务：修天气地点'),
  defineSource('clipboard', () => '粘贴板：npm test'),
];

/** 每个上下文配一个编排器（ctx 的进程内队列 + yoyo 的 harness）和一个缺省模型。 */
const rigs = new WeakMap<Context, { readonly runs: Runs; readonly model: LanguageModel }>();

/** 碎碎念、用户这句、回复各一条，事实是当前任务和粘贴板。 */
async function seeded(options: { model: LanguageModel; tools?: ToolRegistry; sources?: readonly ContextSource[] }) {
  const context = createContext({
    store: createMemoryStore(),
    session: 'pet:main',
    projection: yoyoProjection,
    sources: options.sources ?? FACTS,
    ...(options.tools ? { tools: options.tools } : {}),
  });
  rigs.set(context, { runs: createOrchestrator({ harness: createYoyoHarness(context) }), model: options.model });
  await recordLine(context, spoken('whisper', '先把这一小步做完'), 1);
  await recordUser(context, '看一下测试', 2);
  await recordLine(context, spoken('reply', '好，我盯着'), 3);
  return context;
}

type Call<T> = Partial<T> & { readonly tone: Tone };

/** 经编排器跑碎碎念这一轮；模型缺省用 seeded 时给的那个。 */
function whisper(context: Context, options: Call<ComposeOptions>): Promise<Line> {
  const rig = rigs.get(context)!;
  return generateWhisper(context, rig.runs, { model: rig.model, ...options });
}

function reply(context: Context, options: Call<ReplyOptions>): Promise<Line> {
  const rig = rigs.get(context)!;
  return generateReply(context, rig.runs, { model: rig.model, ...options });
}

function alarmTools(calls: string[]): ToolRegistry {
  return createToolRegistry().addTool(
    'list_alarms',
    tool({
      description: '列出闹钟',
      inputSchema: z.object({}),
      execute: async () => {
        calls.push('list_alarms');
        return [{ title: '开周会', time: '08:00' }];
      },
    }),
  );
}

describe('brain/compose parseWhisper', () => {
  test('去掉引号和句首标签，并配上当前语气的动作', () => {
    const line = parseWhisper('「[happy] 今天的编译过了，可以歇一下。」', 'warm');
    assert.equal(line?.text, '今天的编译过了，可以歇一下。');
    assert.equal(line?.cue, '[relaxed]');
    assert.equal(line?.action, '碎碎念-对屏碎碎念');
    assert.equal(line?.kind, 'generated');
    assert.equal(line?.tone, 'warm');
  });

  test('太短或太长的结果丢掉', () => {
    assert.equal(parseWhisper('嗯', 'calm'), null);
    assert.equal(parseWhisper('啊'.repeat(81), 'calm'), null);
    assert.equal(parseWhisper(null, 'calm'), null);
    assert.equal(parseWhisper(undefined, 'calm'), null);
    assert.ok(parseWhisper('啊'.repeat(80), 'calm'));
  });

  test('代码块去掉，只取第一句非空行；回复的 kind 是 reply', () => {
    const line = parseWhisper('```\n不要这段\n```\n\n  "先喝口水再继续"\n第二行', 'brisk', 'reply');
    assert.deepEqual(line, {
      text: '先喝口水再继续',
      tone: 'brisk',
      cue: '[confident]',
      action: '写代码',
      kind: 'reply',
    });
  });
});

describe('情绪标记', () => {
  test('模型写的标记只进 spoken，给人看的字里没有', () => {
    const line = parseWhisper('「[empathetic] 今天辛苦啦。[break] [soft and caring] 先歇一会儿。」', 'warm', 'reply');
    assert.equal(line?.text, '今天辛苦啦。先歇一会儿。');
    assert.equal(line?.spoken, '[empathetic] 今天辛苦啦。[break] [soft and caring] 先歇一会儿。');
    assert.equal(line?.cue, '[relaxed]');
  });

  test('标记单独占一行也算这一句的；字数只数给人看的', () => {
    assert.equal(parseWhisper('[delighted]\n编译过啦，真棒', 'warm', 'reply')?.spoken, '[delighted] 编译过啦，真棒');
    assert.ok(parseWhisper(`[happy] ${'啊'.repeat(80)}`, 'calm'));
    assert.equal(parseWhisper('[happy] 嗯', 'calm'), null);
  });

  test('右键对话：要了标记才拆，不要就原样', async () => {
    const raw = '[curious] 你试过 `a[index]` 吗？\n[chuckling] 哈哈';
    const ask = async (cues: boolean) => {
      const model = new MockLanguageModelV4({ doGenerate: async () => textResult(raw) });
      const context = await seeded({ model });
      return generateChat(context, rigs.get(context)!.runs, { model, tone: 'warm', text: '在吗', cues });
    };
    assert.deepEqual(await ask(true), { text: '你试过 `a[index]` 吗？\n哈哈', spoken: raw });
    assert.deepEqual(await ask(false), { text: raw });
  });

  test('会念出来的回复，指令里教模型写标记；不念的照旧不许写', () => {
    assert.match(replyInstructions('calm', true), /平静、轻声。[\s\S]*\[empathetic\]/);
    assert.doesNotMatch(replyInstructions('calm', true), /不要自己写方括号/);
    assert.doesNotMatch(replyInstructions('calm'), /\[empathetic\]/);
  });
});

describe('brain/prompts', () => {
  test('语气说明仍在系统提示里', () => {
    assert.match(whisperInstructions('brisk'), /confident/);
    for (const tone of ['lively', 'warm', 'calm', 'brisk'] as const) {
      assert.ok(whisperInstructions(tone).endsWith(TONE_HINT[tone]));
      assert.ok(replyInstructions(tone).endsWith(TONE_HINT[tone]));
    }
    assert.match(whisperInstructions('calm'), /^你是主人桌面上的 Q 版蓝发小女仆，在说一句碎碎念。/);
    assert.match(replyInstructions('calm'), /有搜索结果时只用里面的事实，没有就不要编新闻或数字。/);
  });

  test('碎碎念的请求只有一句，事实由 agent 的 context 接在前面', () => {
    assert.equal(whisperPrompt(), '请再说一句碎碎念。');
  });

  test('搜索结果为空就不带', () => {
    assert.equal(searchPrompt(undefined), undefined);
    assert.equal(searchPrompt('  \n '), undefined);
    assert.equal(searchPrompt(' 台北晴，28 度 '), '搜索结果：\n台北晴，28 度');
  });

  test('压缩说明是中文，要求不编、只出摘要', () => {
    assert.match(COMPACT_INSTRUCTIONS, /摘要/);
    assert.match(COMPACT_INSTRUCTIONS, /不要编/);
    assert.match(COMPACT_INSTRUCTIONS, /名字和数字/);
  });
});

describe('brain/compose generateWhisper', () => {
  test('指令是人设加语气，历史是上下文视图，最后一条是事实加请求；不给工具，不写日志', async () => {
    const model = new MockLanguageModelV4({ doGenerate: textResult('「[happy] 先把测试跑一遍再说」') });
    const context = await seeded({ model, tools: alarmTools([]) });
    const line = await whisper(context, { tone: 'brisk' });
    assert.deepEqual(line, {
      text: '先把测试跑一遍再说',
      tone: 'brisk',
      cue: '[confident]',
      action: '写代码',
      kind: 'generated',
    });
    const call = model.doGenerateCalls[0]!;
    assert.deepEqual(call.prompt[0], { role: 'system', content: whisperInstructions('brisk') });
    assert.deepEqual(
      call.prompt.map((message) => message.role),
      ['system', 'assistant', 'user', 'assistant', 'user'],
    );
    assert.deepEqual(call.prompt[1]?.content, [{ type: 'text', text: '碎碎念：\n先把这一小步做完' }]);
    assert.deepEqual(call.prompt.at(-1)?.content, [
      { type: 'text', text: '当前任务：修天气地点\n粘贴板：npm test\n\n请再说一句碎碎念。' },
    ]);
    assert.equal(call.temperature, 0.8);
    assert.equal(call.tools, undefined);
    assert.equal((await context.entries()).length, 3, 'record:false，说出口以后才由导演记');
  });

  test('没有事实时最后一条只有请求', async () => {
    const model = new MockLanguageModelV4({ doGenerate: textResult('这会儿好安静呀，我陪着你') });
    const context = await seeded({ model, sources: [] });
    await whisper(context, { tone: 'calm' });
    assert.deepEqual(model.doGenerateCalls[0]!.prompt.at(-1)?.content, [{ type: 'text', text: '请再说一句碎碎念。' }]);
  });

  test('没有可用的句子、或者和历史里的句子重复，就报错', async () => {
    const empty = await seeded({ model: new MockLanguageModelV4({ doGenerate: textResult('嗯') }) });
    await assert.rejects(whisper(empty, { tone: 'brisk' }), { message: '模型没有返回可用的碎碎念' });
    const repeated = await seeded({
      model: new MockLanguageModelV4({ doGenerate: textResult('[happy] 先把这一小步做完') }),
    });
    await assert.rejects(whisper(repeated, { tone: 'brisk' }), { message: '模型重复了最近说过的句子' });
    const echoed = await seeded({ model: new MockLanguageModelV4({ doGenerate: textResult('好，我盯着') }) });
    await assert.rejects(whisper(echoed, { tone: 'brisk' }), { message: '模型重复了最近说过的句子' });
  });

  test('这一轮用 agent 里给的模型', async () => {
    const fallback = new MockLanguageModelV4({ doGenerate: textResult('不该用到我这个模型') });
    const chosen = new MockLanguageModelV4({ doGenerate: textResult('我偷偷伸了个懒腰') });
    const context = await seeded({ model: fallback });
    assert.equal((await whisper(context, { tone: 'lively', model: chosen })).text, '我偷偷伸了个懒腰');
    assert.equal(fallback.doGenerateCalls.length, 0);
    assert.equal(chosen.doGenerateCalls.length, 1);
  });
});

describe('brain/compose generateReply', () => {
  test('回复：事实接在指令后面，历史里有刚说的话，搜索结果放最后；不写日志', async () => {
    const model = new MockLanguageModelV4({ doGenerate: textResult('台北今天晴，28 度，出门记得防晒。') });
    const context = await seeded({ model });
    await recordUser(context, '台北今天天气怎么样', 4);
    const line = await reply(context, { tone: 'warm', searchText: ' 台北晴，28 度 ' });
    assert.deepEqual(line, {
      text: '台北今天晴，28 度，出门记得防晒。',
      tone: 'warm',
      cue: '[relaxed]',
      action: '碎碎念-对屏碎碎念',
      kind: 'reply',
    });
    const call = model.doGenerateCalls[0]!;
    assert.deepEqual(call.prompt[0], {
      role: 'system',
      content: `${replyInstructions('warm')}\n\n当前任务：修天气地点\n粘贴板：npm test`,
    });
    assert.deepEqual(call.prompt.at(-2)?.content, [{ type: 'text', text: '台北今天天气怎么样' }]);
    assert.deepEqual(call.prompt.at(-1)?.content, [{ type: 'text', text: '搜索结果：\n台北晴，28 度' }]);
    assert.equal(call.temperature, 0.7);
    assert.equal(call.tools, undefined);
    assert.equal((await context.entries()).length, 4);
  });

  test('没有搜索结果时最后一条就是用户刚说的话', async () => {
    const model = new MockLanguageModelV4({ doGenerate: textResult('在呢，你说。') });
    const context = await seeded({ model });
    await recordUser(context, '在吗', 4);
    await reply(context, { tone: 'warm', searchText: '' });
    assert.deepEqual(model.doGenerateCalls[0]!.prompt.at(-1)?.content, [{ type: 'text', text: '在吗' }]);
  });

  test('打开工具时交给模型，调完工具再回答；不打开就不给', async () => {
    const calls: string[] = [];
    const model = new MockLanguageModelV4({
      doGenerate: [toolCallResult('c1', 'list_alarms', {}), textResult('明早八点要开周会哦')],
    });
    const context = await seeded({ model, tools: alarmTools(calls) });
    await recordUser(context, '我明天有什么安排', 4);
    const line = await reply(context, { tone: 'warm', tools: true });
    assert.equal(line.text, '明早八点要开周会哦');
    assert.deepEqual(calls, ['list_alarms']);
    assert.equal(model.doGenerateCalls.length, 2);
    assert.deepEqual(
      model.doGenerateCalls[0]!.tools?.map((item) => item.name),
      ['list_alarms'],
    );
    assert.ok(model.doGenerateCalls[1]!.prompt.some((message) => message.role === 'tool'));
    assert.equal((await context.entries()).length, 4, '工具调用也不写日志');

    const plain = new MockLanguageModelV4({ doGenerate: textResult('明天好像没有安排') });
    await reply(context, { tone: 'warm', model: plain });
    assert.equal(plain.doGenerateCalls[0]!.tools, undefined);
  });

  test('工具最多走 4 步', async () => {
    let step = 0;
    const model = new MockLanguageModelV4({
      doGenerate: async () => toolCallResult(`c${(step += 1)}`, 'list_alarms', {}),
    });
    const context = await seeded({ model, tools: alarmTools([]) });
    await assert.rejects(reply(context, { tone: 'warm', tools: true }), { message: '模型没有返回可用的回复' });
    assert.equal(model.doGenerateCalls.length, 4);
  });

  test('没有可用的回复就报错', async () => {
    const context = await seeded({ model: new MockLanguageModelV4({ doGenerate: textResult('   ') }) });
    await assert.rejects(reply(context, { tone: 'calm' }), { message: '模型没有返回可用的回复' });
  });
});

describe('brain/compose 模型报错', () => {
  test('接口报错带上状态码和正文片段，密钥抹掉', async () => {
    const failure = new APICallError({
      message: 'Unauthorized',
      url: 'https://llm.example/v1/chat/completions',
      requestBodyValues: {},
      statusCode: 401,
      responseBody: '{"error":"bad key sk-secret-123"}',
    });
    const model = new MockLanguageModelV4({
      doGenerate: async () => {
        throw failure;
      },
    });
    const context = await seeded({ model });
    const error = await whisper(context, { tone: 'brisk', secrets: ['sk-secret-123'] }).catch((e: unknown) => e);
    assert.ok(error instanceof Error);
    assert.equal(error.message, '模型接口返回 401：{"error":"bad key ***"}');
    assert.deepEqual(error.cause, {
      message: 'Unauthorized',
      type: 'api_call',
      retryable: false,
      statusCode: 401,
      responseBody: '{"error":"bad key sk-secret-123"}',
    });
    await assert.rejects(reply(context, { tone: 'brisk', secrets: ['sk-secret-123'] }), {
      message: '模型接口返回 401：{"error":"bad key ***"}',
    });
  });

  test('没有正文时只有状态码；别的错误说模型没回', async () => {
    const bare = new MockLanguageModelV4({
      doGenerate: async () => {
        throw new APICallError({ message: 'Forbidden', url: 'u', requestBodyValues: {}, statusCode: 403 });
      },
    });
    await assert.rejects(whisper(await seeded({ model: bare }), { tone: 'calm' }), {
      message: '模型接口返回 403',
    });
    const broken = new MockLanguageModelV4({
      doGenerate: async () => {
        throw new Error('socket hang up');
      },
    });
    await assert.rejects(reply(await seeded({ model: broken }), { tone: 'calm' }), {
      message: '模型没回：socket hang up',
    });
  });

  test('上下文太长：服务商说装不下，报一句中文，不抄原文', async () => {
    const model = new MockLanguageModelV4({
      doGenerate: async () => {
        throw new APICallError({
          message: "This model's maximum context length is 8192 tokens",
          url: 'u',
          requestBodyValues: {},
          statusCode: 400,
        });
      },
    });
    const error = await reply(await seeded({ model }), { tone: 'calm' }).catch((e: unknown) => e);
    assert.ok(error instanceof Error);
    assert.equal(error.message, '上下文太长，模型装不下（接口返回 400）');
    assert.equal((error.cause as { type?: unknown }).type, 'context_overflow');
  });

  test('编排器关了：照样报一句模型没回', async () => {
    const model = new MockLanguageModelV4({ doGenerate: textResult('不该用到') });
    const context = await seeded({ model });
    const runs = createOrchestrator({ harness: createYoyoHarness(context) });
    await runs.close();
    await assert.rejects(generateWhisper(context, runs, { tone: 'calm', model }), {
      message: '模型没回：Orchestrator is closed.',
    });
    assert.equal(model.doGenerateCalls.length, 0);
  });
});

describe('brain/compose 一轮的请求', () => {
  test('碎碎念和回复各是一个 agent 配置：除了模型都是 JSON，不写日志，跑在上下文的会话上', async () => {
    const model = new MockLanguageModelV4({ doGenerate: textResult('不该用到') });
    const context = await seeded({ model });
    const whisperRun = whisperRequest(context, { tone: 'calm', model });
    assert.equal(whisperRun.session, 'pet:main');
    assert.equal(whisperRun.record, false);
    assert.equal(whisperRun.agent.model, model);
    const { model: _whisperModel, ...whisperSpec } = whisperRun.agent;
    assert.deepEqual(JSON.parse(JSON.stringify(whisperSpec)), {
      ...WHISPER_AGENT,
      instructions: whisperInstructions('calm'),
    });
    assert.deepEqual(whisperRun.agent.context, { facts: { placement: 'prompt' } });
    assert.equal(whisperRun.prompt, '请再说一句碎碎念。');

    const replyRun = replyRequest(context, { tone: 'warm', model, tools: true, searchText: '晴' });
    const { model: _replyModel, ...replySpec } = replyRun.agent;
    assert.deepEqual(JSON.parse(JSON.stringify(replySpec)), {
      ...REPLY_AGENT,
      instructions: replyInstructions('warm'),
      tools: true,
      maxSteps: 4,
    });
    assert.deepEqual(replyRun.agent.context, { facts: { placement: 'instructions' } });
    assert.equal(replyRun.prompt, '搜索结果：\n晴');
    assert.equal(replyRun.record, false);
    // 给名字清单就只给这几个（转告那一轮去掉读写文件的）
    assert.deepEqual(replyRequest(context, { tone: 'warm', model, tools: ['web_search'] }).agent.tools, ['web_search']);
  });
});

/** 模型这一次收到的东西：指令、消息、工具、温度。 */
function received(model: MockLanguageModelV4, index = 0) {
  const call = model.doGenerateCalls[index]!;
  return {
    // JSON 来回一次，去掉值为 undefined 的键
    prompt: JSON.parse(JSON.stringify(call.prompt)) as { role: string; content: unknown }[],
    tools: call.tools?.map((item) => item.name),
    temperature: call.temperature,
  };
}

const system = (content: string) => ({ role: 'system', content });
const said = (role: 'user' | 'assistant', text: string) => ({ role, content: [{ type: 'text', text }] });

/** seeded 写进去的三条历史，投影以后模型看到的样子。 */
const HISTORY = [
  said('assistant', '碎碎念：\n先把这一小步做完'),
  said('user', '看一下测试'),
  said('assistant', '好，我盯着'),
];

describe('brain/compose 交给模型的内容', () => {
  // 这几条把两个 agent 各自交给模型的指令、消息、工具逐字固定下来：改事实的收法时它们不能变。
  test('碎碎念：事实和请求在最后一条用户消息里，指令里没有事实', async () => {
    const model = new MockLanguageModelV4({ doGenerate: textResult('先把测试跑一遍再说') });
    const context = await seeded({ model, tools: alarmTools([]) });
    await recordLine(context, spoken('whisper', '再来一句'), 4);
    await whisper(context, { tone: 'brisk' });
    assert.deepEqual(received(model), {
      prompt: [
        system(whisperInstructions('brisk')),
        ...HISTORY,
        said('assistant', '碎碎念：\n再来一句'),
        // 原来事实和请求之间是一个换行，builder 接提示时是一个空行
        said('user', '当前任务：修天气地点\n粘贴板：npm test\n\n请再说一句碎碎念。'),
      ],
      tools: undefined,
      temperature: 0.8,
    });
  });

  test('碎碎念：没有事实时最后一条只有请求', async () => {
    const model = new MockLanguageModelV4({ doGenerate: textResult('这会儿好安静呀，我陪着你') });
    const context = await seeded({ model, sources: [] });
    await whisper(context, { tone: 'calm' });
    assert.deepEqual(received(model), {
      prompt: [system(whisperInstructions('calm')), ...HISTORY, said('user', '请再说一句碎碎念。')],
      tools: undefined,
      temperature: 0.8,
    });
  });

  test('回复：事实接在指令后面，搜索结果在最后一条用户消息里', async () => {
    const model = new MockLanguageModelV4({ doGenerate: textResult('台北今天晴，28 度，出门记得防晒。') });
    const context = await seeded({ model });
    await recordUser(context, '台北今天天气怎么样', 4);
    await reply(context, { tone: 'warm', searchText: ' 台北晴，28 度 ' });
    assert.deepEqual(received(model), {
      prompt: [
        system(`${replyInstructions('warm')}\n\n当前任务：修天气地点\n粘贴板：npm test`),
        ...HISTORY,
        said('user', '台北今天天气怎么样'),
        said('user', '搜索结果：\n台北晴，28 度'),
      ],
      tools: undefined,
      temperature: 0.7,
    });
  });

  test('回复：没有事实也没有搜索结果时，指令就是人设加语气；打开工具时每一步都带着事实', async () => {
    const plain = new MockLanguageModelV4({ doGenerate: textResult('在呢，你说。') });
    const bare = await seeded({ model: plain, sources: [] });
    await recordUser(bare, '在吗', 4);
    await reply(bare, { tone: 'calm' });
    assert.deepEqual(received(plain), {
      prompt: [system(replyInstructions('calm')), ...HISTORY, said('user', '在吗')],
      tools: undefined,
      temperature: 0.7,
    });

    const model = new MockLanguageModelV4({
      doGenerate: [toolCallResult('c1', 'list_alarms', {}), textResult('明早八点要开周会哦')],
    });
    const context = await seeded({ model, tools: alarmTools([]) });
    await recordUser(context, '我明天有什么安排', 4);
    await reply(context, { tone: 'lively', tools: true });
    const head = [system(`${replyInstructions('lively')}\n\n当前任务：修天气地点\n粘贴板：npm test`), ...HISTORY];
    const asked = said('user', '我明天有什么安排');
    assert.deepEqual(received(model, 0), {
      prompt: [...head, asked],
      tools: ['list_alarms'],
      temperature: 0.7,
    });
    const step = received(model, 1);
    assert.deepEqual(step.prompt.slice(0, head.length + 1), [...head, asked]);
    assert.deepEqual(
      step.prompt.slice(head.length + 1).map((message) => message.role),
      ['assistant', 'tool'],
    );
    assert.deepEqual(step.tools, ['list_alarms']);
  });
});
