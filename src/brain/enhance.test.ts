import assert from 'node:assert/strict';
import { describe, test } from 'vite-plus/test';

import { createContext, createMemoryStore, createOrchestrator, defineSource } from '@modelctx-ai/ctx';
import { MockLanguageModelV4 } from 'ai/test';

import { memoryLogger } from '../runtime/testing.ts';
import { recordLine, recordUser, yoyoProjection } from './context.ts';
import { createSpeechEnhancer } from './enhance.ts';
import { createYoyoHarness } from './harness.ts';
import { VOICE_INSTRUCTIONS } from './prompts.ts';

const TEXT = '今天辛苦啦，先歇一会儿吧。明天再接着写。';

async function rig(answer: string | Error) {
  const context = createContext({
    store: createMemoryStore(),
    session: 'pet:main',
    projection: yoyoProjection,
    sources: [defineSource('task', () => '当前任务：修天气地点')],
  });
  await recordUser(context, '测试又挂了，好累', 1);
  const model = new MockLanguageModelV4({
    doGenerate: async () => {
      if (answer instanceof Error) throw answer;
      return {
        content: [{ type: 'text', text: answer }],
        finishReason: { unified: 'stop', raw: 'stop' },
        usage: {
          inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
          outputTokens: { total: 1, text: 1, reasoning: 0 },
        },
        warnings: [],
      };
    },
  });
  const logger = memoryLogger();
  const runs = createOrchestrator({ harness: createYoyoHarness(context) });
  const enhancer = createSpeechEnhancer({ context, runs, model, logger, secrets: ['llm-key'] });
  const prompt = (): string => JSON.stringify(model.doGenerateCalls[0]?.prompt);
  return { context, enhancer, logger, prompt };
}

describe('语音后处理：给定稿的回复加标记', () => {
  test('按最近的对话加标记；只给对话、基调和原文，不带事实，也不写日志', async () => {
    const tagged = '[empathetic] 今天辛苦啦，[break] 先歇一会儿吧。\n[soft tone] 明天再接着写。';
    const { context, enhancer, logger, prompt } = await rig(`${tagged}\n`);
    assert.equal(await enhancer.enhance(TEXT, { cue: '[relaxed]' }), tagged);
    for (const part of [VOICE_INSTRUCTIONS.split('\n')[0], '主人：测试又挂了，好累', '基调：[relaxed]', TEXT]) {
      assert.ok(prompt().includes(part ?? ''), part);
    }
    assert.equal(prompt().includes('当前任务'), false);
    assert.equal((await context.entries()).length, 1);
    assert.deepEqual(logger.lines, []);
  });

  test('主人刚说的、还没进上下文的一句也带上，已经有的不重复', async () => {
    const fresh = await rig(TEXT);
    await recordLine(
      fresh.context,
      { text: '我看看', kind: 'reply', tone: 'warm', cue: '[relaxed]', action: '写代码' },
      2,
    );
    await fresh.enhancer.enhance(TEXT, { cue: '[relaxed]', asked: '修好了！' });
    assert.ok(
      fresh.prompt().includes(String.raw`主人：测试又挂了，好累\nyoyo：我看看\n主人：修好了！`),
      fresh.prompt(),
    );

    const known = await rig(TEXT);
    await known.enhancer.enhance(TEXT, { cue: '[relaxed]', asked: '测试又挂了，好累' });
    assert.equal(known.prompt().split('测试又挂了').length, 2);
  });

  test('模型改了原文、写了念得出来的东西，就用原文', async () => {
    for (const answer of ['[happy] 今天辛苦啦，歇一会儿吧。', `好的：${TEXT}`, `[开心] ${TEXT}`, '']) {
      const { enhancer, logger } = await rig(answer);
      assert.equal(await enhancer.enhance(TEXT, { cue: '[relaxed]' }), TEXT, answer);
      assert.deepEqual(logger.lines, ['语音标记没用上，按基调念：模型改了原文']);
    }
  });

  test('模型出错就用原文，记一行，不带密钥', async () => {
    const { enhancer, logger } = await rig(new Error('bad key llm-key'));
    assert.equal(await enhancer.enhance(TEXT, { cue: '[relaxed]' }), TEXT);
    assert.equal(logger.lines.length, 1);
    assert.match(logger.lines[0] ?? '', /^语音标记没加上，按基调念：/);
    assert.equal(logger.lines[0]?.includes('llm-key'), false);
  });
});
