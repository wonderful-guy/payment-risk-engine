import { randomUUID } from 'node:crypto';
import { createReadStream, existsSync, statSync } from 'node:fs';
import { createServer as createHttpServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { extname, join, normalize, sep } from 'node:path';
import { parsePaymentEvent } from '../engine/validate.js';
import type { AuthResult } from '../engine/types.js';
import { ConflictError, NotFoundError, type RiskService } from './service.js';

export class HttpError extends Error {
  constructor(readonly status: number, readonly code: string, message: string, readonly details?: unknown) {
    super(message);
  }
}

type Params = Record<string, string>;
type Handler = (ctx: { body: unknown; params: Params; query: URLSearchParams }) => Promise<{ status?: number; body: unknown }>;
interface Route {
  method: string;
  pattern: RegExp;
  keys: string[];
  handler: Handler;
}

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.json': 'application/json',
};

function route(method: string, path: string, handler: Handler): Route {
  const keys: string[] = [];
  const source = path.replace(/:(\w+)/g, (_, k: string) => {
    keys.push(k);
    return '([^/]+)';
  });
  return { method, pattern: new RegExp(`^${source}/?$`), keys, handler };
}

function readBody(req: IncomingMessage, limit = 64 * 1024): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on('data', (c: Buffer) => {
      size += c.length;
      if (size > limit) {
        reject(new HttpError(413, 'payload_too_large', 'Request body is too large'));
        req.destroy();
      } else chunks.push(c);
    });
    req.on('end', () => {
      const text = Buffer.concat(chunks).toString('utf8');
      if (!text.trim()) return resolve(undefined);
      try {
        resolve(JSON.parse(text));
      } catch {
        reject(new HttpError(400, 'invalid_json', 'Request body is not valid JSON'));
      }
    });
    req.on('error', reject);
  });
}

function send(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  res.end(JSON.stringify(body));
}

const int = (raw: string | null, fallback: number, min: number, max: number, name: string) => {
  if (raw === null) return fallback;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < min || n > max) throw new HttpError(400, 'invalid_request', `${name} must be an integer from ${min} to ${max}`);
  return n;
};

export function buildRoutes(service: RiskService): Route[] {
  const obj = (body: unknown): Record<string, unknown> => {
    if (body === undefined) return {};
    if (typeof body !== 'object' || body === null || Array.isArray(body)) throw new HttpError(400, 'invalid_request', 'Body must be a JSON object');
    return body as Record<string, unknown>;
  };

  return [
    route('GET', '/health', async () => ({ body: { status: 'ok', reviewer: service.reviewerName, thresholds: service.thresholds } })),

    route('POST', '/score', async ({ body }) => {
      const parsed = parsePaymentEvent(body, { id: () => `pay_${randomUUID()}`, now: () => new Date() });
      if (!parsed.ok) throw new HttpError(400, 'invalid_request', 'The payment is not valid', { errors: parsed.errors });
      const result = await service.score(parsed.event);
      return { status: result.duplicate ? 200 : 201, body: result };
    }),

    route('POST', '/events/:id/outcome', async ({ body, params }) => {
      const auth = obj(body).auth_result;
      if (auth !== 'approved' && auth !== 'declined') throw new HttpError(400, 'invalid_request', 'auth_result must be "approved" or "declined"');
      service.setOutcome(params.id!, auth as AuthResult);
      return { body: { id: params.id, auth_result: auth } };
    }),

    route('GET', '/events', async ({ query }) => {
      const after = query.get('after');
      if (after !== null && !/^\d+$/.test(after)) throw new HttpError(400, 'invalid_request', 'after must be a timestamp in ms');
      return {
        body: { data: service.listDecisions({ limit: int(query.get('limit'), 50, 1, 500, 'limit'), ...(after ? { after: Number(after) } : {}) }) },
      };
    }),

    route('GET', '/events/:id', async ({ params }) => {
      const d = service.getDecision(params.id!);
      if (!d) throw new HttpError(404, 'not_found', 'No such event');
      return { body: d };
    }),

    route('GET', '/cases', async ({ query }) => {
      const status = query.get('status') ?? 'open';
      if (status !== 'open' && status !== 'resolved') throw new HttpError(400, 'invalid_request', 'status must be open or resolved');
      return { body: { data: service.listCases(status, int(query.get('limit'), 50, 1, 200, 'limit')) } };
    }),

    route('POST', '/cases/:id/resolve', async ({ body, params }) => {
      const b = obj(body);
      if (b.decision !== 'approve' && b.decision !== 'block') throw new HttpError(400, 'invalid_request', 'decision must be "approve" or "block"');
      if (b.note !== undefined && (typeof b.note !== 'string' || b.note.length > 500)) {
        throw new HttpError(400, 'invalid_request', 'note must be a string up to 500 characters');
      }
      const id = Number(params.id);
      if (!Number.isInteger(id)) throw new HttpError(404, 'not_found', 'No such case');
      return { body: service.resolveCase(id, b.decision, b.note as string | undefined) };
    }),

    route('GET', '/rules', async () => ({ body: { data: service.rules(), thresholds: service.thresholds } })),

    route('PATCH', '/rules/:id', async ({ body, params }) => {
      const enabled = obj(body).enabled;
      if (typeof enabled !== 'boolean') throw new HttpError(400, 'invalid_request', 'enabled must be true or false');
      service.setRuleEnabled(params.id!, enabled);
      return { body: service.rules().find((r) => r.id === params.id) };
    }),

    route('GET', '/settings', async () => ({ body: { thresholds: service.thresholds, reviewer: service.reviewerName } })),

    route('PUT', '/settings', async ({ body }) => {
      try {
        return { body: { thresholds: service.setThresholds(obj(body).thresholds) } };
      } catch (err) {
        throw new HttpError(400, 'invalid_request', (err as Error).message);
      }
    }),

    route('GET', '/stats', async () => ({ body: service.stats() })),

    route('POST', '/simulate', async ({ body }) => {
      const b = obj(body);
      const seed = b.seed === undefined ? 42 : b.seed;
      const size = b.size === undefined ? 5000 : b.size;
      if (typeof seed !== 'number' || !Number.isInteger(seed) || seed < 0) throw new HttpError(400, 'invalid_request', 'seed must be a non-negative integer');
      if (typeof size !== 'number' || !Number.isInteger(size) || size < 200 || size > 20000) {
        throw new HttpError(400, 'invalid_request', 'size must be an integer from 200 to 20000');
      }
      return { body: service.simulate(seed, size) };
    }),
  ];
}

