import { X } from 'lucide-react';
import { useId } from 'react';
import type { ReactNode } from 'react';
import { useTranslation } from '@/hooks/useTranslation';
import SharedModal from '@/components/shared/Modal';
import { Button } from '@/ui/Button';
import { IconButton } from '@/ui/IconButton';
import { cx, TEXT_MD } from '@/ui/cx';

/**
 * The subscriptions console's dialog skin — header, scrolling body, optional
 * footer — drawn inside the shared Modal, which owns the backdrop, Escape,
 * the focus trap and focus restore. `onClose` may be undefined (ConfirmModal
 * passes none while it is busy); then nothing closes it.
 *
 * Kept local rather than replaced by the kit's Dialog: callers lean on the
 * header-with-subtitle / free footer slots and a wider size, and ConfirmModal's
 * busy state must lock Escape and the backdrop (admin/modalOverlays.test.tsx
 * pins that). The look is the Dialog's: the dialog radius, one border, the
 * kit's buttons.
 */
interface ModalProps {
    open: boolean;
    onClose?: () => void;
    title?: ReactNode;
    subtitle?: ReactNode;
    children?: ReactNode;
    footer?: ReactNode;
    width?: string;
}

export function Modal({ open, onClose, title, subtitle, children, footer, width = 'max-w-md' }: ModalProps) {
    const { t } = useTranslation();
    const titleId = useId();

    return (
        <SharedModal
            open={open}
            onClose={() => onClose?.()}
            variant="bare"
            size="auto"
            zIndex={1000}
            labelledBy={title ? titleId : undefined}
            className={cx(width, 'overflow-hidden rounded-[var(--ui-radius-xl)] border border-[var(--ui-border)] bg-[var(--ui-bg-surface)] text-[var(--ui-text)] shadow-[var(--ui-shadow-float)]')}
        >
            <div className="flex items-start justify-between gap-4 px-6 pb-2 pt-5">
                <div className="min-w-0">
                    {title && <h2 id={titleId} className="m-0 truncate text-[length:var(--ui-text-lg)] font-semibold leading-[var(--ui-leading-lg)]">{title}</h2>}
                    {subtitle && <p className={cx('m-0 mt-0.5 text-[var(--ui-text-muted)]', TEXT_MD)}>{subtitle}</p>}
                </div>
                <IconButton icon={X} size="sm" onClick={onClose} label={t('admin_subscriptions.ui_close', 'Close')} />
            </div>
            <div className={cx('overflow-y-auto px-6 py-4', TEXT_MD)}>{children}</div>
            {footer && (
                <div className="flex justify-end gap-2 border-t border-[var(--ui-border)] px-6 py-4">
                    {footer}
                </div>
            )}
        </SharedModal>
    );
}

interface ConfirmModalProps {
    open: boolean;
    onClose: () => void;
    onConfirm: () => void;
    title?: ReactNode;
    message?: ReactNode;
    confirmLabel?: string;
    confirmTone?: 'danger' | 'primary';
    busy?: boolean;
}

export function ConfirmModal({ open, onClose, onConfirm, title, message, confirmLabel = undefined, confirmTone = 'danger', busy = false }: ConfirmModalProps) {
    const { t } = useTranslation();
    return (
        <Modal
            open={open}
            onClose={busy ? undefined : onClose}
            title={title}
            footer={
                <>
                    <Button variant="secondary" onClick={onClose} disabled={busy}>
                        {t('admin_subscriptions.ui_cancel', 'Cancel')}
                    </Button>
                    <Button variant={confirmTone === 'danger' ? 'danger' : 'primary'} onClick={onConfirm} disabled={busy}>
                        {busy ? t('admin_subscriptions.ui_working', 'Working…') : (confirmLabel ?? t('admin_subscriptions.ui_confirm', 'Confirm'))}
                    </Button>
                </>
            }
        >
            <p className="text-[var(--ui-text-muted)]">{message}</p>
        </Modal>
    );
}
