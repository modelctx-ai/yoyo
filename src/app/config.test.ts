import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, test } from 'vite-plus/test';

import { cacheFile } from '../adapters/voice/fish.ts';
import { paceOptionsFrom } from '../kernel/pace.ts';
import { MEMORY_TOPICS, assertDirectorReady, loadConfig, parseConfig, speechReady } from './config.ts';

/** 第一版的 config.example.json（af306de）。 */
const FIRST = {
  pet: { baseUrl: 'http://127.0.0.1:3080/dsh-pet-7340', id: 'main', surface: 'desktop' },
  intervalSec: 300,
  speech: { baseUrl: 'https://api.fish.audio/v1/tts', apiKey: '', model: 's2.1-pro-free', referenceId: '' },
};

/** 加上模型、听写、搜索以后的 config.example.json（963fe62）。 */
const LATER = {
  pet: { baseUrl: 'http://127.0.0.1:3080/dsh-pet-7340', id: 'main', surface: 'desktop' },
  intervalSec: 300,
  speech: {
    baseUrl: 'https://api.fish.audio/v1/tts',
    apiKey: '',
    model: 's2.1-pro-free',
    referenceId: '',
    autoplay: true,
  },
  llm: { baseUrl: 'https://example.test/v1', apiKey: '', model: '' },
  listen: { enabled: true, seconds: 5, device: ':0', action: '碎碎念-对屏碎碎念' },
  asr: { model: 'tiny' },
  anysearch: { script: '', apiKey: '', maxResults: 3 },
};

const SPEECH = { apiKey: 'fish-key', referenceId: 'ref' };

