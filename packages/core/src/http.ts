// SPDX-License-Identifier: AGPL-3.0-or-later
// HTTP API without a framework: a small router, JSON in and out, and static files for the web UI.

import { createServer as createHttpServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { extname, join, normalize, resolve, sep } from 'node:path';
import type { Platform, Route, RouteContext } from './platform.ts';
import type { Row } from './schema.ts';
import type { Subject } from './access/compile.ts';
import { ServryError, ForbiddenError, NotFoundError, UnauthorizedError, ValidationError } from './errors.ts';
import { tracer, type Span } from './otel/trace.ts';
import { log } from './otel/log.ts';
import { looksLikeJwt } from './auth/jwt.ts';
import { subjectForJwt, type OidcProvider } from './auth/oidc.ts';
import { listWork, parseWorkView } from './work.ts';
import { explainRecordAccess } from './access/explain-request.ts';
import { mcpRoute } from './mcp.ts';
import { attachmentRoutes } from './attachments/routes.ts';
import type { AttachmentsConfig } from './attachments/store.ts';

export interface ServerOptions {
  /** Development mode: sign in with the x-servry-user header (use locally only!). */
  dev?: boolean;
  /** Folder with the static web UI. */
  webRoot?: string;
  /** Maximum size of a request body in bytes. */
  maxBody?: number;
  /** Sign-in through OpenID Connect: web sessions and bearer JWTs (see auth/oidc.ts). */
  oidc?: OidcProvider | null;
  /** Where attachment contents are stored (see attachments/store.ts); without it, uploads and downloads answer 503. */
  attachments?: AttachmentsConfig | null;
}

interface CompiledRoute extends Route {
  regex: RegExp;
  keys: string[];
}

function compile(route: Route): CompiledRoute {
  const keys: string[] = [];
  const pattern = route.path
    .split('/')
    .map((part) => {
      if (part.startsWith(':')) {
        keys.push(part.slice(1));
        return '([^/]+)';
      }
      return part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    })
    .join('/');
  return { ...route, regex: new RegExp(`^${pattern}/?$`), keys };
}

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
};

const SECURITY_HEADERS: Record<string, string> = {
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
  'x-frame-options': 'DENY',
  'content-security-policy':
    "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
};

function send(res: ServerResponse, status: number, body: unknown, extra: Record<string, string> = {}): void {
  if (res.headersSent) return;
  const headers: Record<string, string> = { ...SECURITY_HEADERS, 'cache-control': 'no-store', ...extra };
  if (status === 204 || body === undefined) {
    res.writeHead(status === 200 && body === undefined ? 204 : status, headers);
    res.end();
    return;
  }
  headers['content-type'] = 'application/json; charset=utf-8';
  res.writeHead(status, headers);
  res.end(JSON.stringify(body));
}

/**
 * Sends a JSON response with the same security headers as the rest of the API. For modules that set their own
 * status codes or headers, such as the TM Forum Open APIs (X-Total-Count, X-Result-Count).
 */
export function sendJson(res: ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}): void {
  send(res, status, body, headers);
}

async function readBody(req: IncomingMessage, max: number, raw = false): Promise<unknown> {
  if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'DELETE') return undefined;
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > max) throw new ServryError(413, 'Request is too large');
    chunks.push(chunk as Buffer);
  }
  if (raw) return Buffer.concat(chunks);
  if (!size) return undefined;
  const text = Buffer.concat(chunks).toString('utf8');
  try {
    return JSON.parse(text);
  } catch {
    throw new ValidationError('Invalid JSON in the request');
  }
}

/** True when the browser says the request comes from this site (Sec-Fetch-Site, or else Origin against Host). */
function sameOrigin(req: IncomingMessage): boolean {
  const site = req.headers['sec-fetch-site'];
  if (typeof site === 'string') return site === 'same-origin';
  const origin = req.headers.origin;
  if (typeof origin !== 'string') return false;
  try {
    return new URL(origin).host === req.headers.host;
  } catch {
    return false;
  }
}

