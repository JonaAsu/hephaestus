import { createServer } from 'node:net';

export const BIND_HOST = '127.0.0.1';

/**
 * Resuelve true si el puerto está libre en 127.0.0.1.
 * Se usa al boot para fallar con un mensaje claro en vez de un EADDRINUSE críptico.
 */
export function isPortFree(port: number, host: string = BIND_HOST): Promise<boolean> {
  return new Promise((resolve) => {
    const probe = createServer();
    probe.once('error', () => resolve(false));
    probe.once('listening', () => {
      probe.close(() => resolve(true));
    });
    probe.listen(port, host);
  });
}

export function parsePort(raw: string | undefined, fallback = 8040): number {
  if (raw === undefined || raw === '') return fallback;
  const port = Number(raw);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(`PORT inválido: "${raw}" (debe ser un entero entre 1 y 65535)`);
  }
  return port;
}
