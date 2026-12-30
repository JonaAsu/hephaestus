import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pgMigrationsDir } from '../../paths';

const FOLDER = pgMigrationsDir();

/** Cuántas migraciones tiene el journal de Postgres (lo esperado en una base al día). */
export function pgJournalTotal(): number {
  const journal = JSON.parse(readFileSync(join(FOLDER, 'meta', '_journal.json'), 'utf8')) as { entries: unknown[] };
  return journal.entries.length;
}
