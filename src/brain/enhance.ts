import { textOf, type Context, type ModelRef } from '@modelctx-ai/ctx';

import { errorText } from '../app/log.ts';
import type { Logger, SpeechEnhancer } from '../ports/index.ts';
import { voiceAgent } from './agents.ts';
import { run, type Runs } from './compose.ts';
import { voicePrompt } from './prompts.ts';

/**
 * 语音通道的后处理：最终回复定下来以后、拿去合成之前，另调一次模型，按对话给它加上情绪标记。
 * 写回复的模型不知道有这一步，气泡、行为记录和上下文也都不经过这里。
 */

/** 带多少条最近的对话，每条最多多少字：只用来判断情绪，不用全文。 */
const RECENT = 12;
const CLIP = 300;

/** Fish 的方括号标记：英文的一个词或短语。 */
const TAG = /\[[a-z][a-z ,'-]{0,58}[a-z]\]/gi;

/** 去掉标记和空白，只比念出来的字。 */
function words(text: string): string {
  return text.replace(TAG, '').replace(/\s+/g, '');
}

export interface SpeechEnhancerOptions {
  readonly context: Context;
  readonly runs: Runs;
  readonly model: ModelRef;
  readonly logger: Logger;
  /** 报错文案里要抹掉的密钥。 */
  readonly secrets?: readonly string[];
}

export function createSpeechEnhancer(options: SpeechEnhancerOptions): SpeechEnhancer {
  const { context, runs, logger } = options;

  async function recent(asked: string | undefined): Promise<string[]> {
    const { messages } = await context.view({ window: { maxMessages: RECENT } });
    const lines = messages
      .filter((message) => message.role === 'user' || message.role === 'assistant')
      .map((message) => `${message.role === 'user' ? '主人' : 'yoyo'}：${textOf(message).slice(0, CLIP)}`);
    const last = asked ? `主人：${asked.slice(0, CLIP)}` : '';
    return last && !lines.includes(last) ? [...lines, last] : lines;
  }

  return {
    async enhance(text, { cue, asked }) {
      try {
        const request = {
          // 自己的会话，里面一直是空的：不排主线程的队，对话当材料写在提示里，不当历史
          session: `${context.session}:voice`,
          agent: voiceAgent(options.model),
          prompt: voicePrompt({ text, cue, recent: await recent(asked) }),
          record: false,
        };
        const tagged = (await run(runs, request, options.secrets)).trim();
        if (words(tagged) === words(text)) return tagged;
        logger.warn('语音标记没用上，按基调念：模型改了原文');
      } catch (error) {
        logger.warn(`语音标记没加上，按基调念：${errorText(error)}`);
      }
      return text;
    },
  };
}
