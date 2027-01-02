/**
 * MCP 工具的开关：写在 `mcpServers.<名字>.permissions`，键是服务器上的原名，`*` 管没单独写的。
 * `allow` 直接用，`ask` 每次先进「待批准」，`deny` 不给模型，`auto` 看服务器自己怎么说：说了只读的直接用，别的先问。
 * 都没写是 `allow`，和有这一项以前一样。
 */
import type { ToolDefinition, ToolOutput, ToolRegistry } from '@modelctx-ai/ctx';

import { ASK_NOTE } from './action.ts';

export type McpPermission = 'allow' | 'ask' | 'deny';

/** 一个工具按配置怎么给。认不出的值按 `ask`：宁可多问一句。 */
export function mcpPermission(server: unknown, tool: string, readOnly: boolean): McpPermission {
  const written = field(server, 'permissions');
  const value = field(written, tool) ?? field(written, '*') ?? 'allow';
  if (value === 'allow' || value === 'deny') return value;
  return value === 'auto' && readOnly ? 'allow' : 'ask';
}

function field(value: unknown, key: string): unknown {
  return typeof value === 'object' && value !== null && Object.hasOwn(value, key)
    ? (value as Record<string, unknown>)[key]
    : undefined;
}

/** hub 往里写工具的注册表，中间隔一层：`deny` 的不写，`ask` 的说明里加一句要批准。 */
export function gatedRegistry(registry: ToolRegistry, permissionOf: (tool: string) => McpPermission): ToolRegistry {
  const view: ToolRegistry = {
    get size() {
      return registry.size;
    },
    add(definition, options) {
      const gated = gatedDefinition(definition, permissionOf(definition.name));
      if (gated) registry.add(gated, options);
      return view;
    },
    remove: (name) => registry.remove(name),
    removeSource: (source) => registry.removeSource(source),
    has: (name) => registry.has(name),
    get: (name) => registry.get(name),
    list: () => registry.list(),
    select: (filter) => registry.select(filter),
  };
  return view;
}

export function gatedDefinition(definition: ToolDefinition, permission: McpPermission): ToolDefinition | null {
  if (permission === 'deny') return null;
  return permission === 'ask'
    ? { ...definition, description: `${definition.description ?? ''}${ASK_NOTE}` }
    : definition;
}

/** 参数摘要里每个值最多这么长：主人点开看得到全部。 */
const VALUE_MAX = 40;

/** 「待批准」里的一句：用哪台服务器的哪个工具，参数挑开头。 */
export function callSummary(server: string, tool: string, input: unknown): string {
  const head = `用 ${server} 的 ${tool}`;
  if (typeof input !== 'object' || input === null) return head;
  const parts = Object.entries(input).map(([key, value]) => {
    const text = (typeof value === 'string' ? value : JSON.stringify(value)).replace(/\s+/g, ' ');
    return `${key} ${text.length > VALUE_MAX ? `${text.slice(0, VALUE_MAX)}…` : text}`;
  });
  return parts.length > 0 ? `${head}：${parts.join('，')}` : head;
}

/** 工具的结果换成一段文字，写进批准请求。图片、文件只留类型。 */
export function outputText(output: ToolOutput): string {
  switch (output.type) {
    case 'text':
      return output.text;
    case 'json':
      return JSON.stringify(output.value);
    case 'content':
      return output.parts.map((part) => (part.type === 'text' ? part.text : `[${part.mediaType}]`)).join('\n');
    default:
      return `没做成：${output.message}`;
  }
}