function serveStatic(webDir: string | undefined, path: string, res: ServerResponse): void {
  const index = webDir ? join(webDir, 'index.html') : undefined;
  if (!webDir || !index || !existsSync(index)) {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end('<!doctype html><title>payment-risk-engine</title><p>The dashboard is not built. Run <code>npm run build</code>. The API is up: try <a href="/stats">/stats</a>.</p>');
    return;
  }
  const root = normalize(webDir + sep);
  const target = normalize(join(webDir, decodeURIComponent(path)));
  const file = target.startsWith(root) && existsSync(target) && statSync(target).isFile() ? target : index;
  if (file === index && extname(path) && path !== '/') {
    res.writeHead(404, { 'content-type': 'text/plain' });
    res.end('Not found');
    return;
  }
  res.writeHead(200, {
    'content-type': MIME[extname(file)] ?? 'application/octet-stream',
    'cache-control': file.includes(`${sep}assets${sep}`) ? 'public, max-age=31536000, immutable' : 'no-cache',
    'x-content-type-options': 'nosniff',
  });
  createReadStream(file).pipe(res);
}

const API_PREFIXES = ['/health', '/score', '/events', '/cases', '/rules', '/settings', '/stats', '/simulate'];

export function createServer(service: RiskService, opts: { webDir?: string; onError?: (err: unknown) => void } = {}): Server {
  const routes = buildRoutes(service);
  const onError = opts.onError ?? ((err: unknown) => console.error(err));
  return createHttpServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://localhost');
    const method = req.method ?? 'GET';
    const isApi = API_PREFIXES.some((p) => url.pathname === p || url.pathname.startsWith(`${p}/`));
    if (!isApi) {
      if (method === 'GET' || method === 'HEAD') serveStatic(opts.webDir, url.pathname, res);
      else send(res, 404, { error: { code: 'not_found', message: 'Not found' } });
      return;
    }
    void (async () => {
      try {
        let allowed = false;
        for (const r of routes) {
          const m = r.pattern.exec(url.pathname);
          if (!m) continue;
          allowed = true;
          if (r.method !== method) continue;
          const params: Params = {};
          r.keys.forEach((k, i) => (params[k] = decodeURIComponent(m[i + 1]!)));
          const body = method === 'GET' ? undefined : await readBody(req);
          const out = await r.handler({ body, params, query: url.searchParams });
          send(res, out.status ?? 200, out.body);
          return;
        }
        throw allowed ? new HttpError(405, 'method_not_allowed', `${method} is not allowed here`) : new HttpError(404, 'not_found', 'No such route');
      } catch (err) {
        if (err instanceof HttpError) send(res, err.status, { error: { code: err.code, message: err.message, ...(err.details ? { details: err.details } : {}) } });
        else if (err instanceof NotFoundError) send(res, 404, { error: { code: 'not_found', message: err.message } });
        else if (err instanceof ConflictError) send(res, 409, { error: { code: 'conflict', message: err.message } });
        else {
          onError(err);
          send(res, 500, { error: { code: 'internal_error', message: 'Something went wrong' } });
        }
      }
    })();
  });
}
