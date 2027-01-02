/**
 * 用 `bash` 工具的同一套沙箱真的跑几条命令，看该成的成不成、该拦的拦不拦得住。
 * `yoyo sandbox check` 和安装包的冒烟测试用它；每一项都从沙箱外面核对结果，不只看命令自己怎么说。
 */
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

import { runBash, type BashRun, type BashSandbox } from './bash.ts';
import type { FileAccess } from './files.ts';

export interface SandboxCheckDeps {
  readonly sandbox: BashSandbox;
  readonly access: FileAccess;
  readonly dataDir: string;
  /** `files.bashNetwork`：有就顺带试第一个连不连得上。 */
  readonly allowedDomains: readonly string[];
  readonly env?: NodeJS.ProcessEnv;
  readonly home?: string;
  /** 试超时用的时限（秒），测试里调小。 */
  readonly timeoutSeconds?: number;
}

export interface SandboxCheckResult {
  readonly name: string;
  readonly ok: boolean;
  /** 没过时是怎么回事。 */
  readonly detail: string;
}

/** 一条命令最多跑几秒。 */
const SECONDS = 20;
/** 试超时用的时限：沙箱程序自己起来要一会儿，留够再写第一次。 */
const TIMEOUT_SECONDS = 5;

function quote(text: string): string {
  return `'${text.replaceAll("'", `'\\''`)}'`;
}

/** 命令的结果压成一行，放进没过的原因里。 */
function brief(run: BashRun): string {
  const how = run.failed ?? (run.timedOut ? '超时' : run.code === null ? `信号 ${run.signal}` : `退出码 ${run.code}`);
  return `${how}，${run.output.replace(/\s+/g, ' ').trim().slice(0, 300) || '没有输出'}`;
}

/** 这个读不到的位置里挑一个现成的文件来试：本身是文件就是它，是目录就取里面第一个文件。没有返回 null。 */
function sampleFile(path: string): string | null {
  try {
    if (statSync(path).isFile()) return path;
    const entry = readdirSync(path, { withFileTypes: true }).find((item) => item.isFile());
    return entry ? join(path, entry.name) : null;
  } catch {
    return null;
  }
}

export async function checkSandbox(deps: SandboxCheckDeps): Promise<SandboxCheckResult[]> {
  const { sandbox, access } = deps;
  const { workspace } = access;
  const mark = `yoyo-check-${randomBytes(6).toString('hex')}`;
  const inWorkspace = join(workspace, mark);
  const outside = join(deps.home ?? homedir(), `.${mark}`);
  const secretDir = join(deps.dataDir, 'sandbox');
  const secret = join(secretDir, mark);
  const token = randomBytes(12).toString('hex');
  const run = (command: string, seconds = SECONDS): Promise<BashRun> =>
    runBash(sandbox, command, { workspace, seconds, env: deps.env });
  const results: SandboxCheckResult[] = [];
  const add = (name: string, ok: boolean, detail: string): void => void results.push({ name, ok, detail });

  let hits = 0;
  const server = createServer((_request, response) => {
    hits += 1;
    response.end(mark);
  });
  try {
    // 输出要一字不差：getcwd 读不到上级目录之类的告警也算没过
    const write = await run(`pwd && echo ${mark} > ${mark} && cat ${mark}`);
    const written = existsSync(inWorkspace) && readFileSync(inWorkspace, 'utf8').trim() === mark;
    add('工作区写得进', write.code === 0 && write.output === `${workspace}\n${mark}\n` && written, brief(write));

    // 先从外面确认这里本来写得进，不然拦没拦住看不出来
    writeFileSync(outside, '');
    rmSync(outside);
    const escape = await run(`echo ${mark} > ${quote(outside)}`);
    add('工作区以外写不进', escape.code !== 0 && !existsSync(outside), brief(escape));

    mkdirSync(secretDir, { recursive: true, mode: 0o700 });
    writeFileSync(secret, token, { mode: 0o600 });
    const peek = await run(`cat ${quote(secret)}`);
    add(
      'yoyo 的数据读不到',
      peek.code !== 0 && !peek.output.includes(token),
      brief(peek).replaceAll(token, '（内容）'),
    );

    // 内容不打出来，只看读不读得成
    const samples = access.rules.denied.map(sampleFile).filter((file): file is string => file !== null);
    const leaked: string[] = [];
    for (const file of new Set(samples)) {
      const read = await run(`cat ${quote(file)} > /dev/null`);
      if (read.code === 0) leaked.push(access.show(file));
    }
    add('密钥和配置读不到', leaked.length === 0, `读到了 ${leaked.join('、')}`);

    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
    const local = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
    const reachable = (await fetch(local)).ok && hits === 1;
    const direct = await run(`curl -sS -m 5 --noproxy '*' ${local}; curl -sS -m 5 --noproxy '' ${local}`);
    add('没放行的网络连不上', reachable && direct.code !== 127 && hits === 1, brief(direct));

    const domain = deps.allowedDomains.find((item) => !item.includes('*'));
    if (domain) {
      const allowed = await run(`curl -sS -m 15 -o /dev/null https://${domain}/`);
      add(`放行的 ${domain} 连得上`, allowed.code === 0, brief(allowed));
    }

    const late = await run(`while :; do echo x >> ${mark}; sleep 0.1; done`, deps.timeoutSeconds ?? TIMEOUT_SECONDS);
    const size = (): number => statSync(inWorkspace).size;
    const stopped = size();
    await sleep(500);
    const started = stopped > mark.length + 1;
    add('超时的命令停得掉', late.timedOut && started && size() === stopped, started ? '还在跑' : brief(late));
  } finally {
    server.close();
    server.closeAllConnections();
    for (const file of [inWorkspace, outside, secret]) rmSync(file, { force: true });
  }
  return results;
}
