/** Conflicto con el estado actual (p. ej. otro run activo en el proyecto): HTTP 409. */
export class ConflictError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ConflictError';
  }
}

/** Datos del pedido inválidos o incompletos: HTTP 400. */
export class ValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ValidationError';
  }
}

/** Un servicio del que dependemos (p. ej. el servidor local de mejora de prompts) no respondió o respondió mal (HTTP 502). */
export class UpstreamError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'UpstreamError';
  }
}
