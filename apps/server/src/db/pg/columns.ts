import { bigint, boolean, jsonb, text } from 'drizzle-orm/pg-core';

/**
 * Espejo PostgreSQL de `../columns.ts`: mismas firmas, tipos físicos del dialecto.
 *  - `timestampMs`: epoch-ms (~1.7e12) desborda `integer` (int4) → `bigint` en modo number.
 *  - `jsonText`: acá sí hay JSON nativo (jsonb).
 *  - `bool`: boolean nativo.
 *  - Ids: UUID v7 generados en la app (text), nunca autoincrement. Igual que en SQLite.
 */

export const pk = () => text('id').primaryKey();

export const ref = (name: string) => text(name);

export const timestampMs = (name: string) => bigint(name, { mode: 'number' });

export const bool = (name: string) => boolean(name);

export const jsonText = <T>(name: string) => jsonb(name).$type<T>();
