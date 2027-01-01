import { unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type { Context, LanguageModel } from '@modelctx-ai/ctx';

import type { LiveConfig } from '../app/config.ts';
import { errorText } from '../app/log.ts';
import type { Paths } from '../app/paths.ts';
import { recordLine, storePetChat } from '../brain/context.ts';
import { reminderLine, saveFired } from '../features/alarms/schedule.ts';
import { confirmSend } from '../features/listen/confirm.ts';
import { listenSeconds } from '../features/listen/listen.ts';
import { decorateMeme, refreshMemes } from '../features/memes/memes.ts';
import {
  buildOffWorkWeather,
  offWorkWeatherDue,
  readWeatherStamp,
  writeWeatherStamp,
} from '../features/weather/weather.ts';
import { LINES, REPEAT_WINDOW_MS, pickLine } from '../features/whisper/catalog.ts';
import { activityLabel, bubbleMs } from '../kernel/line.ts';
import { localDateKey } from '../kernel/time.ts';
import { TONE_CUES, toneForHour } from '../kernel/tone.ts';
import type { Line, MemePack, ScheduleItem } from '../kernel/types.ts';
import type {
  AudioPlayer,
  Logger,
  PetHost,
  Recorder,
  Repos,
  SfxPlayer,
  SpeechAudio,
  SpeechEnhancer,
  Synthesizer,
  Transcriber,
  UrlOpener,
  WebSearch,
} from '../ports/index.ts';
import { compactContext, historyTokens } from './compact.ts';

export interface DirectorDeps {
  /** 每次用到时读现在的那份：音效、语音、天气、听写、表情包、压缩这些改了就地生效。 */
  readonly config: LiveConfig;
  readonly paths: Paths;
  readonly logger: Logger;
  readonly host: PetHost;
  readonly synthesizer: Synthesizer;
  /** 给模型现写的话加语音标记。没配模型或语音时是 null，按语气的标签念。 */
  readonly enhancer?: SpeechEnhancer | null;
  readonly player: AudioPlayer;
  readonly sfx: SfxPlayer;
  readonly recorder: Recorder;
  readonly transcriber: Transcriber;
  readonly search: WebSearch | null;
  readonly opener: UrlOpener;
  readonly repos: Repos;
  readonly context: Context;
  readonly model: LanguageModel | null;
  readonly now?: () => Date;
  readonly rand?: () => number;
  /** 缺省 confirmSend(text, { open: opener.open })。 */
  readonly confirm?: (text: string) => Promise<string>;
  /** 开口前最多等语音这么久（毫秒），缺省 `SOUND_WAIT_MS`。测试用。 */
  readonly soundWaitMs?: number;
  /** 天气用。 */
  readonly fetch?: typeof fetch;
}

/**
 * 导演：舞台上的动作。说（合成、占锁、投喂、播放、记下）、听、提醒、预合成、压缩。
 * 要不要、什么时候跑一轮模型由编排器决定，导演不调模型生成。
 */
export interface SpeakOptions {
  /** 没人叫它、自己开口的（到点的碎碎念、天气、提醒、转告）：`speech.background` 开着才放语音。 */
  readonly background?: boolean;
}

export interface Director {
  /** 工作日傍晚先报一次天气（`weather.enabled` 关了就不报），否则抽一句 3 小时内没说过的预制台词；都说过了返回 null。 */
  choose(now?: Date): Promise<Line | null>;
  /** 碎碎念大约四成配一张表情包；天气和提醒不配，`memes.enabled` 关了都不配。 */
  dress(line: Line): Line;
  /** 占锁投喂、点播、配音（`sfx.enabled`），记进窗口和上下文，放语音。语音很快就来的一起出，来得慢的先出字、到了再放；放完才返回。 */
  speak(line: Line, now?: Date, options?: SpeakOptions): Promise<void>;
  /** 侧耳听一句，交给主人确认。null：没听到；''：取消了。 */
  hear(): Promise<string | null>;
  remind(item: ScheduleItem, now?: Date): Promise<void>;
  bake(): Promise<void>;
  claim(text: string): void;
  playForeign(text: string): Promise<boolean>;
  refreshMemes(now?: Date, options?: { readonly force?: boolean }): Promise<MemePack | null>;
  /** 并进桌宠的对话记忆，返回新写入的条数；读不到算 0。 */
  syncPetChat(): Promise<number>;
  compactIfNeeded(): Promise<boolean>;
}

/** 记住多少句 yoyo 自己投喂过的话，用来分辨桌宠气泡里哪些不是自己说的。 */
const OWNED_LIMIT = 500;
/** 开口前最多等语音这么久：有缓存、合成得快就字和声音一起出；来不及就先出字，声音到了再放。 */
const SOUND_WAIT_MS = 1_500;
const LISTEN_ACTION = '碎碎念-对屏碎碎念';

function removeQuietly(path: string): void {
  try {
    unlinkSync(path);
  } catch {
    /* 录音文件留在临时目录也没关系 */
  }
}

/** 最多等 `ms`，没等到给 null。 */
async function within<T>(work: Promise<T>, ms: number): Promise<T | null> {
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), ms);
  });
  try {
    return await Promise.race([work, late]);
  } finally {
    clearTimeout(timer);
  }
}

