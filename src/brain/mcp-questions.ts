/**
 * MCP 服务器中途问主人要东西。一轮有时限，不能停在那里等人，所以工具先回一句「要主人补几项」，这一轮照常结束；
 * 那次调用在后台接着等，问题记成一条批准请求（`features/approvals/questions.ts`）。主人填了，常驻进程把答案交给服务器，
 * 等到这次调用的结果再交回主线程或子任务；服务器又问，就再记一条。
 * 调用连着这个进程里的连接：yoyo 重启、换配置重建或服务器断开，没答的问题就作废。
 */
import { randomUUID } from 'node:crypto';

import { errorOutput, type ExecutionContext, type ToolCall, type ToolOutput } from '@modelctx-ai/ctx';
import type { McpInputAnswer, McpInputCall } from '@modelctx-ai/ctx-mcp';

import { errorText } from '../app/log.ts';
import { ApprovalError } from '../features/approvals/approvals.ts';
import { QUESTION_TOOL, type Question } from '../features/approvals/questions.ts';
import { TaskError } from '../features/tasks/tasks.ts';
import type { Logger } from '../ports/index.ts';
import type { Action, ApprovalGate } from './action.ts';
import { outputText } from './mcp-permissions.ts';

interface Open {
  readonly request: McpInputCall;
  readonly answer: (answer: McpInputAnswer) => void;
}

/** 一次可能问人的调用。 */
interface Talk {
  readonly server: string;
  readonly tool: string;
  readonly session: string;
  readonly runId: string | undefined;
  /** 服务器问了、还没记成批准请求的。 */
  readonly queue: Open[];
  /** 调用的结果。 */
  output?: ToolOutput;
  /** 主人不答：之后再问也一律不答。 */
  refused: boolean;
  wake: () => void;
  /** 不再跟着那一轮的中止走。 */
  detach: () => void;
}

/** 等到了什么：调用的结果，或者服务器又问了一句。`text` 是给模型的话。 */
type Step = { readonly output: ToolOutput } | { readonly asked: string; readonly text: string };

const GONE = '那次调用已经断了（yoyo 重启过，或者换过配置）';

export interface McpQuestions {
  /** 跑一次调用：服务器中途要问，就记下问题马上返回，调用在后台接着等。 */
  run(
    target: { readonly server: string; readonly tool: string },
    call: ToolCall,
    context: ExecutionContext,
    execute: (call: ToolCall, context: ExecutionContext) => Promise<ToolOutput>,
  ): Promise<Step>;
  /** 交给 `createMcpHub` 的 `onInput`。 */
  onInput(request: McpInputCall): Promise<McpInputAnswer>;
  /** 主人答了、不答、等太久以后常驻进程做的。 */
  readonly action: Action;
}

/** 又问了一句时写进上一条的结果。 */
export function stepText(step: Step, server: string): string {
  return 'output' in step ? outputText(step.output) : `${server} 还要主人补：${step.asked}（在「待批准」里另有一条）`;
}

export function createMcpQuestions(gate: ApprovalGate, logger: Pick<Logger, 'warn'>): McpQuestions {
  const talks = new Map<ToolCall, Talk>();
  const tickets = new Map<string, { readonly talk: Talk; readonly open: Open }>();

  /** 记成批准请求，主线程和子任务怎么等由 `gate` 定。记不下就不答。 */
  function raise(talk: Talk, open: Open): Step {
    const ticket = randomUUID();
    const { server, tool, session, runId } = talk;
    const { message, schema } = open.request;
    const input: Question = { ticket, server, tool, message, schema };
    try {
      const text = gate.request({
        tool: QUESTION_TOOL,
        input,
        summary: `${server} 要你补：${message}`,
        session,
        runId,
      });
      tickets.set(ticket, { talk, open });
      talk.detach();
      return { asked: message, text };
    } catch (error) {
      talk.refused = true;
      open.answer({ action: 'cancel' });
      if (error instanceof TaskError || error instanceof ApprovalError) return { output: errorOutput(error.message) };
      throw error;
    }
  }

  async function next(talk: Talk, signal?: AbortSignal): Promise<Step> {
    signal?.addEventListener('abort', () => talk.wake(), { once: true });
    for (;;) {
      if (talk.output) return { output: talk.output };
      const open = talk.queue.shift();
      if (open) return raise(talk, open);
      if (signal?.aborted) return { output: { type: 'text', text: '等结果的时候 yoyo 停了，不知道做成没有' } };
      // 一次只有一处在等：先是那一轮，之后是常驻进程
      await new Promise<void>((resolve) => {
        talk.wake = resolve;
      });
    }
  }

  function take(raw: unknown): { readonly talk: Talk; readonly open: Open } | undefined {
    const { ticket } = raw as Question;
    const found = tickets.get(ticket);
    tickets.delete(ticket);
    return found;
  }

  return {
    async run({ server, tool }, call, context, execute) {
      const stop = new AbortController();
      const forward = (): void => stop.abort(context.signal?.reason);
      if (context.signal?.aborted) forward();
      context.signal?.addEventListener('abort', forward, { once: true });
      const talk: Talk = {
        server,
        tool,
        session: context.session,
        runId: context.runId,
        queue: [],
        refused: false,
        wake: () => {},
        detach: () => context.signal?.removeEventListener('abort', forward),
      };
      // 按引用认：同一个编号的调用可能同时有两次
      const own = { ...call };
      talks.set(own, talk);
      const finish = (output: ToolOutput): void => {
        talk.output = output;
        talks.delete(own);
        talk.detach();
        talk.wake();
      };
      execute(own, { ...context, signal: stop.signal }).then(finish, (error: unknown) =>
        finish(errorOutput(errorText(error))),
      );
      return next(talk);
    },
    async onInput(request) {
      const talk = request.call ? talks.get(request.call) : undefined;
      if (!talk) {
        logger.warn(`MCP ${request.server} 中途要问点东西，几次调用同时在跑，认不出是哪次，没有答`);
        return { action: 'cancel' };
      }
      if (talk.refused) return { action: 'cancel' };
      return new Promise((resolve) => {
        talk.queue.push({ request, answer: resolve });
        talk.wake();
      });
    },
    action: {
      summarize: (raw) => (raw as Question).message,
      async perform(raw, signal) {
        const found = take(raw);
        if (!found) return `没做成：${GONE}，要的话再来一遍`;
        const { talk, open } = found;
        open.answer({ action: 'accept', content: (raw as Question).answers ?? {} });
        return stepText(await next(talk, signal), talk.server);
      },
      async refuse(raw, state, signal) {
        const found = take(raw);
        if (!found) return undefined;
        const { talk, open } = found;
        talk.refused = true;
        for (const other of talk.queue.splice(0)) other.answer({ action: 'cancel' });
        open.answer({ action: state === 'denied' ? 'decline' : 'cancel' });
        return stepText(await next(talk, signal), talk.server);
      },
      gone(raw) {
        const found = tickets.get((raw as Question).ticket);
        if (!found) return { note: GONE };
        const { output, server } = found.talk;
        if (!output) return undefined;
        tickets.delete((raw as Question).ticket);
        return { note: `${server} 没等你答就结束了`, result: outputText(output) };
      },
    },
  };
}
