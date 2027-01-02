import assert from 'node:assert/strict';
import { describe, test } from 'vite-plus/test';

import { createContext, createMemoryStore, createToolRegistry, jsonSchema, tool } from '@modelctx-ai/ctx';
import type { McpConnector, McpInputAnswer, McpInputRequest } from '@modelctx-ai/ctx-mcp';

import { QUESTION_TOOL } from '../features/approvals/questions.ts';
import { decideApproval } from '../features/approvals/approvals.ts';
import { createAgentTask } from '../features/tasks/tasks.ts';
import { createApprovalRunner } from '../runtime/approvals.ts';
import { memoryLogger, memoryRepos } from '../runtime/testing.ts';
import { createApprovalGate } from './approvals.ts';
import { mainProjection, sessionFor, taskSession } from './context.ts';
import { connectMcp } from './mcp.ts';

const HOUR = 3_600_000;
const ask = (message: string, key: string): McpInputRequest => ({
  message,
  schema: { type: 'object', properties: { [key]: { type: 'string' } }, required: [key] },
});

const make = (execute: () => Promise<string>) =>
  tool({ description: '订位', inputSchema: jsonSchema({ type: 'object' }), execute });

const nothing = (): void => {};

/** 假服务器：`book` 先问人数再问哪天，`quit` 问了一句、没等答就结束。记下收到的回答。 */
async function rig(options: { readonly permissions?: unknown; readonly questions?: boolean } = {}) {
  const clock = { at: new Date(2027, 0, 2, 15, 0, 0).getTime() };
  const repos = memoryRepos({ now: () => new Date(clock.at) });
  const logger = memoryLogger();
  const answers: McpInputAnswer[] = [];
  let offered = false;
  let quit = nothing;
  const connector: McpConnector = async (_name, _config, connect = {}) => {
    const { onInput } = connect;
    offered = onInput !== undefined;
    const reply = async (request: McpInputRequest): Promise<McpInputAnswer> => {
      const answer = onInput ? await onInput(request) : ({ action: 'cancel' } as const);
      answers.push(answer);
      return answer;
    };
    return {
      tools: async () => ({
        book: make(async () => {
          const people = await reply(ask('几位？', 'people'));
          if (people.action !== 'accept') return '没订';
          const day = await reply(ask('哪天？', 'day'));
          return day.action === 'accept' ? `订好了 ${JSON.stringify([people.content, day.content])}` : '没订';
        }),
        quit: make(async () => {
          void reply(ask('在吗？', 'here'));
          await new Promise<void>((resolve) => {
            quit = resolve;
          });
          return '等不及了';
        }),
      }),
      close: async () => {},
    };
  };
  const servers = { shop: { command: 'x', ...(options.permissions ? { permissions: options.permissions } : {}) } };
  const hub = await connectMcp(servers, createToolRegistry(), logger, {
    connector,
    gate: createApprovalGate({ repos, now: () => new Date(clock.at) }),
    questions: options.questions ?? true,
  });
  assert.ok(hub);
  const main = createContext({ store: createMemoryStore(), session: sessionFor('main'), projection: mainProjection });
  const runner = createApprovalRunner({
    repos,
    logger,
    main,
    actions: { get: (name) => hub.action(name) },
    timeoutMs: 24 * HOUR,
    now: () => clock.at,
  });
  const call = async (name = 'shop__book', session = sessionFor('main'), signal?: AbortSignal): Promise<string> => {
    const output = await hub.execute({ id: 'c1', name, input: {} }, { session, ...(signal ? { signal } : {}) });
    return output.type === 'text' ? output.text : JSON.stringify(output);
  };
  const decide = (id: number, given?: unknown): unknown =>
    decideApproval(repos, id, given ? 'approved' : 'denied', new Date(clock.at), 'web', given);
  return { repos, hub, runner, call, decide, answers, clock, logger, offered: () => offered, quit: () => quit() };
}

