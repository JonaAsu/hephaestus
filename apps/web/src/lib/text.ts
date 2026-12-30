/** Normaliza para buscar: sin acentos y en minúsculas ("Auditoría" encuentra "auditoria" y viceversa). */
export const sinAcentos = (value: string): string => value.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase();

/** ¿`haystack` contiene `needle`, ignorando mayúsculas y acentos? Un needle vacío coincide con todo. */
export const matches = (haystack: string, needle: string): boolean => sinAcentos(haystack).includes(sinAcentos(needle.trim()));
