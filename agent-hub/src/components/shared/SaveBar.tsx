import type { ReactNode } from 'react';
import { Button } from '@/ui/Button';
import { TEXT_SM } from '@/ui/cx';
import useLeaveGuard from '@/components/shared/useLeaveGuard';
import type { LeaveGuardTexts, SetLeaveGuard } from '@/components/shared/useLeaveGuard';
import useTranslation from '@/hooks/useTranslation';

interface SaveBarMessage {
    type: 'success' | 'error';
    text: ReactNode;
}

export interface SaveBarProps {
    /** The form differs from what is stored. */
    dirty: boolean;
    saving?: boolean;
    onSave: () => void;
    /** Shows a Discard button that puts the form back. */
    onDiscard?: () => void;
    /** The outcome of the last save; shown instead of "unsaved changes". */
    message?: SaveBarMessage | null;
    /** Save cannot run (invalid form). */
    disabled?: boolean;
    saveLabel?: ReactNode;
    /** Stick to the top of the scroller (long pages) or to the bottom (a form's footer). Default top. */
    position?: 'top' | 'bottom';
    /** Show the bar while clean too (a page whose only Save is this bar). Default false: it appears with the first edit. */
    alwaysVisible?: boolean;
    /** Ask before the tab closes, and before the host navigates when it passes `setLeaveGuard`. Default true. */
    guardLeave?: boolean;
    setLeaveGuard?: SetLeaveGuard | null;
    leaveTexts?: LeaveGuardTexts;
    className?: string;
}

const POSITION = {
    top: 'sticky top-0 mb-4',
    bottom: 'sticky bottom-0 mt-4',
} as const;

function BarStatus({ message, dirty }: { message?: SaveBarMessage | null; dirty: boolean }) {
    const { t } = useTranslation();
    if (message) {
        const ink = message.type === 'success' ? 'text-[var(--ui-success)]' : 'text-[var(--ui-danger)]';
        return (
            <span role="status" aria-live="polite" className={`flex items-center gap-1.5 font-medium ${TEXT_SM} ${ink}`}>
                {message.text}
            </span>
        );
    }
    if (!dirty) return null;
    return (
        <span className={`flex items-center gap-1.5 font-medium text-[var(--ui-warning)] ${TEXT_SM}`}>
            <span aria-hidden="true" className="size-2 shrink-0 rounded-full bg-[var(--ui-warning)]" />
            {t('admin_ui.unsaved', 'Unsaved changes')}
        </span>
    );
}

function BarActions({ dirty, saving, onSave, onDiscard, disabled, saveLabel }: Pick<SaveBarProps, 'dirty' | 'saving' | 'onSave' | 'onDiscard' | 'disabled' | 'saveLabel'>) {
    const { t } = useTranslation();
    return (
        <>
            {onDiscard && dirty && (
                <Button variant="ghost" size="sm" onClick={onDiscard} disabled={saving}>
                    {t('admin_ui.discard', 'Discard')}
                </Button>
            )}
            <Button variant="primary" size="sm" onClick={onSave} busy={!!saving} disabled={!!disabled || !dirty}>
                {saving ? t('common.saving', 'Saving…') : (saveLabel ?? t('admin_ui.save_changes', 'Save changes'))}
            </Button>
        </>
    );
}

/**
 * The sticky save bar of a long form (Organisation's bar, generalised): a
 * bordered surface on the card radius, no shadow; the state of the edit on
 * the left, Discard (ghost) and Save (ui/Button primary) on the right, and the
 * Compliance leave guard while there is something to lose. It appears with
 * the first edit (or a save's outcome) unless `alwaysVisible`.
 */
export default function SaveBar(props: SaveBarProps) {
    const { dirty, saving = false, message = null, position = 'top', guardLeave = true, className = '' } = props;
    const confirmDialog = useLeaveGuard(guardLeave && dirty && !saving, props.setLeaveGuard, props.leaveTexts);
    const visible = props.alwaysVisible || dirty || saving || !!message;
    return (
        <>
            {visible && (
                <div className={`${POSITION[position]} z-10 flex flex-wrap items-center gap-3 rounded-[var(--ui-radius-lg)] border border-[var(--ui-border)] bg-[var(--ui-bg-surface)] px-4 py-2.5 ${className}`}>
                    <BarStatus message={message} dirty={dirty} />
                    <div className="flex-1" />
                    <BarActions {...props} saving={saving} />
                </div>
            )}
            {confirmDialog}
        </>
    );
}
