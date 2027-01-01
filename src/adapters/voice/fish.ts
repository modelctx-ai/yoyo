import { createHash, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import type { SpeechConfig } from '../../app/config.ts';
import type { SpeechAudio, Synthesizer } from '../../ports/index.ts';

/** 合成要用到的那几项。 */
export type FishSettings = Pick<SpeechConfig, 'baseUrl' | 'apiKey' | 'model' | 'referenceId'>;

export interface FishSynthesizerOptions {
  readonly speech: FishSettings;
  readonly cacheDir: string;
  readonly fetch?: typeof fetch;
}

/** 句首没有情绪标签就补上 cue。空句返回空字符串。 */
export function spokenText(text: string, cue: string): string {
  const body = text.trim();
  if (!body) return '';
  if (/^\[[^\]\n]+\]/.test(body)) return body;
  return `${cue} ${body}`;
}

export function ttsEndpoint(baseUrl: string): string {
  const trimmed = baseUrl.trim().replace(/\/+$/, '');
  return trimmed.endsWith('/v1/tts') ? trimmed : `${trimmed}/v1/tts`;
}

/** 缓存文件名和旧版一字不差，已有的 speech-cache 继续可用。 */
export function cacheFile(
  dir: string,
  speech: Pick<SpeechConfig, 'model' | 'referenceId'>,
  text: string,
  cue: string,
): string {
  const spoken = spokenText(text, cue);
  const hash = createHash('sha256').update(`${speech.model}\n${cue}\n${speech.referenceId}\n${spoken}`).digest('hex');
  return join(dir, `${hash}.mp3`);
}

/** 第一段声音最多等这么久：`s3-pro-free` 实测要 16 到 23 秒，几个字的短句也一样。 */
const FIRST_MS = 60_000;
/** 开始出声以后，这么久一点数据都没来就算断了。整句多长不管，边合成边到的长句子不会被掐掉。 */
const STALL_MS = 25_000;
/** 不到这么多字节当没有声音。 */
const MIN_BYTES = 128;

/**
 * 请求 Fish，等到第一段声音就返回；其余边到边给，到齐了经 `save` 留下。
 * 收数据不等读的一方：没人读、读到一半不读了，照样收完留下。
 */
async function request(
  speech: FishSettings,
  spoken: string,
  fetcher: typeof fetch,
  save: (bytes: Buffer) => void,
): Promise<AsyncIterable<Uint8Array>> {
  const stall = new AbortController();
  const giveUpAfter = (ms: number): NodeJS.Timeout =>
    setTimeout(() => stall.abort(new Error(`语音接口 ${ms / 1000} 秒没有动静`)), ms);
  let timer = giveUpAfter(FIRST_MS);

  let response: Response;
  try {
    response = await fetcher(ttsEndpoint(speech.baseUrl), {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${speech.apiKey}`,
        'Content-Type': 'application/json',
        model: speech.model,
      },
      body: JSON.stringify({
        text: spoken,
        reference_id: speech.referenceId,
        format: 'mp3',
        mp3_bitrate: 128,
        latency: 'balanced',
        normalize: true,
        chunk_length: 100,
        temperature: 0.7,
        top_p: 0.7,
      }),
      signal: stall.signal,
    });
    if (!response.ok) {
      const detail = (await response.text().catch(() => '')).replaceAll(speech.apiKey, '').slice(0, 180);
      throw new Error(`语音接口返回 ${response.status}${detail ? `：${detail}` : ''}`);
    }
  } catch (error) {
    clearTimeout(timer);
    throw error;
  }

  const received: Uint8Array[] = [];
  let size = 0;
  let ended = false;
  let failure: unknown = null;
  /** 有了第一段声音；到头也没有的话是失败的原因。 */
  const first = Promise.withResolvers<void>();
  let news = Promise.withResolvers<void>();
  const tell = (): void => {
    const told = news;
    news = Promise.withResolvers<void>();
    told.resolve();
  };

  async function receive(): Promise<void> {
    try {
      for await (const chunk of response.body ?? []) {
        clearTimeout(timer);
        timer = giveUpAfter(STALL_MS);
        received.push(chunk);
        size += chunk.length;
        if (size >= MIN_BYTES) first.resolve();
        tell();
      }
      if (size < MIN_BYTES) throw new Error('语音接口没有返回音频');
      save(Buffer.concat(received));
    } catch (error) {
      failure = error;
      first.reject(error);
    } finally {
      clearTimeout(timer);
      ended = true;
      tell();
    }
  }

  async function* chunks(): AsyncGenerator<Uint8Array> {
    for (let next = 0; ;) {
      const chunk = received[next];
      if (chunk) {
        next += 1;
        yield chunk;
      } else if (ended) {
        if (failure) throw failure;
        return;
      } else {
        await news.promise;
      }
    }
  }

  void receive();
  await first.promise;
  return chunks();
}

/** Fish Audio 语音。有缓存就直接用；没有才请求，并把 mp3 留在 cacheDir。 */
export function createFishSynthesizer(options: FishSynthesizerOptions): Synthesizer {
  /** 先写到旁边再改名，缓存里不会有半截的。 */
  function save(dest: string, bytes: Buffer): void {
    mkdirSync(options.cacheDir, { recursive: true, mode: 0o700 });
    const part = `${dest}.${randomUUID()}.part`;
    writeFileSync(part, bytes, { mode: 0o600 });
    renameSync(part, dest);
  }

  async function open(dest: string, text: string, cue: string): Promise<SpeechAudio> {
    if (existsSync(dest)) return dest;
    const spoken = spokenText(text, cue);
    if (!spoken) throw new Error('没有可朗读的文字');
    return request(options.speech, spoken, options.fetch ?? fetch, (bytes) => save(dest, bytes));
  }

  return {
    async synthesize(text, cue) {
      const dest = cacheFile(options.cacheDir, options.speech, text, cue);
      const audio = await open(dest, text, cue);
      if (typeof audio !== 'string') {
        for await (const _ of audio) {
          /* 读到头就是存好了 */
        }
      }
      return dest;
    },
    stream: (text, cue) => open(cacheFile(options.cacheDir, options.speech, text, cue), text, cue),
  };
}
