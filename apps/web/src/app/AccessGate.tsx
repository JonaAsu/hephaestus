import { useEffect, type ReactNode } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ACCESS_REQUIRED_EVENT, api } from '../api/client';
import { t, tn } from '../i18n';
import { TokenForm } from './TokenForm';

/**
 * Puerta de acceso para cuando la UI se abre desde otra máquina (por WireGuard): pide el token una vez, el servidor
 * deja una cookie HttpOnly y la app sigue como siempre. Desde esta misma máquina nunca aparece.
 */
export function AccessGate({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();
  const access = useQuery({ queryKey: ['acceso'], queryFn: api.access, retry: false });

  // Cualquier 401 en medio de la sesión (cookie vencida, token rotado) vuelve a mostrar la puerta.
  useEffect(() => {
    const onRequired = () => void queryClient.invalidateQueries({ queryKey: ['acceso'] });
    window.addEventListener(ACCESS_REQUIRED_EVENT, onRequired);
    return () => window.removeEventListener(ACCESS_REQUIRED_EVENT, onRequired);
  }, [queryClient]);


  // Hasta saber si hay que ingresar no se dibuja nada: la app pediría datos que van a dar 401.
  if (access.isPending) return null;
  // Si no se pudo averiguar (servidor viejo sin /acceso, o caído) se muestra la app: ella informa sus errores.
  if (access.data === undefined || !access.data.requerido || access.data.autenticado) return <>{children}</>;

  return (
    <TokenForm
      title={t('Acceso remoto')}
      label={t('Token de acceso')}
      intro={tn('Estás entrando desde otra máquina. Pegá el token de acceso: en el equipo que corre el tablero, {comando} lo muestra.', {
        comando: <code className="font-mono">{'pnpm acceso'}</code>,
      })}
    />
  );
}
