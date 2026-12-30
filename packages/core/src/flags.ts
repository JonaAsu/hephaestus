/**
 * Un valor que va a parar a la línea de comandos de un CLI (modelo, esfuerzo, id de sesión) no puede empezar con
 * "-": el CLI lo leería como una OPCIÓN (p. ej. un modelo "--yolo" activaría un modo sin confirmaciones).
 * También se rechazan espacios y caracteres de control: ningún identificador legítimo los tiene.
 */
export function isFlagSafe(value: string): boolean {
  if (value.length === 0 || value.length > 200 || value.startsWith('-') || /\s/.test(value)) return false;
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if (code < 0x20 || code === 0x7f) return false; // caracteres de control
  }
  return true;
}

export function assertFlagSafe(value: string, label: string): void {
  if (!isFlagSafe(value)) throw new Error(`${label} inválido: no puede empezar con "-", tener espacios ni superar los 200 caracteres.`);
}
