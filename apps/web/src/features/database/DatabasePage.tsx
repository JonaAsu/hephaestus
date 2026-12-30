import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, type DbMotor, type TransferResult } from '../../api/client';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { Toggle } from '../../components/Toggle';
import { formatBytes } from '../sessions/sessions-model';
import { msg, plural, t } from '../../i18n';

const field = 'w-full rounded-lg border border-line-strong bg-panel px-3 py-2 text-sm text-ink outline-none focus:border-amber';
const label = 'mb-1 block text-xs font-semibold text-ink-soft';
const button = 'rounded-lg border border-line-strong px-3 py-1.5 text-sm font-semibold text-ink-soft hover:bg-overlay hover:text-ink disabled:cursor-not-allowed disabled:opacity-40';
const primary = 'rounded-lg bg-amber px-3.5 py-1.5 text-sm font-bold text-on-amber hover:bg-amber-soft disabled:opacity-50';

const MOTOR_LABEL: Record<DbMotor, string> = { sqlite: msg('SQLite (archivo local)'), postgres: msg('PostgreSQL (servidor)') };

/**
 * Módulo Base de datos: motor activo, conexión a Postgres (contraseña cifrada con la clave local),
 * migraciones sobre la base creada, traslado de datos en ambos sentidos y elección del motor.
 */
