import { useState, type FormEvent, type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { api, ApiError } from '../api/client';
import { t } from '../i18n';

const field = 'w-full rounded-lg border border-line-strong bg-panel px-3 py-2 font-mono text-sm text-ink outline-none focus:border-amber';

/** Pantalla que pide un código una vez; el servidor deja una cookie HttpOnly y la app sigue como siempre. */
export function TokenForm({ title, label, intro, children }: { title: string; label: string; intro: ReactNode; children?: ReactNode }) {
  const queryClient = useQueryClient();
  const [token, setToken] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (token.trim() === '') return;
    setSending(true);
    setError(null);
    try {
      await api.login(token.trim());
      setToken('');
      await queryClient.invalidateQueries();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : t('No se pudo conectar con el servidor.'));
    } finally {
      setSending(false);
    }
  };

  return (
    <main className="flex h-full items-center justify-center p-5">
      <form onSubmit={(e) => void submit(e)} aria-label={title} className="w-full max-w-md space-y-4 rounded-xl border border-line bg-panel p-6">
        <div className="space-y-1">
          <h1 className="text-lg font-bold">{'Hephaestus'}</h1>
          <p className="text-sm text-ink-soft">{intro}</p>
        </div>
        <div className="space-y-1">
          <label htmlFor="token-acceso" className="text-sm font-semibold">{label}</label>
          <input id="token-acceso" type="password" autoComplete="off" spellCheck={false} className={field} value={token} onChange={(e) => setToken(e.target.value)} />
        </div>
        {error !== null && <p role="alert" className="text-sm text-bad">{error}</p>}
        <button type="submit" disabled={sending || token.trim() === ''} className="w-full rounded-lg bg-amber px-3 py-2 text-sm font-bold text-on-amber disabled:cursor-not-allowed disabled:opacity-40">
          {sending ? t('Entrando…') : t('Entrar')}
        </button>
        {children}
      </form>
    </main>
  );
}