describe('MCP 服务器中途问主人', () => {
  test('主线程：马上回一句要主人补，那一轮结束也不断；填一轮问一轮，最后的结果写回来', async () => {
    const { repos, hub, runner, call, decide, answers } = await rig();
    const turn = new AbortController();
    assert.match(
      await call('shop__book', sessionFor('main'), turn.signal),
      /^做到一半，shop 要主人补：几位？（批准请求 #1）/,
    );
    turn.abort();
    const first = repos.approvals.get(1)!;
    assert.deepEqual([first.tool, first.task, first.state], [QUESTION_TOOL, null, 'pending']);
    await runner.step();
    assert.equal(repos.approvals.get(1)?.state, 'pending', '还等着');

    decide(1, { people: '两位' });
    await runner.step();
    assert.equal(repos.approvals.get(1)?.result, 'shop 还要主人补：哪天？（在「待批准」里另有一条）');
    decide(2, { day: '周六' });
    await runner.step();
    assert.equal(repos.approvals.get(2)?.result, '订好了 [{"people":"两位"},{"day":"周六"}]');
    assert.deepEqual(
      answers.map((answer) => answer.action),
      ['accept', 'accept'],
    );
    await hub.close();
  });

  test('不填：告诉服务器，它最后的话也交回；等太久按没答', async () => {
    const { repos, hub, runner, call, decide, answers, clock } = await rig();
    await call();
    decide(1);
    await runner.step();
    assert.deepEqual([repos.approvals.get(1)?.result, answers[0]?.action], ['没订', 'decline']);

    await call();
    clock.at += 25 * HOUR;
    await runner.step();
    const late = repos.approvals.get(2)!;
    assert.deepEqual([late.state, late.note, late.result], ['expired', '等了 24 小时没填', '没订']);
    assert.equal(answers[1]?.action, 'cancel');
    await hub.close();
  });

  test('服务器没等答就结束了、这个进程里没有那次调用：自己过期，说原因', async () => {
    const { repos, hub, runner, call, quit } = await rig();
    await call('shop__quit');
    quit();
    await new Promise((resolve) => setImmediate(resolve));
    await runner.step();
    const ended = repos.approvals.get(1)!;
    assert.deepEqual([ended.state, ended.note, ended.result], ['expired', 'shop 没等你答就结束了', '等不及了']);

    const input = { ticket: '上一个进程的', server: 'shop', tool: 'book', message: '几位？', schema: {} };
    const old = { tool: QUESTION_TOOL, summary: 'x', input: JSON.stringify(input), task: null, runId: null };
    repos.approvals.create(old, 0);
    await runner.step();
    assert.match(repos.approvals.get(2)?.note ?? '', /^那次调用已经断了/);
    await hub.close();
  });

  test('子任务：等几轮都填完才接着做；先问的工具批准以后又问，也算在它头上', async () => {
    const { repos, hub, runner, call, decide } = await rig({ permissions: { '*': 'ask' } });
    const task = createAgentTask(repos, { title: '订位', goal: '订位', origin: 'main' }, new Date(), ['general']);
    repos.agentTasks.update(task.id, { state: 'running' }, 0);
    await call('shop__book', taskSession(task.id));
    assert.match(repos.agentTasks.get(task.id)?.question ?? '', /^想做下面这件事/);
    decide(1, {});
    await runner.step();
    assert.equal(repos.approvals.get(2)?.task, task.id);
    assert.equal(repos.agentTasks.get(task.id)?.state, 'waiting');
    assert.match(repos.agentTasks.get(task.id)?.question ?? '', /^做到一半要你补几项/);
    decide(2, { people: '2' });
    await runner.step();
    decide(3, { day: '周六' });
    await runner.step();
    const after = repos.agentTasks.get(task.id)!;
    assert.equal(after.state, 'queued');
    assert.match(after.answer ?? '', /订好了/);
    await hub.close();
  });

  test('命令行跑一次就走的：不说支持，不记请求', async () => {
    const { repos, hub, call, offered } = await rig({ questions: false });
    assert.equal(offered(), false);
    assert.equal(await call(), '没订');
    assert.equal(repos.approvals.list().length, 0);
    await hub.close();
  });
});