/** `embedded`: dentro de Configuración (la pestaña pone el scroll y el marco; el título pasa a ser de sección). */
export function DatabasePage({ embedded = false }: { embedded?: boolean } = {}) {
  const Heading = embedded ? 'h2' : 'h1';
  const queryClient = useQueryClient();
  const status = useQuery({ queryKey: ['db'], queryFn: api.dbStatus });

  const [form, setForm] = useState<{ host: string; port: string; database: string; user: string; password: string; ssl: boolean } | null>(null);
  const [notice, setNotice] = useState<{ tipo: 'ok' | 'error'; texto: string } | null>(null);
  const [confirmReplace, setConfirmReplace] = useState<DbMotor | null>(null);

  const refresh = () => void queryClient.invalidateQueries({ queryKey: ['db'] });
  const ok = (texto: string) => setNotice({ tipo: 'ok', texto });
  const fail = (error: Error) => setNotice({ tipo: 'error', texto: error.message });

  const save = useMutation({
    mutationFn: () =>
      api.dbSavePostgres({
        host: form!.host,
        port: Number(form!.port),
        database: form!.database,
        user: form!.user,
        ...(form!.password === '' ? {} : { password: form!.password }),
        ssl: form!.ssl,
      }),
    onSuccess: () => {
      setForm(null);
      ok(t('Conexión guardada. La contraseña queda cifrada con la clave local (data/.dbkey): no se guarda ni viaja en claro.'));
      refresh();
    },
    onError: fail,
  });

  const test = useMutation({
    mutationFn: api.dbTestPostgres,
    onSuccess: (result) => {
      if (result.ok) {
        const m = result.migraciones!;
        const params = { version: result.version ?? '', aplicadas: m.aplicadas, total: m.total };
        ok(m.aplicadas < m.total ? t('Conexión OK · PostgreSQL {version} · migraciones {aplicadas}/{total} (corré «Migrar esquema»)', params) : t('Conexión OK · PostgreSQL {version} · migraciones {aplicadas}/{total}', params));
      } else setNotice({ tipo: 'error', texto: result.error ?? t('Falló la conexión.') });
    },
    onError: fail,
  });

  const migrate = useMutation({
    mutationFn: api.dbMigrate,
    onSuccess: (r) => {
      ok(r.aplicadas === 0 ? t('El esquema ya estaba al día ({total}/{total}).', { total: r.total }) : plural(r.aplicadas, 'Esquema migrado: {n} migración aplicada (total {total}).', 'Esquema migrado: {n} migraciones aplicadas (total {total}).', { total: r.total }));
    },
    onError: fail,
  });

  const transfer = useMutation({
    mutationFn: (input: { destino: DbMotor; reemplazar?: boolean }) => api.dbTransfer(input),
    onSuccess: (r: TransferResult) => {
      ok(t('Datos trasladados {origen} → {destino}: {total} filas en {segundos} s. Para USAR el destino, cambiá el motor y reiniciá.', { origen: t(MOTOR_LABEL[r.origen]), destino: t(MOTOR_LABEL[r.destino]), total: r.total, segundos: Math.round(r.ms / 100) / 10 }));
    },
    onError: (error, variables) => {
      // 409 con el destino ocupado: se ofrece reemplazar, con confirmación explícita.
      if (error.message.includes('reemplazar')) setConfirmReplace(variables.destino);
      else fail(error);
    },
  });

  const motor = useMutation({
    mutationFn: api.dbSetMotor,
    onSuccess: (r) => {
      ok(r.requiereReinicio ? t('Motor elegido: {motor}. Se aplica al REINICIAR el servidor (pnpm start).', { motor: t(MOTOR_LABEL[r.motor]) }) : t('Motor: {motor} (ya es el activo).', { motor: t(MOTOR_LABEL[r.motor]) }));
      refresh();
    },
    onError: fail,
  });

  const data = status.data;
  const pending = save.isPending || test.isPending || migrate.isPending || transfer.isPending || motor.isPending;
  const destino: DbMotor = data?.motor === 'postgres' ? 'sqlite' : 'postgres';

  const openForm = () =>
    setForm({
      host: data?.postgres.host ?? '',
      port: String(data?.postgres.port ?? 5432),
      database: data?.postgres.database ?? '',
      user: data?.postgres.user ?? '',
      password: '',
      ssl: data?.postgres.ssl ?? false,
    });

  return (
    <div className={embedded ? '' : 'h-full overflow-y-auto p-3 sm:p-5'}>
      <div className={embedded ? 'max-w-3xl space-y-5' : 'mx-auto max-w-3xl space-y-5'}>
        <div>
          <Heading className="text-lg font-bold">{t('Base de datos')}</Heading>
          <p className="text-sm text-ink-soft">{t('El motor donde vive todo (tareas, ejecuciones, configuración) y el traslado entre SQLite y PostgreSQL.')}</p>
        </div>

        {notice && (
          <div role={notice.tipo === 'error' ? 'alert' : 'status'} className={`flex items-start gap-3 rounded-lg border px-3 py-2 text-sm ${notice.tipo === 'error' ? 'border-bad/40 bg-bad/10 text-bad' : 'border-ok/40 bg-ok/10 text-ok'}`}>
            <p className="min-w-0 flex-1">{notice.texto}</p>
            <button type="button" onClick={() => setNotice(null)} className="text-xs underline">{t('Cerrar')}</button>
          </div>
        )}
        {status.isError && <p role="alert" className="text-sm text-bad">{t('No se pudo leer el estado:')} {status.error.message}</p>}

        {data && (
          <>
            <section aria-label={t('Motor activo')} className="space-y-3 rounded-xl border border-line bg-panel p-5">
              <div className="flex flex-wrap items-center gap-3">
                <h2 className="text-base font-bold">{t('Motor activo')}</h2>
                <span className="rounded-full border border-run/40 bg-run/10 px-2.5 py-0.5 text-xs font-semibold text-run">{t(MOTOR_LABEL[data.motor])}</span>
                <span className="grow" />
                <button
                  type="button"
                  disabled={pending || (destino === 'postgres' && !data.postgres.configurado)}
                  onClick={() => motor.mutate(destino)}
                  className={button}
                  title={t('Escribe data/db.json; el cambio se aplica al reiniciar el servidor')}
                >
                  {t('Usar {motor}', { motor: t(MOTOR_LABEL[destino]) })}
                </button>
              </div>
              <p className="font-mono text-xs text-ink-mute">
                {/* i18n-ignore: nombre propio del motor */}
                SQLite: {data.sqlite.ruta} {data.sqlite.bytes !== null && `· ${formatBytes(data.sqlite.bytes)}`}
              </p>
              <p className="text-xs leading-relaxed text-ink-mute">
                {t('El motor elegido se aplica en el próximo arranque (cambiar de base con el worker vivo no es seguro). Elegir no traslada datos: eso es el paso «Trasladar datos».')}
              </p>
            </section>

            <section aria-label={t('Conexión a PostgreSQL')} className="space-y-3 rounded-xl border border-line bg-panel p-5">
              <div className="flex flex-wrap items-center gap-3">
                {/* i18n-ignore: nombre propio del motor */}
                <h2 className="text-base font-bold">PostgreSQL</h2>
                {data.postgres.configurado ? (
                  <span className="font-mono text-xs text-ink-soft">
                    {data.postgres.user}@{data.postgres.host}:{data.postgres.port}/{data.postgres.database}
                    {data.postgres.ssl ? ' · ssl' : ''}
                  </span>
                ) : (
                  <span className="text-xs text-ink-mute">{t('sin configurar')}</span>
                )}
                <span className="grow" />
                {form === null && (
                  <button type="button" className={button} onClick={openForm}>
                    {data.postgres.configurado ? t('Editar conexión') : t('Configurar conexión')}
                  </button>
                )}
              </div>

              {form !== null && (
                <form
                  className="space-y-3"
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (!save.isPending) save.mutate();
                  }}
                >
                  <div className="grid gap-3 sm:grid-cols-2">
                    <div>
                      <label htmlFor="db-host" className={label}>{t('Host')}</label>
                      <input id="db-host" className={`${field} font-mono`} placeholder={t('ip-o-host-del-servidor')} value={form.host} onChange={(e) => setForm({ ...form, host: e.target.value })} />
                      <p className="mt-1 text-xs text-ink-mute">{t('Si es el servidor por WireGuard, la VPN tiene que estar activa.')}</p>
                    </div>
                    <div>
                      <label htmlFor="db-port" className={label}>{t('Puerto')}</label>
                      <input id="db-port" inputMode="numeric" className={`${field} font-mono`} value={form.port} onChange={(e) => setForm({ ...form, port: e.target.value })} />
                    </div>
                    <div>
                      <label htmlFor="db-name" className={label}>{t('Base')}</label>
                      <input id="db-name" className={`${field} font-mono`} value={form.database} onChange={(e) => setForm({ ...form, database: e.target.value })} />
                      <p className="mt-1 text-xs text-ink-mute">{t('Debe existir: creala con CREATE DATABASE.')}</p>
                    </div>
                    <div>
                      <label htmlFor="db-user" className={label}>{t('Usuario')}</label>
                      <input id="db-user" className={`${field} font-mono`} value={form.user} onChange={(e) => setForm({ ...form, user: e.target.value })} />
                    </div>
                    <div>
                      <label htmlFor="db-pass" className={label}>{t('Contraseña')}</label>
                      <input
                        id="db-pass"
                        type="password"
                        autoComplete="new-password"
                        className={`${field} font-mono`}
                        placeholder={data.postgres.passwordGuardada ? t('(guardada: vacío la conserva si no cambiás host, puerto ni usuario)') : ''}
                        value={form.password}
                        onChange={(e) => setForm({ ...form, password: e.target.value })}
                      />
                      <p className="mt-1 text-xs text-ink-mute">{t('Se guarda cifrada (AES-256-GCM) con la clave local data/.dbkey. Nunca viaja de vuelta a la interfaz.')}</p>
                    </div>
                    <label className="flex items-center gap-2.5 self-end pb-2 text-sm">
                      <Toggle label={t('Exigir SSL')} checked={form.ssl} onChange={(ssl) => setForm({ ...form, ssl })} />
                      {t('Exigir SSL')}
                    </label>
                  </div>
                  <div className="flex gap-2">
                    <button type="submit" disabled={save.isPending} className={primary}>
                      {save.isPending ? t('Guardando…') : t('Guardar conexión')}
                    </button>
                    <button type="button" className={button} onClick={() => setForm(null)}>
                      {t('Cancelar')}
                    </button>
                  </div>
                </form>
              )}

              {data.postgres.configurado && form === null && (
                <div className="flex flex-wrap gap-2">
                  <button type="button" disabled={pending} className={button} onClick={() => test.mutate()}>
                    {test.isPending ? t('Probando…') : t('Probar conexión')}
                  </button>
                  <button type="button" disabled={pending} className={button} onClick={() => migrate.mutate()} title={t('Crea/actualiza las tablas en la base de Postgres (debe existir la base)')}>
                    {migrate.isPending ? t('Migrando…') : t('Migrar esquema')}
                  </button>
                </div>
              )}
            </section>

            <section aria-label={t('Trasladar datos')} className="space-y-3 rounded-xl border border-line bg-panel p-5">
              <h2 className="text-base font-bold">{t('Trasladar datos')}</h2>
              <p className="text-sm leading-relaxed text-ink-soft">
                {t('Copia TODO (tareas, ejecuciones, eventos, configuración) del motor activo ({origen}) hacia {destino}, tabla por tabla y verificando los conteos. Con runs en ejecución se rechaza. El origen no se toca.', {
                  origen: t(MOTOR_LABEL[data.motor]),
                  destino: t(MOTOR_LABEL[destino]),
                })}
              </p>
              <button
                type="button"
                disabled={pending || (destino === 'postgres' && !data.postgres.configurado)}
                onClick={() => transfer.mutate({ destino })}
                className={primary}
              >
                {transfer.isPending ? t('Trasladando…') : t('Trasladar a {motor}', { motor: t(MOTOR_LABEL[destino]) })}
              </button>
            </section>
          </>
        )}

        {confirmReplace !== null && (
          <ConfirmDialog
            title={t('El destino ya tiene datos')}
            message={t('La base {motor} de destino no está vacía. Reemplazar BORRA todo lo que tenga y copia lo del motor activo. No se puede deshacer.', { motor: t(MOTOR_LABEL[confirmReplace]) })}
            confirmLabel={t('Reemplazar y trasladar')}
            onConfirm={() => {
              transfer.mutate({ destino: confirmReplace, reemplazar: true });
              setConfirmReplace(null);
            }}
            onCancel={() => setConfirmReplace(null)}
          />
        )}
      </div>
    </div>
  );
}