export function createDirector(deps: DirectorDeps): Director {
  const {
    config: live,
    logger,
    host,
    synthesizer,
    player,
    sfx,
    recorder,
    transcriber,
    search,
    repos,
    context,
    model,
  } = deps;
  const enhancer = deps.enhancer ?? null;
  const clock = deps.now ?? (() => new Date());
  const rand = deps.rand ?? Math.random;
  const confirm = deps.confirm ?? ((text: string) => confirmSend(text, { open: (url) => deps.opener.open(url) }));
  const owned = new Set<string>();

  function own(text: string): void {
    owned.delete(text);
    owned.add(text);
    for (const old of owned) {
      if (owned.size <= OWNED_LIMIT) break;
      owned.delete(old);
    }
  }

  function play(audio: SpeechAudio): Promise<void> {
    return typeof audio === 'string' ? player.play(audio) : player.stream(audio);
  }

  /** 现在放不放语音：`background` 是没人叫、自己开口的。 */
  function aloud(background = false): boolean {
    const { speech } = live.get();
    return speech.autoplay && (speech.background || !background);
  }

  /** 合成一句，最后总有结果：没合成出来记一行，当没有声音。模型现写的先加标记；写好的台词、天气、提醒用自带的标签。 */
  async function voice(line: Line): Promise<SpeechAudio> {
    try {
      const fresh = line.kind === 'reply' || line.kind === 'generated';
      const text = fresh && enhancer ? await enhancer.enhance(line.text, { cue: line.cue }) : line.text;
      return await synthesizer.stream(text, line.cue);
    } catch (error) {
      logger.warn(`语音没合成出来，只出字：${errorText(error)}`);
      return '';
    }
  }

  /**
   * 占住舞台投喂、点播；占着舞台时记行为、配音、播语音、记进窗口和上下文。
   * 字不等声音：在锁外先等一小会儿，语音还没来就先上台，放开舞台以后等它来了再放。语音出错不影响字和记录。
   */
  async function speak(line: Line, now = clock(), options: SpeakOptions = {}): Promise<void> {
    own(line.text);
    // 不放就不合成
    const sound = aloud(options.background) ? voice(line) : Promise.resolve('');
    const ready = await within(sound, deps.soundWaitMs ?? SOUND_WAIT_MS);
    /** 不放、没配或没合成出来时没有声音，只出字。 */
    const playSound = async (audio: SpeechAudio): Promise<void> => {
      if (!audio || !aloud(options.background)) return;
      try {
        await play(audio);
      } catch (error) {
        logger.warn(`语音没放完：${errorText(error)}`);
      }
    };
    const stage = {
      text: line.text,
      durationMs: bubbleMs(line.text),
      action: line.action,
      ...(line.imageUrl ? { imageUrl: line.imageUrl } : {}),
    };
    await host.present(stage, async () => {
      const label = activityLabel(line);
      logger.info(`${label} ${line.action} ${line.text.length}字`);
      repos.activity.record({ type: label, action: line.action, text: line.text, meme: line.imageUrl || undefined });
      if (live.get().sfx.enabled) {
        sfx.play(line.action);
        repos.activity.record({ type: 'sfx', action: line.action });
      }
      if (ready !== null) await playSound(ready);
      if (line.kind === 'weather') writeWeatherStamp(repos.kv, localDateKey(now));
      else repos.spoken.remember(line.text, now.getTime(), REPEAT_WINDOW_MS);
      await recordLine(context, line, now.getTime());
    });
    if (ready === null) await playSound(await sound);
  }

  async function choose(now = clock()): Promise<Line | null> {
    if (live.get().weather.enabled && offWorkWeatherDue(now, readWeatherStamp(repos.kv))) {
      try {
        const report = await buildOffWorkWeather(repos.kv, now, deps.fetch);
        if (report) return report;
        logger.info('天气没查到，改说一句预制台词');
      } catch (error) {
        logger.warn(`天气没查到：${errorText(error)}`);
      }
    }
    const tone = toneForHour(now.getHours());
    const said = repos.spoken.recent(now.getTime(), REPEAT_WINDOW_MS);
    return pickLine(LINES, tone, said, now.getTime(), rand) ?? null;
  }

  async function capture(): Promise<string> {
    const seconds = listenSeconds(live.get().listen);
    const wav = join(tmpdir(), `yoyo-mic-${Date.now()}.wav`);
    const action = live.get().listen.action || LISTEN_ACTION;
    logger.info(`听 ${seconds} 秒`);
    host.cue(action).catch((error: unknown) => {
      logger.warn(`侧耳听没播成（${action}）：${errorText(error)}`);
    });
    let file = wav;
    try {
      file = await recorder.record(wav, seconds);
      return await transcriber.transcribe(file);
    } finally {
      removeQuietly(wav);
      if (file !== wav) removeQuietly(file);
    }
  }

  /** 听写结果先确认。返回 null 表示没听到；空字符串表示取消了。 */
  async function accept(heard: string): Promise<string | null> {
    if (heard.length < 2) return null;
    const accepted = await confirm(heard);
    if (!accepted) {
      logger.info('听写没有发出');
      repos.activity.record({ type: 'confirm-cancel', text: heard });
      return '';
    }
    logger.info(`听到 ${accepted.length}字`);
    repos.activity.record({ type: 'listen', text: accepted });
    return accepted;
  }

  async function hear(): Promise<string | null> {
    return accept(await capture());
  }

  async function remind(item: ScheduleItem, now = clock()): Promise<void> {
    await speak(reminderLine(item, now), now, { background: true });
    saveFired(repos, item, now);
  }

  async function bake(): Promise<void> {
    for (const line of LINES) {
      const file = await synthesizer.synthesize(line.text, line.cue);
      if (!file) {
        logger.info('语音没配好，没有可预合成的');
        return;
      }
      logger.info(`bake ${line.tone} ${line.text.length}字 ${file}`);
    }
  }

  function claim(text: string): void {
    const trimmed = text.trim();
    if (trimmed) own(trimmed);
  }

  /** 右键对话里主人刚说的那句：这时多半还没并进上下文。读不到就算了。 */
  async function lastAsked(): Promise<{ readonly asked?: string }> {
    try {
      const asked = (await host.chatHistory(4)).findLast((message) => message.role === 'user')?.content;
      return asked ? { asked } : {};
    } catch {
      return {};
    }
  }

  /** 桌宠自己说出的新句子（右键对话的回复）也念出来。yoyo 刚投喂过的不算。 */
  async function playForeign(text: string): Promise<boolean> {
    if (!live.get().speech.autoplay) return false;
    const trimmed = text.trim();
    if (!trimmed || owned.has(trimmed)) return false;
    own(trimmed);
    const cue = TONE_CUES[live.get().speech.tone ?? 'lively'];
    const tagged = enhancer ? await enhancer.enhance(trimmed, { cue, ...(await lastAsked()) }) : trimmed;
    const audio = await synthesizer.stream(tagged, cue);
    if (!audio) return false;
    logger.info(`对话朗读 ${trimmed.length}字`);
    repos.activity.record({ type: 'chat-voice', text: trimmed });
    await play(audio);
    return true;
  }

  async function syncPetChat(): Promise<number> {
    try {
      return await storePetChat(context, await host.chatHistory(200));
    } catch {
      /* 桌宠对话暂时读不到，已有上下文还在 */
      return 0;
    }
  }

  async function compactIfNeeded(): Promise<boolean> {
    const limit = live.get().context.compactAt;
    if (!limit || !model) return false;
    const before = await historyTokens(context);
    if (before <= limit) return false;
    const done = await compactContext(context, { keep: live.get().context.keep, model, before });
    if (!done) return false;
    logger.info(`上下文压成摘要：约 ${done.before} → ${done.after} token`);
    return true;
  }

  return {
    choose,
    dress: (line) => (live.get().memes.enabled ? decorateMeme(line, repos.memes.read(), rand) : line),
    speak,
    hear,
    remind,
    bake,
    claim,
    playForeign,
    refreshMemes: (now = clock(), options = {}) => refreshMemes({ repos, search }, now, options),
    syncPetChat,
    compactIfNeeded,
  };
}
