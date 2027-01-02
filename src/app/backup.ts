/**
 * 备份和换机：把对话、记忆、日程、配置和 yoyo 自己的几个目录打成一个 `.tar.gz`，在另一台上导回来。
 * 模型、语音缓存、日志这些能重新下载、重新合成的不带；密钥缺省不带，登录 MCP 服务器的令牌封在这台的钥匙串里，带不走。
 * 导回来时原来的不删，挪到一个目录里；中途出错就照原样放回去。
 */
import { execFileSync } from 'node:child_process';
import {
  chmodSync,
  constants,
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

import { z } from 'zod';

import { parseConfig } from './config.ts';
import { errorText } from './log.ts';
import type { Paths } from './paths.ts';
import { MASK, isObject, readRaw, secretName, type Json } from './settings.ts';
import { compareVersions } from './update.ts';

/** 备份里的样子变了、旧的 yoyo 认不得时加一。 */
const FORMAT = 1;
const MANIFEST = 'backup.json';
const DB = 'yoyo.db';
const CONFIG = 'config.json';
/** 整个带走的目录，都在数据目录里。 */
const FOLDERS = ['workspace', 'artifacts', 'agents', 'skills'] as const;
/** 只在这台上有用的：桌宠的令牌、管理页的地址。 */
const LOCAL_KEYS = ['channel-base', 'channel-token', 'web-url'];

const manifestSchema = z.object({
  format: z.number().int(),
  version: z.string().nullable(),
  at: z.string(),
  home: z.string(),
  dataDir: z.string(),
  logins: z.array(z.string()),
});

/** 打包和取出，测试时换成替身。 */
export interface Archiver {
  /** 把 `dir` 里的全部打进 `file`。 */
  pack(dir: string, file: string): void;
  unpack(file: string, dir: string): void;
}

export function createArchiver(): Archiver {
  // macOS 的 tar：不另存 `._` 文件；从 app 里跑没有语言环境，中文文件名要给一个才认
  const locale = process.platform === 'darwin' ? 'en_US.UTF-8' : 'C.UTF-8';
  const tar = (...args: string[]): void => {
    execFileSync('tar', args, {
      stdio: ['ignore', 'ignore', 'pipe'],
      env: { ...process.env, LC_ALL: locale, COPYFILE_DISABLE: '1' },
    });
  };
  return {
    pack: (dir, file) => tar('-czf', file, '-C', dir, '.'),
    unpack: (file, dir) => tar('-xzf', file, '-C', dir),
  };
}

export interface BackupSystem {
  readonly archiver: Archiver;
  readonly home?: string;
}

// ---- 配置里的密钥 ----

const SECRET_FLAG = /^--?[\w-]*(?:key|token|secret|passw)[\w-]*$/i;
const SECRET_PARAM = /[?&][\w-]*(?:key|token|secret|passw|auth)[\w-]*=|:\/\/[^/@]*@/i;

/**
 * 密钥换成码，别的原样。名字像密钥的都换；MCP 服务器的 `env`、`headers` 叫什么名字都可能是，整个换；
 * 命令参数里跟在 `--token` 后面的、网址里带着的也换。
 */
export function withoutSecrets(raw: Record<string, Json>): Record<string, Json> {
  const walk = (value: Json, key: string, hidden: boolean): Json => {
    if (typeof value === 'string') {
      return value !== '' && (hidden || secretName(key) || SECRET_PARAM.test(value)) ? MASK : value;
    }
    if (Array.isArray(value)) {
      return value.map((item, index) => {
        const before = value[index - 1];
        const [flag = '', given] = typeof item === 'string' ? item.split('=', 2) : [];
        if (given !== undefined && SECRET_FLAG.test(flag)) return MASK;
        return walk(item, key, hidden || (typeof before === 'string' && SECRET_FLAG.test(before)));
      });
    }
    return isObject(value) ? walkObject(value, hidden) : value;
  };
  const walkObject = (value: Record<string, Json>, hidden: boolean): Record<string, Json> =>
    Object.fromEntries(
      Object.entries(value).map(([key, item]) => [key, walk(item, key, hidden || key === 'env' || key === 'headers')]),
    );
  return walkObject(raw, false);
}

/** 参数按位置对：别的都一样才算同一条。 */
const same = (a: readonly Json[], b: Json | undefined): b is Json[] =>
  Array.isArray(b) &&
  a.length === b.length &&
  a.every((item, i) => item === MASK || JSON.stringify(item) === JSON.stringify(b[i]));

/** 码换成这台上同一位置的值；没有就空着，记进 `missing`。 */
export function fillSecrets(
  saved: Record<string, Json>,
  current: Record<string, Json>,
): { readonly config: Record<string, Json>; readonly missing: readonly string[] } {
  const missing: string[] = [];
  const walk = (value: Json, here: Json | undefined, path: string): Json => {
    if (value === MASK) {
      if (typeof here === 'string' && here !== '') return here;
      missing.push(path);
      return '';
    }
    if (Array.isArray(value)) {
      const known = same(value, here) ? here : undefined;
      return value.map((item, index) => walk(item, known?.[index], `${path}[${index}]`));
    }
    return isObject(value) ? walkObject(value, here, `${path}.`) : value;
  };
  const walkObject = (value: Record<string, Json>, here: Json | undefined, prefix: string): Record<string, Json> =>
    Object.fromEntries(
      Object.entries(value).map(([key, item]) => [
        key,
        walk(item, isObject(here) && Object.hasOwn(here, key) ? here[key] : undefined, `${prefix}${key}`),
      ]),
    );
  return { config: walkObject(saved, current, ''), missing };
}

// ---- 换了电脑，主目录的名字可能不一样 ----

type Move = readonly [from: string, to: string];

/** 一段文字里的旧目录换成新的；只认整段路径，`/Users/a` 不会碰到 `/Users/ab`。 */
function moved(text: string, moves: readonly Move[]): string {
  let result = text;
  for (const [from, to] of moves) {
    if (from === to) continue;
    const pattern = new RegExp(`(^|[=:,\\s"'])${from.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&')}(?=$|[/:,\\s"'])`, 'g');
    result = result.replace(pattern, (_all, before: string) => `${before}${to}`);
  }
  return result;
}

function movedJson(value: Json, moves: readonly Move[]): Json {
  if (typeof value === 'string') return moved(value, moves);
  if (Array.isArray(value)) return value.map((item) => movedJson(item, moves));
  if (!isObject(value)) return value;
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, movedJson(item, moves)]));
}

