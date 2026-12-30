/**
 * UUID v7 (RFC 9562): 48 bits de timestamp en ms + aleatoriedad. Ordenable por tiempo de creación,
 * lo que mantiene los índices de las tablas localizados y evita depender de autoincrement
 * (que no es portable entre dialectos).
 */
export function uuidv7(nowMs: number = Date.now()): string {
  const bytes = new Uint8Array(16);
  globalThis.crypto.getRandomValues(bytes);

  // 48 bits big-endian de timestamp. Se usa división (no >>) porque supera los 32 bits.
  let remaining = Math.floor(nowMs);
  for (let i = 5; i >= 0; i--) {
    bytes[i] = remaining % 256;
    remaining = Math.floor(remaining / 256);
  }

  bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x70; // versión 7
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80; // variante RFC 4122

  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
