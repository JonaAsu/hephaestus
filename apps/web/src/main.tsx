import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { App } from './App';
import { openStartPage } from './app/router';
import { I18nProvider } from './i18n';
import { startPrefs } from './prefs/store';
import './index.css';

const queryClient = new QueryClient({
  // `networkMode: 'always'`: el servidor es de esta misma máquina. Con el modo por defecto, un «sin conexión» del navegador
  // (Wi-Fi que cae al suspender, VPN) pausa las consultas y la pantalla queda sin actualizarse aunque el servidor responda.
  defaultOptions: { queries: { retry: 1, refetchOnWindowFocus: false, networkMode: 'always' }, mutations: { networkMode: 'always' } },
});

const root = document.getElementById('root');
if (root === null) throw new Error('No se encontró #root'); // i18n-ignore: error de arranque para quien desarrolla, no es texto de la interfaz

startPrefs();
openStartPage();

createRoot(root).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <I18nProvider>
        <App />
      </I18nProvider>
    </QueryClientProvider>
  </StrictMode>,
);
