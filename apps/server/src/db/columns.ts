import { integer, text } from 'drizzle-orm/sqlite-core';

/**
 * Helpers de columna: ÚNICO lugar donde viven los tipos específicos del dialecto.
 *
 * Para portar a PostgreSQL se escribe un `columns.pg.ts` con las mismas firmas (y un schema espejo).
 * Trampas conocidas que estos helpers encapsulan:
 *  - `timestampMs`: epoch-ms (~1.7e12) desborda `integer` de PG (int4). Allí debe ser `bigint` en modo number.
 *  - `jsonText`: SQLite guarda JSON como texto; PG podría usar jsonb. Los repos nunca asumen el tipo físico.
 *  - `bool`: SQLite no tiene boolean nativo (0/1).
 *  - Ids: UUID v7 generados en la app (text), nunca autoincrement.
 */

export const pk = () => text('id').primaryKey();

export const ref = (name: string) => text(name);

export const timestampMs = (name: string) => integer(name, { mode: 'number' });

export const bool = (name: string) => integer(name, { mode: 'boolean' });

export const jsonText = <T>(name: string) => text(name, { mode: 'json' }).$type<T>();
