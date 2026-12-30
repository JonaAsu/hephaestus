import { defineConfig } from 'drizzle-kit';

/** Config de drizzle-kit para el ESPEJO PostgreSQL (migraciones en drizzle-pg/). */
export default defineConfig({
  dialect: 'postgresql',
  schema: './src/db/pg/schema.ts',
  out: './drizzle-pg',
});
