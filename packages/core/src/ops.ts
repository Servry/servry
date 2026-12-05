// SPDX-License-Identifier: AGPL-3.0-or-later
// Operations port for Kubernetes and Prometheus, separate from the public API (default port 9464):
//   /healthz  liveness: the process is alive
//   /readyz   readiness: the database answers and the server is not stopping
//   /metrics  Prometheus metrics (text format 0.0.4)
// This keeps metrics and probes from being exposed through the ingress.

import { createServer as createHttpServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { Platform } from './platform.ts';
import { log } from './otel/log.ts';

export interface OpsOptions {
  /** Returns false once the server shuts down; /readyz then reports 503 and Kubernetes stops sending traffic. */
  ready?: () => boolean;
}

function reply(res: ServerResponse, status: number, body: string, type = 'text/plain; charset=utf-8'): void {
  res.writeHead(status, { 'content-type': type, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' });
  res.end(body);
}

export function createOpsHandler(platform: Platform, opts: OpsOptions = {}) {
  return async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    const path = new URL(req.url ?? '/', 'http://localhost').pathname;
    if (req.method !== 'GET' && req.method !== 'HEAD') return reply(res, 405, 'Method not allowed\n');
    switch (path) {
      case '/healthz':
      case '/livez':
        return reply(res, 200, 'ok\n');
      case '/readyz': {
        if (opts.ready && !opts.ready()) return reply(res, 503, 'shutting down\n');
        try {
          await platform.store.ping();
          return reply(res, 200, 'ok\n');
        } catch {
          return reply(res, 503, 'database not reachable\n');
        }
      }
      case '/metrics':
        try {
          return reply(res, 200, await platform.metrics.render(), 'text/plain; version=0.0.4; charset=utf-8');
        } catch (err) {
          log.error('Building metrics failed', { error: err });
          return reply(res, 500, 'metrics not available\n');
        }
      default:
        return reply(res, 404, 'not found\n');
    }
  };
}

export function createOpsServer(platform: Platform, opts: OpsOptions = {}): Server {
  return createHttpServer(createOpsHandler(platform, opts));
}
