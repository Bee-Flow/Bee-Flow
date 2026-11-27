import { X } from 'lucide-react';
import { useTranslation } from '@/hooks/useTranslation';
import { IconButton } from './IconButton';
import { cx, FOCUS_RING, TEXT_MD } from './cx';

/**
 * Toast: confirms a completed action, bottom centre, with Undo (or Open)
 * where possible. Never for an error that needs a decision: that is a
 * Banner or a Dialog. `placement="inline"` draws it in the flow (the gallery,
 * a test); the default floats at the bottom of the screen.
 */
interface ToastAction {
    label: string;
    onClick: () => void;
}

interface ToastProps {
    message: string;
    action?: ToastAction;
    onDismiss?: () => void;
    placement?: 'floating' | 'inline';
}

export function Toast({ message, action, onDismiss, placement = 'floating' }: ToastProps) {
    const { t } = useTranslation();
    return (
        <div
            role="status"
            aria-live="polite"
            className={cx(
                'flex max-w-[calc(100vw-32px)] items-center gap-3 rounded-[var(--ui-radius-lg)] bg-[var(--ui-text)] py-2 pl-4 pr-2 text-[var(--ui-bg-surface)] shadow-[var(--ui-shadow-float)] sm:max-w-[480px]',
                placement === 'floating' && 'fixed bottom-6 left-1/2 z-[60] -translate-x-1/2',
                TEXT_MD,
            )}
        >
            <p className="min-w-0 flex-1">{message}</p>
            {action && (
                <button
                    type="button"
                    onClick={action.onClick}
                    className={cx('shrink-0 rounded-[var(--ui-radius-sm)] px-2 py-1 font-semibold underline-offset-2 hover:underline', FOCUS_RING)}
                >
                    {action.label}
                </button>
            )}
            {onDismiss && (
                <IconButton
                    icon={X}
                    size="sm"
                    label={t('ui_kit.dismiss', 'Dismiss')}
                    onClick={onDismiss}
                    className="text-[var(--ui-bg-surface)] enabled:hover:bg-[color-mix(in_srgb,var(--ui-bg-surface)_16%,transparent)] enabled:hover:text-[var(--ui-bg-surface)]"
                />
            )}
        </div>
    );
}
