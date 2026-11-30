import type React from 'react';
import { useId } from 'react';
import Modal from '@/components/shared/Modal';
import { useTranslation } from '@/hooks/useTranslation';
import { Button } from './Button';
import { cx, TEXT_MD } from './cx';

/**
 * Dialog: one decision or one short form that fits the screen without
 * scrolling (create a project, share, confirm a delete). A title, the body,
 * and on the right Cancel and one primary action. Escape and Cancel close it;
 * the focus goes back to what opened it (the dialog stack in
 * components/shared/Modal does the trapping and the restoring).
 */
interface DialogAction {
    label: string;
    onClick: () => void;
    busy?: boolean;
    disabled?: boolean;
    /** 'danger' only for a destructive confirmation. */
    tone?: 'primary' | 'danger';
}

interface DialogProps {
    open: boolean;
    onClose: () => void;
    title: string;
    /** One sentence under the title. */
    description?: string;
    children?: React.ReactNode;
    primary?: DialogAction;
    /** "Cancel" by default. */
    cancelLabel?: string;
}

export function Dialog({ open, onClose, title, description, children, primary, cancelLabel }: DialogProps) {
    const { t } = useTranslation();
    const titleId = useId();
    const isDanger = primary?.tone === 'danger';
    return (
        <Modal
            open={open}
            onClose={onClose}
            variant="bare"
            size="auto"
            labelledBy={titleId}
            role={isDanger ? 'alertdialog' : 'dialog'}
            disableEscapeClose={primary?.busy}
            className="max-w-[480px]"
        >
            <div className="flex max-h-[90vh] flex-col gap-4 overflow-y-auto rounded-[var(--ui-radius-xl)] border border-[var(--ui-border)] bg-[var(--ui-bg-surface)] p-6 text-[var(--ui-text)] shadow-[var(--ui-shadow-float)]">
                <header className="flex flex-col gap-1">
                    <h2 id={titleId} className="text-[length:var(--ui-text-xl)] font-semibold leading-[var(--ui-leading-xl)]">{title}</h2>
                    {description && <p className={cx('text-[var(--ui-text-muted)]', TEXT_MD)}>{description}</p>}
                </header>
                {children && <div className={TEXT_MD}>{children}</div>}
                <footer className="flex flex-wrap justify-end gap-2 pt-2">
                    <Button variant="secondary" onClick={onClose} disabled={primary?.busy}>{cancelLabel ?? t('ui_kit.cancel', 'Cancel')}</Button>
                    {primary && (
                        <Button
                            variant={isDanger ? 'danger' : 'primary'}
                            onClick={primary.onClick}
                            busy={primary.busy}
                            disabled={primary.disabled}
                        >
                            {primary.label}
                        </Button>
                    )}
                </footer>
            </div>
        </Modal>
    );
}