// ---- 存 ----

const two = (value: number): string => String(value).padStart(2, '0');

function stamp(now: Date): string {
  const day = `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}`;
  return `${day}-${two(now.getHours())}${two(now.getMinutes())}${two(now.getSeconds())}`;
}

/** 普通文件、目录和链接才带：管道、套接字拷不了。 */
const portable = (path: string): boolean => {
  const stat = lstatSync(path);
  return stat.isFile() || stat.isDirectory() || stat.isSymbolicLink();
};

function copyTree(from: string, to: string): void {
  cpSync(from, to, { recursive: true, verbatimSymlinks: true, mode: constants.COPYFILE_FICLONE, filter: portable });
}

/** Skill 常是链到别处的目录：换台电脑链接就断了，连着的内容一起带。 */
function copySkills(from: string, to: string): void {
  mkdirSync(to, { mode: 0o700 });
  for (const name of readdirSync(from)) {
    if (!existsSync(join(from, name))) continue;
    copyTree(realpathSync(join(from, name)), join(to, name));
  }
}

export interface SaveOptions extends BackupSystem {
  readonly paths: Paths;
  readonly db: DatabaseSync;
  readonly version: string | null;
  readonly now: Date;
  /** 存到哪：目录或文件名，缺省主目录。 */
  readonly out?: string | undefined;
  /** 密钥也带上。 */
  readonly keys: boolean;
}

export interface SavedBackup {
  readonly file: string;
  readonly size: number;
  /** 没带的密钥在配置里的哪一项。 */
  readonly hidden: readonly string[];
  /** 配置里指到数据目录外面的工作区和 Skill 目录：是主人自己的，不带。 */
  readonly outside: readonly string[];
}

