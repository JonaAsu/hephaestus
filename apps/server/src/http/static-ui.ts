import { existsSync } from 'node:fs';
import { join } from 'node:path';
import fastifyStatic from '@fastify/static';
import type { FastifyInstance } from 'fastify';

/**
 * Política de contenido de la UI servida por este servidor. La app solo carga lo suyo (`'self'`), habla únicamente con
 * su propio origen (HTTP y WebSocket) y NO puede ser enmarcada: sin `frame-ancestors 'none'` una página ajena podría
 * superponer el diálogo de permisos en un iframe invisible y hacer que la persona haga clic en "Permitir" sin saberlo
 * (clickjacking). `style-src 'unsafe-inline'` es por los estilos en línea de React; los scripts siguen siendo solo `'self'`.
 */
export const UI_CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data:",
  "font-src 'self' data:",
  "connect-src 'self'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join('; ');

/** Cabeceras que van en TODA respuesta (API incluida): nada se enmarca ni se "adivina" el tipo de contenido. */
export function registerSecurityHeaders(app: FastifyInstance): void {
  app.addHook('onSend', async (_request, reply, payload) => {
    reply.header('x-frame-options', 'DENY');
    reply.header('x-content-type-options', 'nosniff');
    reply.header('referrer-policy', 'no-referrer');
    reply.header('cross-origin-opener-policy', 'same-origin');
    reply.header('cross-origin-resource-policy', 'same-origin');
    if (!reply.hasHeader('content-security-policy')) reply.header('content-security-policy', "frame-ancestors 'none'");
    return payload;
  });
}

/**
 * Sirve la UI compilada (`apps/web/dist`) desde el mismo origen que la API, con fallback a `index.html` para las
 * rutas de la app. Devuelve false si todavía no se compiló (el servidor sigue funcionando solo como API).
 */
export async function registerStaticUi(app: FastifyInstance, distDir: string): Promise<boolean> {
  if (!existsSync(join(distDir, 'index.html'))) return false;

  await app.register(fastifyStatic, {
    root: distDir,
    wildcard: false,
    index: ['index.html'],
    dotfiles: 'deny',
    // Los archivos con hash en el nombre (assets/) son inmutables; el HTML nunca se cachea.
    setHeaders: (res, path) => {
      if (path.includes('/assets/')) res.header('cache-control', 'public, max-age=31536000, immutable');
      else res.header('cache-control', 'no-cache');
      if (path.endsWith('.html')) res.header('content-security-policy', UI_CSP);
    },
  });

  app.setNotFoundHandler((request, reply) => {
    const wantsPage = request.method === 'GET' && !request.url.startsWith('/api/') && !request.url.startsWith('/ws/') && !/\.[a-z0-9]{1,8}(\?|$)/i.test(request.url);
    if (wantsPage) {
      // Navegación a una ruta de la app (p. ej. recargar #/tablero con history): se entrega la app y ella decide.
      // nosemgrep: express-res-sendfile -- el nombre es fijo ('index.html'), nada del request llega a la ruta.
      return reply.header('content-security-policy', UI_CSP).header('cache-control', 'no-cache').type('text/html; charset=utf-8').sendFile('index.html');
    }
    return reply.code(404).send({ error: 'not_found', message: 'No encontrado.' });
  });
  return true;
}
