/**
 * Exclusión mutua asíncrona: las secciones críticas se ejecutan de a una, en orden de llegada.
 * Se usa para que "decidir qué lanzar" y "registrar que se lanzó" sean atómicos frente a otros
 * lanzamientos (el worker y el despacho directo no pueden decidir sobre un estado desactualizado).
 */
export class Mutex {
  private tail: Promise<unknown> = Promise.resolve();

  run<T>(work: () => Promise<T> | T): Promise<T> {
    const result = this.tail.then(work);
    // La cola avanza aunque `work` falle; el error le llega solo a quien lo pidió.
    this.tail = result.then(
      () => undefined,
      () => undefined,
    );
    return result;
  }
}
