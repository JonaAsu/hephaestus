import { randomUUID } from 'node:crypto';
import websocket from '@fastify/websocket';
import Fastify, { type FastifyBaseLogger, type FastifyInstance } from 'fastify';
import { ZodError, z } from 'zod';
import { InvalidTransitionError, NotFoundError, StaleStateError } from '@aisd/core';
import type { RunEventBus } from '../events/bus';
import { ConflictError, UpstreamError, ValidationError } from '../services/errors';
import { AccessControl } from './access';
import { checkRequest } from './guard';
import { registerMcp } from './mcp';
import { registerRoutes, type RouteDeps } from './routes';
import { registerSecurityHeaders, registerStaticUi } from './static-ui';
import { streamRun } from './ws';

export interface AppDeps extends RouteDeps {
  bus: RunEventBus;
  port: number;
  /** Orígenes de UI adicionales (dev server de Vite). */
  extraOrigins?: readonly string[];
  /** Hosts adicionales (`host:puerto`) con que se llega al servidor, p. ej. su IP de WireGuard. */
  extraHosts?: readonly string[];
  /** Acceso desde otra máquina (subredes + token); omitido = solo loopback, sin token. */
  access?: AccessControl;
  /** Carpeta de la UI compilada (`apps/web/dist`). Omitida o sin compilar = solo API. */
  webDist?: string;
  /** Instancia de logger de Fastify; en tests se omite para silenciarlo. */
  fastifyLogger?: FastifyBaseLogger;
}

const REQUEST_ID = /^[\w.-]{8,64}$/;

const wsParams = z.object({ id: z.string().min(1) });
const wsQuery = z.object({ desdeSeq: z.coerce.number().int().min(0).default(0) });
const accessBody = z.object({ token: z.string().min(1).max(200) }).strict();

export async function buildApp(deps: AppDeps): Promise<FastifyInstance> {
  const { uow, bus, logger } = deps;

  const common = {
    genReqId: (request: { headers: Record<string, string | string[] | undefined> }) => {
      const given = request.headers['x-request-id'];
      return typeof given === 'string' && REQUEST_ID.test(given) ? given : randomUUID();
    },
  };
  const app: FastifyInstance =
    deps.fastifyLogger === undefined
      ? Fastify({ ...common, logger: false })
      : Fastify({ ...common, loggerInstance: deps.fastifyLogger, disableRequestLogging: true });
  /** Sin parámetros: en la vuelta del ingreso llevan el código y el state. */
  const pathOf = (url: string): string => url.split('?')[0] ?? '';

  await app.register(websocket);

  // --- Guarda anti CSRF / DNS-rebinding: aplica a TODO (incluido el upgrade de WebSocket) -------------
  app.addHook('onRequest', async (request, reply) => {
    reply.header('x-request-id', request.id);
    const verdict = checkRequest(
      { method: request.method, host: request.headers.host, origin: request.headers.origin },
      {
        port: deps.port,
        ...(deps.extraOrigins === undefined ? {} : { extraOrigins: deps.extraOrigins }),
        ...(deps.extraHosts === undefined ? {} : { extraHosts: deps.extraHosts }),
      },
    );
    if (!verdict.allowed) {
      logger.warn({ reason: verdict.reason, url: pathOf(request.url) }, 'request rechazado por la guarda');
      return reply.code(403).send({ error: 'forbidden', message: 'Solicitud no permitida.' });
    }
    return undefined;
  });

  // Para comprobar que el servidor está vivo: siempre abierta, sin ningún dato.
  app.get('/health', async () => ({ ok: true }));


  // --- Acceso desde otra máquina: red de origen + token (ver access.ts). Después de la guarda de Host/Origin. ----
  const { access } = deps;
  if (access !== undefined) {
    app.addHook('onRequest', async (request, reply) => {
      const verdict = access.check({
        method: request.method,
        route: request.routeOptions.url,
        remoteAddress: request.socket.remoteAddress,
        authorization: request.headers.authorization,
        cookie: request.headers.cookie,
      });
      if (verdict.allowed) return undefined;
      if (verdict.status !== 401) logger.warn({ ip: request.socket.remoteAddress, url: pathOf(request.url), status: verdict.status }, 'acceso remoto rechazado');
      return reply.code(verdict.status).send({ error: verdict.status === 401 ? 'unauthorized' : verdict.status === 429 ? 'too_many_requests' : 'forbidden', message: verdict.message });
    });
  }

    app.get('/api/v1/acceso', async (request) => ({
      requerido: access !== undefined && !access.isAuthenticated({ remoteAddress: request.socket.remoteAddress, authorization: undefined, cookie: undefined }),
      autenticado: access === undefined || access.isAuthenticated({ remoteAddress: request.socket.remoteAddress, authorization: request.headers.authorization, cookie: request.headers.cookie }),
    }));
    app.post('/api/v1/acceso', async (request, reply) => {
      if (access === undefined) return reply.code(400).send({ error: 'validation', message: 'El acceso remoto está apagado (REMOTE_ACCESS vacío): desde esta máquina no hace falta token.' });
      const { token } = accessBody.parse(request.body);
      if (!access.tokenMatches(token)) {
        access.recordFailure(request.socket.remoteAddress ?? '');
        logger.warn({ ip: request.socket.remoteAddress }, 'token de acceso incorrecto');
        return reply.code(401).send({ error: 'unauthorized', message: 'Token incorrecto.' });
      }
      return reply.header('set-cookie', access.cookieFor(token)).code(204).send();
    });
    app.delete('/api/v1/acceso', async (_request, reply) => reply.header('set-cookie', AccessControl.clearCookie()).code(204).send());

  app.setErrorHandler((error, request, reply) => {
    if (error instanceof ZodError) {
      return reply.code(400).send({
        error: 'validation',
        message: 'Datos inválidos.',
        detalles: error.issues.map((i) => ({ campo: i.path.join('.'), mensaje: i.message })),
      });
    }
    if (error instanceof ValidationError) return reply.code(400).send({ error: 'validation', message: error.message });
    if (error instanceof NotFoundError) return reply.code(404).send({ error: 'not_found', message: error.message });
    if (error instanceof ConflictError || error instanceof InvalidTransitionError || error instanceof StaleStateError) {
      return reply.code(409).send({ error: 'conflict', message: error.message });
    }
    // El servidor local de mejora de prompts no respondió: el problema es de ESE servicio, no del pedido.
    if (error instanceof UpstreamError) return reply.code(502).send({ error: 'upstream', message: error.message });
    // Errores de Fastify con status propio (JSON mal formado, payload demasiado grande…).
    const status = (error as { statusCode?: number }).statusCode;
    if (typeof status === 'number' && status >= 400 && status < 500) {
      return reply.code(status).send({ error: 'bad_request', message: (error as Error).message });
    }
    logger.error({ err: error, url: pathOf(request.url) }, 'error no controlado');
    return reply.code(500).send({ error: 'internal', message: 'Error interno del servidor.' });
  });

  registerSecurityHeaders(app);
  registerRoutes(app, deps);
  registerMcp(app, deps);

  // --- WebSocket: stream en vivo de un run, con catch-up desde `desdeSeq` ----------------------------
  app.get('/ws/runs/:id', { websocket: true }, (socket, request) => {
    const { id } = wsParams.parse(request.params);
    const { desdeSeq } = wsQuery.parse(request.query);
    void streamRun(socket, id, desdeSeq, { uow, bus, logger });
  });

  if (deps.webDist !== undefined && (await registerStaticUi(app, deps.webDist))) logger.info({ webDist: deps.webDist }, 'sirviendo la UI compilada');

  return app;
}
