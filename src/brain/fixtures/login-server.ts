/** 要登录的假 MCP 服务器，授权服务器也在它上面，只听本机，跑在测试进程里。 */
import { createHash, randomUUID } from 'node:crypto';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';

import { createFunctionExecutor } from '@modelctx-ai/ctx';
import { createMcpHttpHandler, createMcpServer } from '@modelctx-ai/ctx-mcp';

async function bodyOf(request: IncomingMessage): Promise<string> {
  let text = '';
  for await (const chunk of request) text += String(chunk);
  return text;
}

function json(response: ServerResponse, status: number, value: unknown, headers: Record<string, string> = {}): void {
  response.writeHead(status, { 'content-type': 'application/json', ...headers });
  response.end(JSON.stringify(value));
}

/** `register: false` 是不让客户端自己登记。`broken` 让换令牌时回一段不是 JSON 的原文，里面有「密钥」。 */
export async function startLoginServer(options: { readonly register?: boolean; readonly broken?: boolean } = {}) {
  const executor = createFunctionExecutor();
  executor.register({ name: 'search', description: '搜笔记', inputSchema: { type: 'object' } }, () => ({
    type: 'text',
    text: '找到一条',
  }));
  const mcp = createMcpHttpHandler(createMcpServer({ executors: [executor], context: { session: 's' } }));
  const access = new Set<string>();
  const refresh = new Set<string>();
  const codes = new Map<string, string>();
  const handle = async (request: IncomingMessage, response: ServerResponse): Promise<void> => {
    const { pathname } = new URL(request.url ?? '/', origin);
    if (pathname === '/mcp') {
      const token = /^Bearer (.*)$/.exec(request.headers.authorization ?? '')?.[1];
      if (token && access.has(token)) return mcp(request, response);
      const challenge = `Bearer resource_metadata="${origin}/where"`;
      return json(response, 401, {}, { 'www-authenticate': challenge });
    }
    if (pathname === '/where')
      return json(response, 200, { resource: `${origin}/mcp`, authorization_servers: [origin] });
    if (pathname === '/.well-known/oauth-authorization-server') {
      return json(response, 200, {
        issuer: origin,
        authorization_endpoint: `${origin}/authorize`,
        token_endpoint: `${origin}/token`,
        ...(options.register === false ? {} : { registration_endpoint: `${origin}/register` }),
        response_types_supported: ['code'],
        code_challenge_methods_supported: ['S256'],
      });
    }
    if (pathname === '/register') {
      return json(response, 201, { ...(JSON.parse(await bodyOf(request)) as object), client_id: randomUUID() });
    }
    if (pathname === '/token') {
      const form = new URLSearchParams(await bodyOf(request));
      if (options.broken) {
        response.writeHead(500).end('oops secret-token');
        return undefined;
      }
      const proof = createHash('sha256')
        .update(form.get('code_verifier') ?? '')
        .digest('base64url');
      const good =
        form.get('grant_type') === 'refresh_token'
          ? refresh.delete(form.get('refresh_token') ?? '')
          : codes.get(form.get('code') ?? '') === proof;
      if (!good) return json(response, 400, { error: 'invalid_grant' });
      const [token, next] = [`access-${randomUUID()}`, `refresh-${randomUUID()}`];
      access.add(token);
      refresh.add(next);
      return json(response, 200, { access_token: token, refresh_token: next, token_type: 'Bearer' });
    }
    return json(response, 404, {});
  };
  const server = createServer((request, response) => void handle(request, response));
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return {
    url: `${origin}/mcp`,
    /** 主人在授权页上点了同意：返回浏览器会跳去的地址。 */
    approve(page: URL): URL {
      const code = randomUUID();
      codes.set(code, page.searchParams.get('code_challenge') ?? '');
      const back = new URL(page.searchParams.get('redirect_uri') ?? '');
      back.searchParams.set('code', code);
      back.searchParams.set('state', page.searchParams.get('state') ?? '');
      return back;
    },
    /** 访问令牌都过期；`all` 连刷新令牌也作废。 */
    expire(all = false): void {
      access.clear();
      if (all) refresh.clear();
    },
    close: () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections();
      }),
  };
}