/** Versions in an If-Match header (RFC 9110), or undefined when there is no condition: no header, or `*`. */
function ifMatch(req: IncomingMessage): string[] | undefined {
  const header = req.headers['if-match']?.trim();
  if (header === undefined || header === '*') return undefined;
  if (!/^(?:W\/)?"[^"]*"(?:\s*,\s*(?:W\/)?"[^"]*")*$/.test(header)) throw new ValidationError('If-Match must hold an ETag in double quotes');
  // Servry sends strong ETags only. A proxy that compresses the response makes them weak (W/) without changing the
  // value, so a weak one is accepted; otherwise saving behind such a proxy would always fail.
  return [...header.matchAll(/"([^"]*)"/g)].map((m) => m[1]);
}

/** Sends a record with its ETag. A record the user can no longer read after a change has only an id, and no ETag. */
function sendRecord(res: ServerResponse, platform: Platform, table: string, status: number, row: Row): void {
  send(res, status, row, row._access ? { etag: `"${platform.records.version(table, row)}"` } : {});
}

const isAdmin = (s: Subject): boolean => s.roles.includes('admin');

const METHODS = new Set(['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS']);
/** Known methods according to the OpenTelemetry HTTP semantics; others become '_OTHER'. */
const SEMCONV_METHODS = new Set(['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS', 'CONNECT', 'TRACE']);

