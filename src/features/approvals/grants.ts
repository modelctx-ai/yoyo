/**
 * 「以后都行」：主人批准一件事时说同类的以后不用问，记一条，之后同类的直接做，随时能收回。
 * 「同类」有多宽由工具自己说（`ApprovalScope`）：读写文件按目录，命令按开头的程序，MCP 按哪台的哪个工具，改配置按哪一项。
 * 它只省掉问这一步：工作区、沙箱这些范围照旧查，答应过也做不了范围外的事。
 */
import type { Approval, ApprovalGrant, ApprovalScope } from '../../kernel/types.ts';
import type { Repos } from '../../ports/index.ts';
import { ApprovalError, decideApproval } from './approvals.ts';

type GrantRepos = Pick<Repos, 'approvals' | 'approvalGrants' | 'activity'>;

/** 按目录算的两种：答应了一个目录，里面的子目录也算。 */
const FOLDER_KINDS: readonly string[] = ['read:', 'write:'];

/** `folder` 是真实路径，`where` 是给人看的写法。改文件和写文件算一类：能整个换掉，就能改一段。 */
export function folderScope(kind: 'read' | 'write', folder: string, where: string): ApprovalScope {
  const inside = /^[!-~]/.test(where) ? ` ${where} ` : where;
  return { key: `${kind}:${folder}`, label: `${kind === 'read' ? '读' : '写和改'}${inside}里的` };
}

/** 能另外跑一段代码的程序：答应了开头等于什么都答应，只认一模一样的那一条。 */
const RUNNERS =
  /^(?:(?:ba|z|da|k|fi|c|tc)?sh|env|xargs|sudo|doas|exec|eval|source|command|builtin|nohup|time|timeout|nice|find|awk|python[\d.]*|node|deno|bun|npx|uvx|perl|ruby|php|lua|osascript|swift)$/;
/** 子命令差别很大的程序：连子命令一起算，答应 `git status` 不等于答应 `git push`。 */
const WITH_VERB = new Set(['git', 'gh', 'npm', 'pnpm', 'yarn', 'cargo', 'go', 'docker', 'brew', 'pip', 'uv', 'make']);
/** 带这些的不止一条命令，或者要先展开才知道跑什么。 */
const COMPOUND = /[;&|`$()<>\\\r\n]/;
const LABEL_MAX = 60;

/** 一条命令的同类：单条普通命令按开头的程序算，别的只认一模一样的。 */
export function commandScope(command: string): ApprovalScope {
  const text = command.trim();
  const [program = '', verb = ''] = text.split(/\s+/);
  if (!COMPOUND.test(text) && /^[\w.+-]+$/.test(program) && !RUNNERS.test(program)) {
    if (!WITH_VERB.has(program)) return { key: `bash:${program}`, label: `跑 ${program} 命令` };
    if (/^[a-z][a-z-]*$/.test(verb)) return { key: `bash:${program} ${verb}`, label: `跑 ${program} ${verb} 命令` };
  }
  const line = text.replace(/\s+/g, ' ');
  return { key: `bash=${text}`, label: `跑「${line.length > LABEL_MAX ? `${line.slice(0, LABEL_MAX)}…` : line}」` };
}

export function mcpScope(server: string, tool: string): ApprovalScope {
  return { key: `mcp:${JSON.stringify([server, tool])}`, label: `用 ${server} 的 ${tool} 工具` };
}

/** 答应过的 `granted` 管不管得着 `asked`。 */
export function covers(granted: string, asked: string): boolean {
  if (granted === asked) return true;
  return FOLDER_KINDS.some((kind) => granted.startsWith(kind)) && asked.startsWith(`${granted.replace(/\/$/, '')}/`);
}

export function isGranted(repos: Pick<Repos, 'approvalGrants'>, scope: ApprovalScope): boolean {
  return repos.approvalGrants.list().some((grant) => covers(grant.key, scope.key));
}

/** 批准这一条，同类的以后不再问；同类里已经在等的也一起批准。 */
export function approveAlways(
  repos: GrantRepos,
  id: number,
  now: Date,
  via: string,
): { readonly approval: Approval; readonly grant: ApprovalGrant } {
  const scope = repos.approvals.get(id)?.scope;
  if (scope === null) throw new ApprovalError(`批准请求 #${id} 只能批这一次`);
  const approval = decideApproval(repos, id, 'approved', now, via);
  const { key, label } = scope!;
  // 这条管得着的更窄的几条并进来：收回时一次收干净
  for (const old of repos.approvalGrants.list()) if (covers(key, old.key)) repos.approvalGrants.remove(old.id);
  const grant = repos.approvalGrants.add({ tool: approval.tool, key, label }, now.getTime());
  repos.activity.record({ type: 'approval-grant', tool: approval.tool, text: label, via });
  for (const item of repos.approvals.list({ states: ['pending'], limit: 200 })) {
    if (item.scope && covers(key, item.scope.key)) decideApproval(repos, item.id, 'approved', now, via);
  }
  return { approval, grant };
}

/** 收回：以后又先问。 */
export function revokeGrant(repos: Pick<Repos, 'approvalGrants' | 'activity'>, id: number, via: string): ApprovalGrant {
  const grant = repos.approvalGrants.list().find((item) => item.id === id);
  if (!grant || !repos.approvalGrants.remove(id)) throw new ApprovalError(`没有答应过的 #${id}`);
  repos.activity.record({ type: 'approval-revoke', tool: grant.tool, text: grant.label, via });
  return grant;
}

/** 删了一台 MCP 服务器，或者重新定了它的工具怎么给：以前答应过的不算了。`tool` 不给或是 `*` 就是整台。 */
export function forgetServerGrants(repos: Pick<Repos, 'approvalGrants'>, server: string, tool = '*'): void {
  for (const grant of repos.approvalGrants.list()) {
    if (!grant.key.startsWith('mcp:')) continue;
    const [name, which] = JSON.parse(grant.key.slice('mcp:'.length)) as [string, string];
    if (name === server && (tool === '*' || tool === which)) repos.approvalGrants.remove(grant.id);
  }
}
