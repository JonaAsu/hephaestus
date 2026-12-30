# Hephaestus (versión compilada)

1. **Requisito:** Node 22 (`brew install node@22`). La primera vez también hace falta Internet: se instalan las
   dependencias que no vienen en el paquete. Son `better-sqlite3`, que se compila para tu Node, y el SDK de Claude Code,
   propietario de Anthropic, que se baja de npm como en el repo.
2. **Abrir:** doble clic en `iniciar.command`. Arranca el tablero y lo abre en el navegador. Si ya estaba corriendo,
   solo lo abre.
3. **Cerrar:** `detener.command`.
4. **Que arranque solo al iniciar sesión:** `instalar-inicio-automatico.command`. Para deshacerlo:
   `quitar-inicio-automatico.command`.

Tus datos (configuración, base, claves, logs) viven en `~/.ai-services-dashboard`, no en esta carpeta. La primera vez se
crean a partir de los ejemplos: editá `agents.json` y `seeds.json` ahí. Para actualizar, descomprimí la versión nueva y
abrila: los datos siguen donde estaban.

Para usar los datos de una copia del repo, abrí la versión con `AISD_HOME=/ruta/al/repo ./iniciar.command`.

macOS puede avisar que el archivo «se descargó de Internet». Si lo descomprimiste vos, abrilo con clic derecho → Abrir,
una sola vez.