export function saveBackup(options: SaveOptions): SavedBackup {
  const { paths, now } = options;
  const home = options.home ?? homedir();
  const name = `yoyo-备份-${stamp(now)}.tar.gz`;
  const given = options.out === undefined ? home : resolve(options.out);
  const file = existsSync(given) && statSync(given).isDirectory() ? join(given, name) : given;
  if (existsSync(file)) throw new Error(`${file} 已经有了，换个名字`);
  if (!existsSync(dirname(file))) throw new Error(`没有 ${dirname(file)} 这个目录`);

  const raw = existsSync(paths.configFile) ? readRaw(paths.configFile) : {};
  const masked = withoutSecrets(raw);
  const staging = mkdtempSync(join(paths.dataDir, '.backup-'));
  const partial = `${file}.${process.pid}.tmp`;
  try {
    const snapshot = join(staging, DB);
    options.db.prepare('VACUUM INTO ?').run(snapshot);
    chmodSync(snapshot, 0o600);
    const db = new DatabaseSync(snapshot);
    try {
      // 粘贴板里什么都可能有，桌宠的令牌只在这台上有用：不带，也不在文件里留下痕迹
      db.exec('PRAGMA secure_delete = ON; DELETE FROM clipboard;');
      const drop = db.prepare('DELETE FROM kv WHERE key = ?');
      for (const key of LOCAL_KEYS) drop.run(key);
    } finally {
      db.close();
    }
    for (const folder of FOLDERS) {
      const from = join(paths.dataDir, folder);
      const to = join(staging, folder);
      if (!existsSync(from)) mkdirSync(to, { mode: 0o700 });
      else if (folder === 'skills') copySkills(from, to);
      else copyTree(realpathSync(from), to);
    }
    if (existsSync(paths.configFile)) {
      writeFileSync(join(staging, CONFIG), `${JSON.stringify(options.keys ? raw : masked, null, 2)}\n`, {
        mode: 0o600,
      });
    }
    const manifest: z.infer<typeof manifestSchema> = {
      format: FORMAT,
      version: options.version,
      at: now.toISOString(),
      home,
      dataDir: paths.dataDir,
      logins: loginNames(paths.mcpLoginsFile),
    };
    writeFileSync(join(staging, MANIFEST), `${JSON.stringify(manifest, null, 2)}\n`, { mode: 0o600 });
    // 先占好位置：里面是对话，一开始就只给自己读
    writeFileSync(partial, '', { mode: 0o600 });
    options.archiver.pack(staging, partial);
    renameSync(partial, file);
  } finally {
    rmSync(staging, { recursive: true, force: true });
    rmSync(partial, { force: true });
  }
  const { files, skills } = parseConfig(raw);
  return {
    file,
    size: statSync(file).size,
    hidden: options.keys ? [] : fillSecrets(masked, {}).missing,
    outside: [files.workspace, ...skills.dirs].filter((path) => {
      const real = resolve(home, path.trim().replace(/^~(?=$|\/)/, home));
      return path.trim() !== '' && !real.startsWith(`${paths.dataDir}/`) && existsSync(real);
    }),
  };
}

/** 登录过哪几台 MCP 服务器：只要名字，令牌封着。 */
function loginNames(file: string): string[] {
  try {
    const entries: unknown = JSON.parse(readFileSync(file, 'utf8'));
    return typeof entries === 'object' && entries !== null ? Object.keys(entries) : [];
  } catch {
    return [];
  }
}

// ---- 导回来 ----

export interface RestoreOptions extends BackupSystem {
  readonly paths: Paths;
  readonly file: string;
  readonly version: string | null;
  readonly now: Date;
}

export interface RestoredBackup {
  readonly at: Date;
  /** 原来的东西挪到了哪；本来就空的是 null。 */
  readonly kept: string | null;
  /** 备份里没有、这台上也没有的密钥。 */
  readonly missing: readonly string[];
  /** 要重新登录的 MCP 服务器。 */
  readonly logins: readonly string[];
}

/** 取出来的东西对不对；不对就什么都不动。 */
function checkBackup(staging: string, version: string | null): z.infer<typeof manifestSchema> {
  const bad = new Error('这不是 yoyo 的备份，或者坏了');
  let parsed;
  try {
    parsed = manifestSchema.safeParse(JSON.parse(readFileSync(join(staging, MANIFEST), 'utf8')));
  } catch {
    throw bad;
  }
  if (!parsed.success) throw bad;
  const manifest = parsed.data;
  const newer = manifest.version !== null && version !== null && compareVersions(manifest.version, version) > 0;
  if (manifest.format > FORMAT || newer) {
    throw new Error(`这份是更新的 yoyo${manifest.version ? `（${manifest.version}）` : ''}存的，先把这里更新了再导`);
  }
  const isFile = (name: string): boolean =>
    lstatSync(join(staging, name), { throwIfNoEntry: false })?.isFile() ?? false;
  const isFolder = (name: string): boolean =>
    lstatSync(join(staging, name), { throwIfNoEntry: false })?.isDirectory() ?? false;
  if (!isFile(DB) || !FOLDERS.every(isFolder) || (existsSync(join(staging, CONFIG)) && !isFile(CONFIG))) throw bad;
  return manifest;
}

