import { homedir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

/** yoyo 读写的所有位置。测试时用 `YOYO_HOME`、`YOYO_CONFIG` 指到临时目录。 */
export interface Paths {
  /** 仓库根目录。 */
  readonly root: string;
  readonly configFile: string;
  /** 本地数据目录，缺省 `~/.yoyo`。 */
  readonly dataDir: string;
  readonly dbFile: string;
  readonly inboxFile: string;
  readonly pidFile: string;
  readonly speechCacheDir: string;
  readonly sfxDir: string;
  readonly modelsDir: string;
  readonly binDir: string;
  /** 按键助手。缺省第一次启动时从 `hotkeySource` 编译到 `bin/yoyo-hotkey`；`YOYO_HOTKEY` 指向编好的（安装包里带的）。 */
  readonly hotkeyBin: string;
  readonly hotkeySource: string;
  /** 边收边播的播放助手。缺省第一次用到时从 `playSource` 编译到 `bin/yoyo-play`；`YOYO_PLAY` 指向编好的。 */
  readonly playBin: string;
  readonly playSource: string;
  /** 从 yoyo.app 里跑时是这个 app 的位置（启动脚本给 `YOYO_APP`），别的时候是 null。 */
  readonly appBundle: string | null;
  /** yoyo.app 的外壳在跑时写下自己的进程号，更新时要等它退出。 */
  readonly appPidFile: string;
  /** 远程 MCP 服务器登录以后的令牌，封着的。 */
  readonly mcpLoginsFile: string;
  /** 封令牌的密钥，只在没有钥匙串的系统上用。 */
  readonly mcpLoginsKeyFile: string;
  /** 主人自己加的子 agent 类型，一个 `.md` 一种。 */
  readonly agentsDir: string;
  /** 主人放 Skill 的地方，一个带 `SKILL.md` 的目录一个。 */
  readonly skillsDir: string;
  /** 读写文件的工具缺省的工作区。 */
  readonly workspaceDir: string;
  /** 子任务交的文件，`<编号>/<文件名>`。 */
  readonly artifactsDir: string;
  /** 命令行的入口，agent 的 `yoyo` 工具用 Node 跑它。安装包里由启动脚本给 `YOYO_CLI`。 */
  readonly cliEntry: string;
}

export function resolvePaths(env: NodeJS.ProcessEnv = process.env): Paths {
  const root = fileURLToPath(new URL('../..', import.meta.url));
  const dataDir = env['YOYO_HOME'] || join(homedir(), '.yoyo');
  return {
    root,
    configFile: env['YOYO_CONFIG'] || join(root, 'config.json'),
    dataDir,
    dbFile: join(dataDir, 'yoyo.db'),
    inboxFile: join(dataDir, 'inbox.jsonl'),
    pidFile: join(dataDir, 'director.pid'),
    speechCacheDir: join(dataDir, 'speech-cache'),
    sfxDir: join(dataDir, 'sfx'),
    modelsDir: join(dataDir, 'models'),
    binDir: join(dataDir, 'bin'),
    hotkeyBin: env['YOYO_HOTKEY'] || join(dataDir, 'bin', 'yoyo-hotkey'),
    hotkeySource: join(root, 'src', 'adapters', 'platform', 'hotkey.swift'),
    playBin: env['YOYO_PLAY'] || join(dataDir, 'bin', 'yoyo-play'),
    playSource: join(root, 'src', 'adapters', 'voice', 'play.swift'),
    appBundle: env['YOYO_APP'] || null,
    appPidFile: join(dataDir, 'app.pid'),
    mcpLoginsFile: join(dataDir, 'mcp-logins.json'),
    mcpLoginsKeyFile: join(dataDir, 'mcp-logins.key'),
    agentsDir: join(dataDir, 'agents'),
    skillsDir: join(dataDir, 'skills'),
    artifactsDir: join(dataDir, 'artifacts'),
    workspaceDir: join(dataDir, 'workspace'),
    cliEntry: env['YOYO_CLI'] || join(root, 'src', 'cli', 'main.ts'),
  };
}
