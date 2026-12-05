// SPDX-License-Identifier: AGPL-3.0-or-later
// Beheerpoort voor Kubernetes en Prometheus, los van de publieke API (standaard poort 9464):
//   /healthz  liveness: het proces leeft
//   /readyz   readiness: de database antwoordt en de server stopt niet
//   /metrics  Prometheus-metrics (tekstformaat 0.0.4)
// Zo komen metrics en probes niet via de ingress naar buiten.

import { createServer as createHttpServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { Platform } from './platform.ts';
import { log } from './otel/log.ts';

export interface OpsOptions {
  /** Geeft false terug zodra de server afsluit; dan meldt /readyz 503 en stuurt Kubernetes geen verkeer meer. */
  ready?: () => boolean;
}

function reply(res: ServerResponse, status: number, body: string, type = 'text/plain; charset=utf-8'): void {
  res.writeHead(status, { 'content-type': type, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' });
  res.end(body);
}

export function createOpsHandler(platform: Platform, opts: OpsOptions = {}) {
  return async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    const path = new URL(req.url ?? '/', 'http://localhost').pathname;
    if (req.method !== 'GET' && req.method !== 'HEAD') return reply(res, 405, 'Methode niet toegestaan\n');
    switch (path) {
      case '/healthz':
      case '/livez':
        return reply(res, 200, 'ok\n');
      case '/readyz': {
        if (opts.ready && !opts.ready()) return reply(res, 503, 'afsluiten\n');
        try {
          await platform.store.ping();
          return reply(res, 200, 'ok\n');
        } catch {
          return reply(res, 503, 'database niet bereikbaar\n');
        }
      }
      case '/metrics':
        try {
          return reply(res, 200, await platform.metrics.render(), 'text/plain; version=0.0.4; charset=utf-8');
        } catch (err) {
          log.error('Metrics maken faalde', { error: err });
          return reply(res, 500, 'metrics niet beschikbaar\n');
        }
      default:
        return reply(res, 404, 'niet gevonden\n');
    }
  };
}

export function createOpsServer(platform: Platform, opts: OpsOptions = {}): Server {
  return createHttpServer(createOpsHandler(platform, opts));
}
