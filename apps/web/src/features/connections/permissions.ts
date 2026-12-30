import { DB_PERMISOS, type DbPermiso } from '@aisd/core';
import { msg } from '../../i18n';

export const PERMISO_LABEL: Record<DbPermiso, string> = { funciones: msg('Funciones'), escritura: msg('Escritura'), sp: msg('SP'), linked: msg('Linked servers') };
export const PERMISO_AYUDA: Record<DbPermiso, string> = {
  funciones: msg('Permite usar funciones de la base dentro de una consulta. No cambian datos.'),
  escritura: msg('Permite INSERT, UPDATE, DELETE y MERGE en las bases del proyecto. Las bases de consulta y el resto del servidor siguen en solo lectura.'),
  sp: msg('Permite ejecutar los procedimientos propios de las bases a su alcance, no los de sistema. Un procedimiento puede escribir o usar linked servers por dentro: el MCP no lo controla.'),
  linked: msg('Permite leer a través de los linked servers de este host. Entran con su propio login y pueden llegar a producción.'),
};
export const PERMISOS_ORDEN: readonly DbPermiso[] = DB_PERMISOS;
