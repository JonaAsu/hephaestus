# Idiomas de la interfaz

La interfaz está en **español** (por defecto) y en **inglés**. El idioma se elige en el menú lateral (la lista con el
globo; con el menú colapsado, un botón con el código `ES`/`EN` que pasa al siguiente). Se recuerda en el navegador
(`localStorage`, clave `aisd.idioma`) y se sincroniza entre pestañas. **No se adivina por el idioma del navegador**: sin
nada guardado, siempre es el español.

Cambiar de idioma vuelve a montar la pantalla: se pierde lo que estuviera sin guardar en un formulario.

## Cómo está hecho

Sin librerías. El texto **en español del código es la clave**:

```tsx
import { plural, t, tn } from '../../i18n';

t('Guardar');                                   // «Save» en inglés
t('Se archivaron {n} tareas', { n });           // interpolación con llaves
plural(n, '{n} archivada', '{n} archivadas');   // una clave por forma
tn('Usá {codigo} para…', { codigo: <code>x</code> }); // frases con elementos dentro
```

- El español no necesita diccionario: si falta una traducción se ve el texto en español, nunca un hueco.
- Las constantes de módulo (listas de menú, etiquetas fijas) **no** llaman a `t()` al cargarse: se marcan con
  `msg('Base de datos')` y se traducen al dibujar (`t(item.label)`), porque el idioma puede cambiar después.
- Fechas y números usan `getLocale()` (no el idioma del navegador).
- No se traduce: datos del usuario (nombres de proyectos, tareas, agentes, prompts), nombres propios de herramientas ni
  los mensajes de error que devuelve el servidor (se muestran como llegan, en español).

## Verificación

`pnpm i18n` (también corre dentro de `pnpm verify`) falla si:

1. un texto visible en español queda fuera de `t()` (JSX, `placeholder`, `title`, `aria-label`, `alt`, `label` y frases
   en español). Lo que no es texto de interfaz se deja pasar con `// i18n-ignore: motivo`;
2. una clave de `t()`/`plural()`/`msg()`/`tn()` no tiene su traducción en algún idioma, o cambia los `{marcadores}`;
3. falta la traducción de un texto de los ajustes del servidor (`packages/core/src/settings.ts`) o de las pestañas de
   Configuración.

Los tests de cada pantalla tienen una versión en inglés (`useEnglish()` y `expectNoMissingTranslations()` de
`apps/web/src/test/i18n.ts`), que falla si al dibujar en inglés alguna clave no tenía traducción.

## Sumar un idioma

1. Agregalo a `LANGUAGES` en `apps/web/src/i18n/core.ts` (`code`, `name`, `short`, `locale`) y al mapa `DICTIONARIES`.
2. Creá `apps/web/src/i18n/<código>/` con las mismas partes que `en/` (`common`, `shell`, `board`, `settings`,
   `catalog`, `reports`), con las **mismas claves** (el español del código) y los mismos `{marcadores}`.
3. Hacé que `pnpm i18n` pase: lista cada clave que falta. El inglés es el idioma de referencia: ningún otro idioma puede
   tener claves que el inglés no tenga.
