import { useEffect, useReducer, useRef } from 'react';
import { appPath } from '../../api/base';
import { ACCESS_REQUIRED_EVENT } from '../../api/client';
import { initialStreamState, streamReducer, type Frame, type StreamState } from './stream-state';

const MAX_BACKOFF_MS = 10_000;
const CLOSE_NORMAL = 1000;
const CLOSE_NOT_FOUND = 4404;
/** La sesión terminó: reconectar no sirve, hay que volver a ingresar. */
const CLOSE_SESSION = 4401;

export function runSocketUrl(runId: string, desdeSeq: number, location: Pick<Location, 'protocol' | 'host' | 'pathname'> = window.location): string {
  const scheme = location.protocol === 'https:' ? 'wss' : 'ws';
  return `${scheme}://${location.host}${appPath(`/ws/runs/${encodeURIComponent(runId)}`, location)}?desdeSeq=${desdeSeq}`;
}

/**
 * Se suscribe al stream de un run: histórico + vivo, y reconecta con backoff pidiendo solo lo posterior
 * al último `seq` recibido. El servidor cierra con 1000 cuando el run termina (no hay que reconectar).
 */
export function useRunStream(runId: string | null): StreamState {
  const [state, dispatch] = useReducer(streamReducer, initialStreamState);
  const lastSeq = useRef(0);

  useEffect(() => {
    dispatch({ type: 'reset' });
    lastSeq.current = 0;
    if (runId === null) return;

    let disposed = false;
    let attempt = 0;
    let socket: WebSocket | null = null;
    let retryTimer: ReturnType<typeof setTimeout> | undefined;

    const connect = (): void => {
      socket = new WebSocket(runSocketUrl(runId, lastSeq.current));

      socket.onopen = () => {
        attempt = 0;
        // i18n-ignore: código de estado; se traduce al mostrarlo
        dispatch({ type: 'connection', value: 'en vivo' });
      };
      socket.onmessage = (message: MessageEvent<string>) => {
        const frame = JSON.parse(message.data) as Frame;
        if (frame.type === 'event') lastSeq.current = Math.max(lastSeq.current, frame.row.seq);
        dispatch({ type: 'frame', frame });
      };
      socket.onclose = (event) => {
        if (disposed) return;
        if (event.code === CLOSE_NORMAL) return void dispatch({ type: 'connection', value: 'cerrado' });
        if (event.code === CLOSE_NOT_FOUND) return void dispatch({ type: 'connection', value: 'no-encontrado' });
        if (event.code === CLOSE_SESSION) {
          window.dispatchEvent(new Event(ACCESS_REQUIRED_EVENT));
          return void dispatch({ type: 'connection', value: 'cerrado' });
        }
        dispatch({ type: 'connection', value: 'reconectando' });
        retryTimer = setTimeout(connect, Math.min(1000 * 2 ** attempt++, MAX_BACKOFF_MS));
      };
    };

    connect();
    return () => {
      disposed = true;
      clearTimeout(retryTimer);
      socket?.close();
    };
  }, [runId]);

  return state;
}
