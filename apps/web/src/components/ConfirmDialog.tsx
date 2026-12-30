import { Modal } from './Modal';
import { t } from '../i18n';

interface ConfirmDialogProps {
  title: string;
  message: string;
  confirmLabel: string;
  onConfirm: () => void;
  onCancel: () => void;
}

export function ConfirmDialog({ title, message, confirmLabel, onConfirm, onCancel }: ConfirmDialogProps) {
  return (
    <Modal title={title} onClose={onCancel} widthClass="max-w-md" closeOnOutsideClick={false}>
      <p className="text-sm leading-relaxed text-ink-soft">{message}</p>
      <div className="mt-5 flex justify-end gap-2">
        <button type="button" data-autofocus onClick={onCancel} className="rounded-lg border border-line-strong px-4 py-2 text-sm font-semibold text-ink-soft hover:bg-overlay">
          {t('Cancelar')}
        </button>
        <button type="button" onClick={onConfirm} className="rounded-lg bg-amber px-4 py-2 text-sm font-bold text-on-amber hover:bg-amber-soft">
          {confirmLabel}
        </button>
      </div>
    </Modal>
  );
}