describe('config', () => {
  test('第一版的配置原样能用：缺的段都按缺省值，没写 listen 就不听', () => {
    const config = parseConfig(FIRST);
    assert.equal(config.stage, 'dsh-pet');
    assert.equal(config.intervalSec, 300);
    assert.deepEqual(
      { enabled: config.listen.enabled, seconds: config.listen.seconds, action: config.listen.action },
      { enabled: false, seconds: 5, action: '碎碎念-对屏碎碎念' },
    );
    assert.equal(config.speech.autoplay, true);
    assert.equal(config.speech.background, false);
    assert.equal(config.speech.tone, undefined);
    assert.deepEqual([config.llm.provider, config.llm.model, config.llm.tools], ['openai-compatible', '', false]);
    assert.deepEqual([config.clipboard.enabled, config.hotkey.enabled], [true, true]);
    assert.deepEqual([config.weather.enabled, config.memes.enabled, config.sfx.enabled], [true, true, true]);
    assert.deepEqual(
      [config.context.keep, config.context.compactAt, config.context.maxTokens],
      [40, undefined, undefined],
    );
    assert.deepEqual(config.mcpServers, {});
  });

  test('后来的配置：listen 写了 enabled 才听，其余照旧', () => {
    const config = parseConfig(LATER);
    assert.equal(config.listen.enabled, true);
    assert.equal(config.listen.seconds, 5);
    assert.equal(config.asr.model, 'tiny');
    assert.equal(config.asr.bin, undefined);
    assert.deepEqual([config.anysearch.script, config.anysearch.maxResults], ['', 3]);
    assert.equal(config.llm.baseUrl, 'https://example.test/v1');
  });

  test('数字可以写成字符串；不是有限数或超出范围按缺省值', () => {
    const config = parseConfig({
      intervalSec: '600',
      listen: { seconds: '7' },
      anysearch: { maxResults: 0 },
      context: { compactAt: '2000', maxTokens: -5, keep: 'many' },
    });
    assert.equal(config.intervalSec, 600);
    assert.equal(config.listen.seconds, 7);
    assert.equal(config.anysearch.maxResults, 3);
    assert.deepEqual([config.context.compactAt, config.context.maxTokens, config.context.keep], [2000, undefined, 40]);
    const odd = parseConfig({ intervalSec: 'abc', listen: { seconds: [] }, anysearch: { maxResults: '4.5' } });
    assert.equal(odd.intervalSec, 300);
    assert.equal(odd.listen.seconds, 0, '空数组是 0，听几秒由 listenSeconds 收到 1 到 10');
    assert.equal(odd.anysearch.maxResults, 3);
    assert.equal(parseConfig({ anysearch: { maxResults: '5' } }).anysearch.maxResults, 5);
  });

  test('开关只认 true/false 和字符串 "true"/"false"，别的按缺省值', () => {
    const config = parseConfig({
      speech: { autoplay: 'false' },
      listen: { enabled: 'true' },
      clipboard: { enabled: 'no' },
      hotkey: { enabled: 0 },
      llm: { tools: 'true' },
      weather: { enabled: false },
      memes: { enabled: 'false' },
      sfx: { enabled: 'off' },
    });
    assert.equal(config.speech.autoplay, false);
    assert.equal(config.listen.enabled, true);
    assert.equal(config.clipboard.enabled, true);
    assert.equal(config.hotkey.enabled, true);
    assert.equal(config.llm.tools, true);
    assert.deepEqual([config.weather.enabled, config.memes.enabled, config.sfx.enabled], [false, false, true]);
    assert.equal(parseConfig({ listen: { enabled: 1 } }).listen.enabled, false);
  });

  test('选项写错或空着按缺省值', () => {
    const config = parseConfig({
      stage: 'tv',
      pet: { surface: '' },
      speech: { tone: '' },
      llm: { provider: 'openai' },
    });
    assert.equal(config.stage, 'dsh-pet');
    assert.equal(config.pet.surface, 'desktop');
    assert.equal(config.speech.tone, undefined);
    assert.equal(config.llm.provider, 'openai-compatible');
    assert.equal(parseConfig({ speech: { tone: 'angry' } }).speech.tone, undefined);
    assert.equal(parseConfig({ speech: { tone: 'calm' } }).speech.tone, 'calm');
    assert.equal(parseConfig({ stage: 'console' }).stage, 'console');
  });

  test('右键菜单：缺省藏掉网站、余额和桌宠自己的碎碎念，yoyo 的项放第一层', () => {
    assert.deepEqual(parseConfig({}).pet.menu, { hide: ['open-site', 'show-balance', 'whisper'], top: true });
    assert.deepEqual(parseConfig({ pet: { menu: { hide: [], top: 'false' } } }).pet.menu, { hide: [], top: false });
    assert.deepEqual(parseConfig({ pet: { menu: { hide: 'chat', top: 1 } } }).pet.menu, {
      hide: ['open-site', 'show-balance', 'whisper'],
      top: true,
    });
    assert.deepEqual(parseConfig({ pet: { menu: null } }).pet.menu.hide, ['open-site', 'show-balance', 'whisper']);
  });

  test('管理页：缺省打开、随机端口；端口写错按 0', () => {
    assert.deepEqual(parseConfig({}).web, { enabled: true, port: 0 });
    assert.deepEqual(parseConfig({ web: { enabled: 'false', port: '8765' } }).web, { enabled: false, port: 8765 });
    assert.equal(parseConfig({ web: { port: 70_000 } }).web.port, 0);
    assert.equal(parseConfig({ web: { port: 1.5 } }).web.port, 0);
    assert.equal(parseConfig({ web: null }).web.enabled, true);
  });

  test('app：开机自启缺省关；写错按缺省，写成字符串也认', () => {
    assert.deepEqual(parseConfig({}).app, { launchAtLogin: false });
    assert.equal(parseConfig({ app: { launchAtLogin: true } }).app.launchAtLogin, true);
    assert.equal(parseConfig({ app: { launchAtLogin: 'true' } }).app.launchAtLogin, true);
    assert.equal(parseConfig({ app: { launchAtLogin: 1 } }).app.launchAtLogin, false);
    assert.equal(parseConfig({ app: null }).app.launchAtLogin, false);
    assert.equal(parseConfig({ app: 'on' }).app.launchAtLogin, false);
  });

  test('子任务：缺省打开、做完说一声、同时做两件、等回答 24 小时、10 万 token 兜底；写错按缺省', () => {
    const defaults = { enabled: true, notify: true, concurrency: 2, answerTimeout: 24, maxTokens: 100_000 };
    assert.deepEqual(parseConfig({}).tasks, defaults);
    assert.deepEqual(
      parseConfig({
        tasks: { enabled: 'false', notify: false, concurrency: '4', answerTimeout: '2.5', maxTokens: '60000' },
      }).tasks,
      { enabled: false, notify: false, concurrency: 4, answerTimeout: 2.5, maxTokens: 60_000 },
    );
    assert.equal(parseConfig({ tasks: { maxTokens: 0 } }).tasks.maxTokens, 0, '0 是不管');
    for (const maxTokens of [-1, 1.5, 'big']) {
      assert.equal(parseConfig({ tasks: { maxTokens } }).tasks.maxTokens, 100_000, String(maxTokens));
    }
    assert.equal(parseConfig({ tasks: { answerTimeout: 0 } }).tasks.answerTimeout, 0, '0 是不超时');
    for (const answerTimeout of [-1, 721, 'soon']) {
      assert.equal(parseConfig({ tasks: { answerTimeout } }).tasks.answerTimeout, 24, String(answerTimeout));
    }
    assert.deepEqual(parseConfig({ tasks: 'x' }).tasks, defaults);
    for (const concurrency of [0, 9, 1.5, 'many']) {
      assert.equal(parseConfig({ tasks: { concurrency } }).tasks.concurrency, 2, String(concurrency));
    }
  });

  test('读写文件：工作区缺省、四个工具都给、bash 网络全关；写错的按缺省', () => {
    const defaults = {
      workspace: '',
      readable: [],
      denyRead: [],
      read: 'allow',
      write: 'allow',
      edit: 'allow',
      bash: 'allow',
      bashNetwork: [],
      bashTimeout: 120,
      bashMaxTimeout: 600,
      askTimeout: 24,
    };
    assert.deepEqual(parseConfig({}).files, defaults);
    assert.deepEqual(parseConfig({ files: 'x' }).files, defaults);
    assert.deepEqual(
      parseConfig({ files: { workspace: '~/work', readable: ['~/Documents', 3], write: 'deny', edit: 'ask' } }).files,
      { ...defaults, workspace: '~/work', readable: ['~/Documents', '3'], write: 'deny', edit: 'ask' },
    );
    assert.deepEqual(parseConfig({ files: { read: 'ask', write: 'ask', bash: 'ask', askTimeout: '2.5' } }).files, {
      ...defaults,
      read: 'ask',
      write: 'ask',
      bash: 'ask',
      askTimeout: 2.5,
    });
    for (const askTimeout of [-1, 721, 'soon']) {
      assert.equal(parseConfig({ files: { askTimeout } }).files.askTimeout, 24, String(askTimeout));
    }
    assert.equal(parseConfig({ files: { askTimeout: 0 } }).files.askTimeout, 0, '0 是不过期');
    for (const wrong of ['maybe', 'Ask', 1, true, null, ['ask']]) {
      assert.deepEqual(
        [parseConfig({ files: { read: wrong, write: wrong, edit: wrong, bash: wrong } }).files].map((files) => [
          files.read,
          files.write,
          files.edit,
          files.bash,
        ])[0],
        ['allow', 'allow', 'allow', 'allow'],
        `写错按 allow：${JSON.stringify(wrong)}`,
      );
    }
    assert.deepEqual(
      parseConfig({
        files: { bash: 'deny', bashNetwork: ['pypi.org', 7, null], bashTimeout: '30', bashMaxTimeout: 900 },
      }).files,
      { ...defaults, bash: 'deny', bashNetwork: ['pypi.org', '7'], bashTimeout: 30, bashMaxTimeout: 900 },
    );
    for (const bashTimeout of [0, -1, 5000, 'long', '']) {
      assert.equal(parseConfig({ files: { bashTimeout } }).files.bashTimeout, 120, String(bashTimeout));
    }
    assert.equal(parseConfig({ files: { bash: 'nope', bashNetwork: 'pypi.org' } }).files.bash, 'allow');
    assert.deepEqual(parseConfig({ files: { bashNetwork: 'pypi.org' } }).files.bashNetwork, []);
  });

  test('skills：缺省打开，另外从 ~/.agents/skills 找；dirs 写成空的就只看自己的', () => {
    const defaults = { enabled: true, dirs: ['~/.agents/skills'], disabled: [] };
    assert.deepEqual(parseConfig({}).skills, defaults);
    assert.deepEqual(parseConfig({ skills: { enabled: 'x', dirs: 'x', disabled: 3 } }).skills, defaults);
    assert.deepEqual(parseConfig({ skills: { enabled: false, dirs: [], disabled: ['pdf', 7] } }).skills, {
      enabled: false,
      dirs: [],
      disabled: ['pdf', '7'],
    });
  });

  test('整段写成 null 或者不是对象，当没写', () => {
    const config = parseConfig({ ...FIRST, llm: null, listen: null, speech: null, context: 'x', mcpServers: null });
    assert.equal(config.llm.apiKey, '');
    assert.equal(config.listen.enabled, false);
    assert.equal(config.speech.model, 's3-pro-free');
    assert.equal(config.speech.referenceId, '4e10e825e7704106af8e3168907d90ec');
    assert.equal(config.context.keep, 40);
    assert.deepEqual(config.mcpServers, {});
    assert.equal(parseConfig(null).stage, 'dsh-pet');
    assert.throws(() => parseConfig('config'), /config\.json 不对/);
  });

  test('文字：数字转成字符串，别的类型按缺省值；认不出的键保留', () => {
    const config = parseConfig({
      pet: { id: 2, baseUrl: null },
      anysearch: { command: ['node', 'cli.js', 8080, null] },
      extra: 1,
    });
    assert.equal(config.pet.id, '2');
    assert.equal(config.pet.baseUrl, 'http://127.0.0.1:3080/dsh-pet-7340');
    assert.deepEqual(config.anysearch.command, ['node', 'cli.js', '8080']);
    assert.equal((config as Record<string, unknown>)['extra'], 1);
    assert.equal(parseConfig({ anysearch: { command: 'node cli.js' } }).anysearch.command, undefined);
  });

  test('settings.agent：缺省 allow，写错按 allow，ask 和 deny 认得', () => {
    assert.equal(parseConfig(FIRST).settings.agent, 'allow');
    assert.equal(parseConfig({ settings: { agent: 'never' } }).settings.agent, 'allow');
    assert.equal(parseConfig({ settings: { agent: 'ask' } }).settings.agent, 'ask');
    assert.equal(parseConfig({ settings: { agent: 'deny' } }).settings.agent, 'deny');
    assert.equal(parseConfig({ settings: null }).settings.agent, 'allow');
  });

  test('pace：缺省四档、把握 0.4、最近 6 条对话；没配决策模型', () => {
    const { pace } = parseConfig(FIRST);
    assert.equal(pace.decision, undefined);
    assert.deepEqual(
      pace.options.map((option) => [option.id, option.ms]),
      [
        ['5m', 300_000],
        ['15m', 900_000],
        ['30m', 1_800_000],
        ['1h', 3_600_000],
      ],
    );
    assert.deepEqual(pace.options, paceOptionsFrom(undefined));
    assert.equal(pace.minConfidence, 0.4);
    assert.equal(pace.recent, 6);
    assert.deepEqual(parseConfig({ pace: null }).pace, pace);
    assert.deepEqual(parseConfig({ pace: 'fast' }).pace, pace);
  });

  test('pace 配了：决策模型和 memory.decision 各是各的，档位按秒写', () => {
    const config = parseConfig({
      memory: { decision: { provider: 'cloudflare', model: 'clef-flash', accountId: 'acc', apiKey: 'cf-key' } },
      pace: {
        decision: { provider: 'typesafe', model: 'jev-latest', apiKey: 'jev-key' },
        options: [600, '1800', 7200],
        minConfidence: '0.6',
        recent: 0,
      },
    });
    assert.equal(config.pace.decision?.provider, 'typesafe');
    assert.equal(config.pace.decision?.apiKey, 'jev-key');
    assert.equal(config.memory.decision?.provider, 'cloudflare');
    assert.deepEqual(
      config.pace.options.map((option) => option.id),
      ['10m', '30m', '2h'],
    );
    assert.equal(config.pace.minConfidence, 0.6);
    assert.equal(config.pace.recent, 0);
    assert.equal(parseConfig({ pace: { decision: 'jev' } }).pace.decision, undefined);
  });

  test('pace 写错按缺省值：档位去掉不合法的、少于 60 的、重复的；剩下不到两档用缺省；数超出范围按缺省', () => {
    const fallback = parseConfig({}).pace.options;
    const trimmed = parseConfig({ pace: { options: [3600, 'x', 30, 900, 900, null, 3600] } }).pace.options;
    assert.deepEqual(
      trimmed.map((option) => option.ms),
      [900_000, 3_600_000],
    );
    assert.deepEqual(parseConfig({ pace: { options: [900] } }).pace.options, fallback);
    assert.deepEqual(parseConfig({ pace: { options: [10, 20] } }).pace.options, fallback);
    assert.deepEqual(parseConfig({ pace: { options: [] } }).pace.options, fallback);
    assert.deepEqual(parseConfig({ pace: { options: '300,900' } }).pace.options, fallback);
    assert.equal(parseConfig({ pace: { minConfidence: 2 } }).pace.minConfidence, 0.4);
    assert.equal(parseConfig({ pace: { minConfidence: 'x' } }).pace.minConfidence, 0.4);
    assert.equal(parseConfig({ pace: { recent: -1 } }).pace.recent, 6);
    assert.equal(parseConfig({ pace: { recent: 99 } }).pace.recent, 6);
    assert.equal(parseConfig({ pace: { recent: 2.5 } }).pace.recent, 6);
    assert.equal(parseConfig({ pace: { recent: 'x' } }).pace.recent, 6);
  });

  test('memory：缺省关着，六个主题，theta 0.6，衰减 0.5 / 0.55 / 7 次机会，画像 600，夜里 03:00；模型不配就没有', () => {
    const { memory } = parseConfig(FIRST);
    assert.deepEqual(memory, {
      enabled: false,
      topics: MEMORY_TOPICS,
      gate: { theta: 0.6 },
      decay: { d: 0.5, archiveAt: 0.55, minChances: 7 },
      core: { budgetTokens: 600 },
      consolidateAt: '03:00',
    });
    assert.deepEqual(Object.keys(MEMORY_TOPICS), ['owner', 'work', 'people', 'routine', 'taste', 'fix']);
    assert.equal(parseConfig({ memory: null }).memory.enabled, false);
    assert.equal(parseConfig({ memory: 'yes' }).memory.consolidateAt, '03:00');
  });

  test('memory 写错按缺省值：主题去掉空项，一项不剩用缺省；数超出范围、时间写错都按缺省', () => {
    const { memory } = parseConfig({
      memory: {
        enabled: 'true',
        topics: { owner: ' 主人 ', work: 3, people: '', ' ': '空名字' },
        gate: { theta: '1.5' },
        decay: { d: -1, archiveAt: '0.4', minChances: -2 },
        core: { budgetTokens: '800' },
        consolidateAt: '25:00',
        decision: 'clef',
        extraction: { provider: 'cloudflare', model: 'clairic', accountId: 'acc', apiKey: 'cf-key' },
      },
    });
    assert.equal(memory.enabled, true);
    assert.deepEqual(memory.topics, { owner: '主人', work: '3' });
    assert.equal(memory.gate.theta, 0.6);
    assert.deepEqual(memory.decay, { d: 0.5, archiveAt: 0.4, minChances: 7 });
    assert.equal(parseConfig({ memory: { decay: { minChances: '0' } } }).memory.decay.minChances, 0, '0 只看激活度');
    assert.equal(memory.core.budgetTokens, 800);
    assert.equal(memory.consolidateAt, '03:00');
    assert.equal(memory.decision, undefined);
    assert.deepEqual(memory.extraction, {
      provider: 'cloudflare',
      model: 'clairic',
      baseUrl: '',
      apiKey: 'cf-key',
      accountId: 'acc',
    });
    assert.deepEqual(parseConfig({ memory: { topics: { a: '' } } }).memory.topics, MEMORY_TOPICS);
    assert.equal(parseConfig({ memory: { consolidateAt: '4:30' } }).memory.consolidateAt, '4:30');
    assert.equal(parseConfig({ memory: { gate: { theta: '' } } }).memory.gate.theta, 0.6);
  });

  test('speech.model 和 referenceId 不去空白，语音缓存的文件名和旧代码一样', () => {
    const raw = { ...FIRST.speech, apiKey: ' fish-key ', referenceId: 'ref ' };
    const config = parseConfig({ ...FIRST, speech: raw });
    assert.equal(config.speech.referenceId, 'ref ');
    assert.equal(config.speech.apiKey, 'fish-key');
    // 旧代码的算法：sha256(`${model}\n${cue}\n${referenceId}\n${spokenText}`)，用的是配置里的原文
    const legacy = createHash('sha256')
      .update(`${raw.model}\n[happy]\n${raw.referenceId}\n[happy] 主人，我在这儿呢`)
      .digest('hex');
    assert.equal(cacheFile('/cache', config.speech, '主人，我在这儿呢', '[happy]'), join('/cache', `${legacy}.mp3`));
  });

  test('mcpServers 写得再怪也不挡启动，到连接时才逐台检查', () => {
    const servers = {
      odd: { url: 'http://localhost/mcp', type: 'streamable-http' },
      wrong: { transport: 'stdio', cmd: 'npx' },
      broken: 'npx some-server',
    };
    assert.deepEqual(parseConfig({ mcpServers: servers }).mcpServers, servers);
  });

  test('sandbox：缺省关闭、程序是 srt、没有 policy；写错按缺省；policy 可以是对象或路径', () => {
    assert.deepEqual(parseConfig(FIRST).sandbox, { enabled: false, command: ['srt'] });
    assert.deepEqual(parseConfig({ sandbox: null }).sandbox, { enabled: false, command: ['srt'] });
    assert.deepEqual(parseConfig({ sandbox: 'on' }).sandbox, { enabled: false, command: ['srt'] });
    assert.deepEqual(parseConfig({ sandbox: { enabled: 'yes', command: '  ', policy: 3 } }).sandbox, {
      enabled: false,
      command: ['srt'],
      policy: undefined,
    });
    assert.deepEqual(parseConfig({ sandbox: { enabled: 'true', command: [], policy: [] } }).sandbox, {
      enabled: true,
      command: ['srt'],
      policy: undefined,
    });
    assert.deepEqual(parseConfig({ sandbox: { command: ' /opt/srt ', policy: ' ./policy.json ' } }).sandbox, {
      enabled: false,
      command: ['/opt/srt'],
      policy: './policy.json',
    });
    const policy = { network: { allowedDomains: ['api.example.com'] }, filesystem: { allowWrite: [] } };
    assert.deepEqual(parseConfig({ sandbox: { enabled: true, command: ['srt', '--debug', 1, ''], policy } }).sandbox, {
      enabled: true,
      command: ['srt', '--debug', '1'],
      policy,
    });
  });

  test('驱动桌宠时语音和宠物地址必须填好；控制台舞台不要求语音', () => {
    assert.throws(() => assertDirectorReady(parseConfig(FIRST)), /FISH_API_KEY.*speech\.apiKey/);
    assert.throws(
      () => assertDirectorReady(parseConfig({ speech: { ...SPEECH, baseUrl: '' } })),
      /speech\.baseUrl 还空着/,
    );
    // 声音、模型空着就用缺省的
    assert.doesNotThrow(() =>
      assertDirectorReady(parseConfig({ speech: { ...SPEECH, model: '', referenceId: '   ' } })),
    );
    assert.throws(() => assertDirectorReady(parseConfig({ speech: SPEECH, pet: { baseUrl: '' } })), /pet 不完整/);
    assert.doesNotThrow(() => assertDirectorReady(parseConfig({ speech: SPEECH })));
    assert.doesNotThrow(() => assertDirectorReady(parseConfig({ ...FIRST, stage: 'console' })));
    assert.equal(speechReady(parseConfig(FIRST).speech), false);
    // 只在环境变量里配了密钥也算配好
    assert.doesNotThrow(() => assertDirectorReady(parseConfig(FIRST), { FISH_API_KEY: 'env-key' }));
    assert.equal(speechReady(parseConfig(FIRST).speech, { FISH_API_KEY: 'env-key' }), true);
    assert.equal(speechReady(parseConfig({ speech: SPEECH }).speech), true);
  });

  test('loadConfig：文件不在、JSON 坏了都给中文提示', () => {
    const dir = mkdtempSync(join(tmpdir(), 'yoyo-'));
    const file = join(dir, 'config.json');
    assert.throws(() => loadConfig(file), /找不到 .*config\.json，先把 config\.example\.json 复制成 config\.json/);
    writeFileSync(file, '{ "pet": ');
    assert.throws(() => loadConfig(file), /config\.json 不是合法的 JSON/);
    writeFileSync(file, JSON.stringify(LATER));
    assert.equal(loadConfig(file).listen.enabled, true);
  });
});
