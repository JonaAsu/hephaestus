import { appPath } from '../api/base';

/** El ícono del tablero: el mismo archivo que usa el navegador como favicon (`public/favicon.svg`), una sola fuente. */
export function BrandMark({ size = 28, className = '' }: { size?: number; className?: string }) {
  return <img src={appPath('/favicon.svg')} width={size} height={size} alt="" aria-hidden="true" draggable={false} className={`shrink-0 select-none ${className}`} />;
}
