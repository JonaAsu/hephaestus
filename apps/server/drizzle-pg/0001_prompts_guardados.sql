CREATE TABLE "saved_prompts" (
	"id" text PRIMARY KEY NOT NULL,
	"nombre" text NOT NULL,
	"titulo" text NOT NULL,
	"descripcion" text DEFAULT '' NOT NULL,
	"contenido" text NOT NULL,
	"updated_at" bigint NOT NULL,
	CONSTRAINT "saved_prompts_nombre_unique" UNIQUE("nombre")
);
