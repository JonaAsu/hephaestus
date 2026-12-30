/**
 * Defensa contra ataques desde el navegador al servidor local.
 *
 * Que el servidor escuche solo en 127.0.0.1 NO alcanza: cualquier página web que abras puede mandarle
 * requests a http://127.0.0.1:8040 desde tu propio navegador (CSRF), y un dominio malicioso puede
 * resolver a 127.0.0.1 para saltarse la política de mismo origen (DNS rebinding). Como este servidor
 * ejecuta agentes de IA sobre tus repos, ambas cosas serían graves. Se valida:
 *   - Host:   debe ser exactamente una de las direcciones locales del servidor (anti DNS-rebinding).
 *   - Origin: si viene (los navegadores siempre lo mandan en POST y en WebSocket), debe ser un origen
 *             permitido. Sin Origin = cliente no-navegador (curl, scripts locales): se permite.
 */

export interface GuardOptions {
  port: number;
  /** Orígenes de UI adicionales permitidos (p. ej. el dev server de Vite). */
  extraOrigins?: readonly string[];
  /** Hosts adicionales (`host:puerto`) con que se llega al servidor (su IP de WireGuard); su origen http también vale. */
  extraHosts?: readonly string[];
}

export interface GuardRequest {
  method: string;
  host: string | undefined;
  origin: string | undefined;
}

export type GuardVerdict = { allowed: true } | { allowed: false; reason: string };

export function allowedHosts(port: number, extraHosts: readonly string[] = []): string[] {
  return [`127.0.0.1:${port}`, `localhost:${port}`, `[::1]:${port}`, ...extraHosts.map((host) => host.toLowerCase())];
}

export function allowedOrigins(options: GuardOptions): string[] {
  return [...allowedHosts(options.port, options.extraHosts).map((host) => `http://${host}`), ...(options.extraOrigins ?? [])];
}

export function checkRequest(request: GuardRequest, options: GuardOptions): GuardVerdict {
  if (request.host === undefined || !allowedHosts(options.port, options.extraHosts).includes(request.host.toLowerCase())) {
    return { allowed: false, reason: `Host no permitido: ${request.host ?? '(ausente)'}` };
  }
  if (request.origin !== undefined && !allowedOrigins(options).includes(request.origin)) {
    return { allowed: false, reason: `Origin no permitido: ${request.origin}` };
  }
  return { allowed: true };
}
