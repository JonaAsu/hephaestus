import type { ReactNode } from 'react';
import { msg } from '../../i18n';
import type { Prefs } from '../../prefs/model';

export const THEMES: ReadonlyArray<{ value: Prefs['theme']; label: string; icon: ReactNode }> = [
  { value: 'fragua', label: msg('Fragua'), icon: <path d="M8 1.8c.6 2.4 3.9 3.8 3.9 7.4A3.9 3.9 0 0 1 8 13.9a3.9 3.9 0 0 1-3.9-4c0-1.5.8-2.5 1.6-3.3.3 1 .8 1.5 1.4 1.7C6.7 6 7 3.6 8 1.8z" strokeLinejoin="round" /> },
  {
    value: 'light',
    label: msg('Claro'),
    icon: (
      <>
        <circle cx="8" cy="8" r="2.8" />
        <path d="M8 1.5v1.5M8 13v1.5M1.5 8H3M13 8h1.5M3.4 3.4l1.1 1.1M11.5 11.5l1.1 1.1M3.4 12.6l1.1-1.1M11.5 4.5l1.1-1.1" strokeLinecap="round" />
      </>
    ),
  },
  { value: 'dark', label: msg('Oscuro'), icon: <path d="M13.2 9.6A5.6 5.6 0 0 1 6.4 2.8a5.6 5.6 0 1 0 6.8 6.8z" strokeLinejoin="round" /> },
  {
    value: 'system',
    label: msg('Sistema'),
    icon: (
      <>
        <rect x="1.8" y="2.8" width="12.4" height="8.4" rx="1.2" />
        <path d="M5.8 13.5h4.4" strokeLinecap="round" />
      </>
    ),
  },
];
