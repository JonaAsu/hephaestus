-- Plantillas unificadas: los prompts guardados pasan a ser plantillas (sin variables) en role_templates.
ALTER TABLE "role_templates" ADD COLUMN "titulo" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "role_templates" ADD COLUMN "descripcion" text DEFAULT '' NOT NULL;--> statement-breakpoint
UPDATE "role_templates" SET "titulo" = 'Implementar', "descripcion" = 'Implementa lo pedido en los componentes de la tarea y corre los tests relacionados.' WHERE "rol" = 'implementar' AND "titulo" = '';--> statement-breakpoint
UPDATE "role_templates" SET "titulo" = 'Revisar', "descripcion" = 'Revisa el trabajo del paso anterior y reporta hallazgos por severidad.' WHERE "rol" = 'revisar' AND "titulo" = '';--> statement-breakpoint
UPDATE "role_templates" SET "titulo" = 'Tests', "descripcion" = 'Corre la suite afectada por los cambios del paso anterior.' WHERE "rol" = 'tests' AND "titulo" = '';--> statement-breakpoint
UPDATE "role_templates" SET "titulo" = 'Documentar', "descripcion" = 'Actualiza la documentación con lo hecho en los pasos anteriores.' WHERE "rol" = 'documentar' AND "titulo" = '';--> statement-breakpoint
INSERT INTO "role_templates" ("id", "rol", "titulo", "descripcion", "plantilla", "updated_at")
SELECT sp."id", CASE WHEN EXISTS (SELECT 1 FROM "role_templates" r WHERE r."rol" = sp."nombre") THEN sp."nombre" || '-prompt' ELSE sp."nombre" END,
  sp."titulo", sp."descripcion", sp."contenido", sp."updated_at"
FROM "saved_prompts" sp ON CONFLICT DO NOTHING;--> statement-breakpoint
DROP TABLE "saved_prompts" CASCADE;