function coreRoutes(opts: ServerOptions): Route[] {
  const routes: Route[] = [
    {
      method: 'GET',
      path: '/api/health',
      auth: 'none',
      handler: () => ({ ok: true }),
    },
    {
      method: 'GET',
      path: '/api/auth/config',
      auth: 'none',
      // What the sign-in page offers. Says nothing about users or the provider beyond its display name.
      handler: () => ({ oidc: opts.oidc ? { name: opts.oidc.config.displayName, login: '/api/auth/oidc/login' } : null }),
    },
    ...(opts.oidc ? opts.oidc.routes() : []),
    {
      method: 'GET',
      path: '/api/me',
      handler: async ({ subject, platform }) => ({
        subject: { id: subject!.id, name: subject!.name, roles: subject!.roles, groups: subject!.groups, attrs: subject!.attrs },
        user: await platform.records.get(subject!, 'user', subject!.id),
      }),
    },
    {
      method: 'GET',
      path: '/api/meta',
      handler: async ({ subject, platform }) => {
        const tables: Record<string, unknown> = {};
        for (const t of platform.schema.all()) {
          const access = await platform.access.tableAccess(subject!, t.name);
          if (!access) continue;
          tables[t.name] = {
            name: t.name,
            label: t.label,
            module: t.module,
            display: t.display ?? null,
            search: t.search ?? (t.display ? [t.display] : []),
            fields: t.fields
              .filter((f) => !f.secret)
              .map((f) => ({ name: f.name, type: f.type, label: f.label ?? f.name, required: !!f.required, ref: f.ref ?? null, choices: f.choices ?? null, system: !!f.system })),
            computed: (t.computed ?? []).map((c) => ({ name: c.name, type: c.type, label: c.label ?? c.name })),
            task: t.task ?? null,
            ...access,
          };
        }
        return {
          modules: platform.modules.map((m) => ({
            name: m.name,
            label: m.label,
            version: m.version,
            description: m.description ?? '',
            summary: m.summary ?? '',
            docs: m.docs ?? null,
            dependsOn: m.dependsOn ?? [],
            web: m.web ? `/modules/${m.name}/index.js` : null,
          })),
          tables,
        };
      },
    },
    {
      method: 'GET',
      path: '/api/t/:table',
      handler: ({ subject, platform, params, query }) => {
        let filter: unknown;
        const raw = query.get('filter');
        if (raw) {
          try {
            filter = JSON.parse(raw);
          } catch {
            throw new ValidationError('filter must be valid JSON');
          }
        }
        const order = query.get('order');
        return platform.records.list(subject!, params.table, {
          filter,
          sort: query.get('sort') ?? undefined,
          order: order === 'asc' || order === 'desc' ? order : undefined,
          limit: query.has('limit') ? Number(query.get('limit')) : undefined,
          offset: query.has('offset') ? Number(query.get('offset')) : undefined,
          q: query.get('q') ?? undefined,
        });
      },
    },
    {
      method: 'POST',
      path: '/api/t/:table',
      handler: async ({ subject, platform, params, body, res }) => {
        const row = await platform.records.create(subject!, params.table, body);
        sendRecord(res, platform, params.table, 201, row);
      },
    },
    {
      method: 'GET',
      path: '/api/t/:table/:id',
      handler: async ({ subject, platform, params, res }) =>
        sendRecord(res, platform, params.table, 200, await platform.records.get(subject!, params.table, params.id)),
    },
    {
      method: 'PATCH',
      path: '/api/t/:table/:id',
      // With If-Match, the change is saved only when nobody changed the record since that ETag; otherwise 412.
      handler: async ({ subject, platform, params, body, req, res }) =>
        sendRecord(res, platform, params.table, 200, await platform.records.update(subject!, params.table, params.id, body, { ifVersion: ifMatch(req) })),
    },
    {
      method: 'DELETE',
      path: '/api/t/:table/:id',
      handler: async ({ subject, platform, params, res }) => {
        await platform.records.delete(subject!, params.table, params.id);
        send(res, 204, undefined);
      },
    },
    {
      method: 'GET',
      path: '/api/work',
      // "My work" and group queues across all tables with work items (work.ts), sorted by deadline.
      handler: ({ subject, platform, query }) => {
        const order = query.get('order');
        return listWork(platform, subject!, {
          view: parseWorkView(query.get('view')),
          order: order === 'desc' ? 'desc' : 'asc',
          limit: query.has('limit') ? Number(query.get('limit')) : undefined,
          offset: query.has('offset') ? Number(query.get('offset')) : undefined,
        });
      },
    },
    {
      method: 'GET',
      path: '/api/t/:table/:id/timeline',
      handler: ({ subject, platform, params }) => platform.records.timeline(subject!, params.table, params.id),
    },
    {
      method: 'GET',
      path: '/api/access/explain',
      handler: ({ subject, platform, query }) =>
        explainRecordAccess(platform, subject!, query.get('table') ?? '', query.get('id') ?? '', query.get('action') ?? 'read', query.get('user')),
    },
    {
      method: 'GET',
      path: '/api/access/policies',
      handler: ({ subject, platform }) =>
        platform.access.policies
          .filter((p) => isAdmin(subject!) || platform.access.roleMatch(p, subject!))
          .map((p) => ({
            id: p.id,
            description: p.description,
            module: p.module,
            table: p.table,
            actions: p.actions,
            effect: p.effect,
            roles: p.roles,
            exceptRoles: p.exceptRoles,
            when: p.whenInput ?? null,
            check: p.checkInput ?? null,
            fields: p.fields,
          })),
    },
    {
      method: 'POST',
      path: '/api/users/:id/token',
      handler: async ({ subject, platform, params }) => {
        if (!isAdmin(subject!)) throw new ForbiddenError('Only administrators can issue tokens');
        const user = await platform.records.load('user', params.id);
        if (!user || user.id === 'system') throw new NotFoundError();
        return { token: await platform.issueToken(params.id), note: 'Store this token: it is shown only once.' };
      },
    },
  ];
  // MCP server for AI agents (mcp.ts): same sign-in and permissions as the REST API.
  routes.push(mcpRoute());
  // Attachments on any record (attachments/routes.ts): access follows the parent record.
  routes.push(...attachmentRoutes(opts.attachments));
  if (opts.dev) {
    routes.push({
      method: 'GET',
      path: '/api/dev/users',
      auth: 'none',
      handler: async ({ platform }) =>
        (await platform.store.all(`SELECT "id", "name", "kind", "roles" FROM "user" WHERE "kind" <> 'system' AND "active" = 1 ORDER BY "kind" DESC, "name"`))
          .map((u) => ({ id: u.id, name: u.name, kind: u.kind, roles: JSON.parse(String(u.roles ?? '[]')) })),
    });
  }
  return routes;
}