/** 库完不完整；答应过「以后都行」的目录按真实路径记，跟着换。 */
function adoptDatabase(file: string, moves: readonly Move[]): void {
  const db = new DatabaseSync(file);
  try {
    const check = db.prepare('PRAGMA quick_check').get();
    if (check?.['quick_check'] !== 'ok') throw new Error('库坏了');
    const grants = db.prepare(
      "SELECT id, scope FROM approval_grants WHERE scope GLOB 'read:*' OR scope GLOB 'write:*'",
    );
    const update = db.prepare('UPDATE OR REPLACE approval_grants SET scope = ? WHERE id = ?');
    for (const { id, scope } of grants.all()) update.run(moved(String(scope), moves), id!);
  } catch (error) {
    throw new Error(`这份备份里的库读不了：${errorText(error)}`, { cause: error });
  } finally {
    db.close();
  }
}

export function restoreBackup(options: RestoreOptions): RestoredBackup {
  const { paths } = options;
  const file = resolve(options.file);
  if (!existsSync(file)) throw new Error(`没有 ${options.file} 这个文件`);
  const home = options.home ?? homedir();
  mkdirSync(paths.dataDir, { recursive: true, mode: 0o700 });
  const staging = mkdtempSync(join(paths.dataDir, '.restore-'));
  const kept = join(paths.dataDir, `before-restore-${stamp(options.now)}`);
  try {
    try {
      options.archiver.unpack(file, staging);
    } catch (error) {
      throw new Error('取不出来：这不是 yoyo 的备份，或者坏了', { cause: error });
    }
    const manifest = checkBackup(staging, options.version);
    const moves: readonly Move[] = [
      [manifest.dataDir, paths.dataDir],
      [manifest.home, home],
    ];
    adoptDatabase(join(staging, DB), moves);
    let missing: readonly string[] = [];
    if (existsSync(join(staging, CONFIG))) {
      const filled = fillSecrets(
        movedJson(readRaw(join(staging, CONFIG)), moves) as Record<string, Json>,
        existsSync(paths.configFile) ? readRaw(paths.configFile) : {},
      );
      parseConfig(filled.config);
      missing = filled.missing;
      writeFileSync(join(staging, CONFIG), `${JSON.stringify(filled.config, null, 2)}\n`);
      chmodSync(join(staging, CONFIG), 0o600);
    }
    swapIn(staging, kept, paths);
    const here = loginNames(paths.mcpLoginsFile);
    return {
      at: new Date(manifest.at),
      kept: existsSync(kept) ? kept : null,
      missing,
      logins: manifest.logins.filter((name) => !here.includes(name)),
    };
  } finally {
    rmSync(staging, { recursive: true, force: true });
  }
}

/** 原来的挪走、新的放进来，都是改名；有一步不成就全部退回去。 */
function swapIn(staging: string, kept: string, paths: Paths): void {
  const done: (readonly [from: string, to: string])[] = [];
  const move = (from: string, to: string): void => {
    renameSync(from, to);
    done.push([from, to]);
  };
  const targetOf = (name: string): string => (name === CONFIG ? paths.configFile : join(paths.dataDir, name));
  mkdirSync(kept, { mode: 0o700 });
  try {
    const coming = [DB, ...FOLDERS, CONFIG].filter((name) => existsSync(join(staging, name)));
    // 库的两个附属文件跟着旧库走，留下来会串到新库里
    for (const name of [...coming, `${DB}-wal`, `${DB}-shm`]) {
      if (lstatSync(targetOf(name), { throwIfNoEntry: false })) move(targetOf(name), join(kept, basename(name)));
    }
    for (const name of coming) move(join(staging, name), targetOf(name));
  } catch (error) {
    for (const [from, to] of done.toReversed()) renameSync(to, from);
    throw new Error(`没导成，原来的都放回去了：${errorText(error)}`, { cause: error });
  } finally {
    if (readdirSync(kept).length === 0) rmSync(kept, { recursive: true });
  }
}