export function createHandler(platform: Platform, opts: ServerOptions = {}) {
  const routes = [...coreRoutes(opts), ...platform.modules.flatMap((m) => m.routes ?? [])].map(compile);
  const webRoot = opts.webRoot ? resolve(opts.webRoot) : null;
  const maxBody = opts.maxBody ?? 1_000_000;
  // The 'route' label is the route pattern (e.g. /api/t/:table/:id), not the path: this keeps the number of series small.
  const requests = platform.metrics.counter('servry_http_requests_total', 'HTTP requests by method, route and status', ['method', 'route', 'status']);
  const duration = platform.metrics.histogram('servry_http_request_duration_seconds', 'Duration of HTTP requests in seconds', ['method', 'route']);

  const oidc = opts.oidc ?? null;
  const authenticate = async (req: IncomingMessage): Promise<Subject | null> => {
    const auth = req.headers.authorization;
    if (auth?.startsWith('Bearer ')) {
      const token = auth.slice(7).trim();
      // A JWT from the OIDC provider (only with SERVRY_OIDC_AUDIENCE), otherwise a Servry API token.
      const s = (oidc && looksLikeJwt(token) ? await subjectForJwt(platform, oidc, token) : null) ?? (await platform.subjectForToken(token));
      if (!s) throw new UnauthorizedError('Invalid or expired token');
      return s;
    }
    const sessionUser = oidc?.sessionUser(req);
    if (sessionUser) {
      // A cookie travels with every request the browser makes, so a change must come from Servry's own pages.
      if (req.method !== 'GET' && req.method !== 'HEAD' && !sameOrigin(req)) throw new ForbiddenError('Cross-site request refused');
      return platform.subjectFor(sessionUser);
    }
    const devUser = req.headers['x-servry-user'];
    if (opts.dev && typeof devUser === 'string' && devUser) {
      const s = await platform.subjectFor(devUser);
      if (!s) throw new UnauthorizedError('Unknown or inactive user');
      return s;
    }
    return null;
  };

  // The web parts of the loaded modules, served at /modules/<name>/ (only when the web UI is served at all).
  const moduleWeb = new Map(platform.modules.filter((m) => m.web).map((m) => [m.name, resolve(m.web!.dir)]));

  const serveStatic = async (url: URL, res: ServerResponse): Promise<void> => {
    if (!webRoot) return send(res, 404, { error: 'Not found' });
    let rel: string;
    try {
      rel = decodeURIComponent(url.pathname);
    } catch {
      return send(res, 400, { error: 'Invalid path' });
    }
    if (rel.includes('\0')) return send(res, 400, { error: 'Invalid path' });
    let root = webRoot;
    let spa = true;
    const mod = /^\/modules\/([a-z0-9-]+)(\/.*)?$/.exec(rel);
    if (mod) {
      const dir = moduleWeb.get(mod[1]!);
      if (!dir) return send(res, 404, { error: 'Not found' });
      root = dir;
      rel = mod[2] ?? '/';
      spa = false;
    }
    let file = resolve(join(root, normalize(rel)));
    if (file !== root && !file.startsWith(root + sep)) return send(res, 403, { error: 'Access denied' });
    let info = await stat(file).catch(() => null);
    if (info?.isDirectory()) {
      file = join(file, 'index.html');
      info = await stat(file).catch(() => null);
    }
    if (!info?.isFile()) {
      if (!spa || extname(rel)) return send(res, 404, { error: 'Not found' });
      file = join(webRoot, 'index.html');
    }
    const content = await readFile(file).catch(() => null);
    if (!content) return send(res, 404, { error: 'Not found' });
    res.writeHead(200, {
      ...SECURITY_HEADERS,
      'content-type': MIME[extname(file)] ?? 'application/octet-stream',
      'cache-control': 'no-cache',
    });
    res.end(content);
  };

  return async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    const started = process.hrtime.bigint();
    const state = { route: 'unmatched' };
    // One SERVER span per request (OTel HTTP semantics). A traceparent from the caller continues its trace.
    const rawMethod = req.method ?? '';
    const spanMethod = SEMCONV_METHODS.has(rawMethod) ? rawMethod : '_OTHER';
    const span = tracer.startSpan(spanMethod === '_OTHER' ? 'HTTP' : spanMethod, {
      kind: 'server',
      parent: tracer.extract(req.headers) ?? null,
      attributes: {
        'http.request.method': spanMethod,
        'http.request.method_original': spanMethod === '_OTHER' ? rawMethod : undefined,
        'url.path': (req.url ?? '/').split('?')[0],
        'url.scheme': 'http',
        'network.protocol.version': req.httpVersion,
        'user_agent.original': req.headers['user-agent'],
      },
    });
    res.once('close', () => {
      const method = METHODS.has(rawMethod) ? rawMethod : 'OTHER';
      requests.inc({ method, route: state.route, status: String(res.statusCode) });
      duration.observe(Number(process.hrtime.bigint() - started) / 1e9, { method, route: state.route });
      span.setAttribute('http.response.status_code', res.statusCode);
      if (state.route !== 'unmatched' && state.route !== 'static') {
        span.setAttribute('http.route', state.route);
        if (spanMethod !== '_OTHER') span.updateName(`${spanMethod} ${state.route}`);
      }
      if (res.statusCode >= 500) {
        span.setAttribute('error.type', String(res.statusCode));
        span.setStatus('error');
      } else if (!res.writableFinished) {
        span.setAttribute('error.type', 'aborted');
      }
      span.end();
    });
    await tracer.withSpan(span, () => handle(req, res, state, span));
  };

  async function handle(req: IncomingMessage, res: ServerResponse, state: { route: string }, span: Span): Promise<void> {
    let matched: CompiledRoute | undefined;
    const fail = (status: number, message: string, details?: unknown) =>
      send(res, status, matched?.formatError ? matched.formatError(status, message, details) : { error: message, details });
    try {
      const url = new URL(req.url ?? '/', 'http://localhost');
      // /api/ is the Servry REST API; /tmf-api/ holds the TM Forum Open APIs that modules add (see packages/tmf-api).
      // /scim/v2/ is SCIM 2.0 provisioning for users and groups (see scim.ts); /mcp is the MCP server (see mcp.ts).
      if (!url.pathname.startsWith('/api/') && !url.pathname.startsWith('/tmf-api/') && !url.pathname.startsWith('/scim/') && url.pathname !== '/mcp') {
        state.route = 'static';
        if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, { error: 'Method not allowed' });
        return await serveStatic(url, res);
      }
      let pathMatched = false;
      for (const route of routes) {
        const m = route.regex.exec(url.pathname);
        if (!m) continue;
        if (!pathMatched) state.route = route.path;
        pathMatched = true;
        if (route.method !== req.method) continue;
        state.route = route.path;
        matched = route;
        const params: Record<string, string> = {};
        route.keys.forEach((k, i) => (params[k] = decodeURIComponent(m[i + 1])));
        let subject: Subject | null;
        if (route.auth === 'none') {
          // Open routes (e.g. a webhook with its own token) check for themselves; an unknown token is not an error here.
          try {
            subject = await authenticate(req);
          } catch {
            subject = null;
          }
        } else {
          subject = await authenticate(req);
          if (!subject) throw new UnauthorizedError();
        }
        const body = await readBody(req, route.maxBody ?? maxBody, route.body === 'raw');
        const ctx: RouteContext = { req, res, url, params, query: url.searchParams, body, subject, platform };
        const result = await route.handler(ctx);
        if (!res.headersSent) send(res, 200, result);
        return;
      }
      send(res, pathMatched ? 405 : 404, { error: pathMatched ? 'Method not allowed' : 'Not found' });
    } catch (err) {
      if (err instanceof ServryError) {
        fail(err.status, err.message, err.details ?? undefined);
      } else {
        span.recordException(err);
        log.error(`Internal error at ${req.method} ${state.route}`, { error: err });
        fail(500, 'Internal error');
      }
    }
  }
}

export function createServer(platform: Platform, opts: ServerOptions = {}): Server {
  return createHttpServer(createHandler(platform, opts));
}
