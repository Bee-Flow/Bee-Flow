/**
 * Leaving a measure's panel with changes that are not saved asks first, as the test panel does:
 * a renamed measure used to be gone without a word once the panel closed. `run(then)` runs `then`
 * at once when nothing changed, else after the person chose to throw the changes away.
 */
import type { ReactNode } from 'react';
import useTranslation from '@/hooks/useTranslation';
import useConfirm from '@/components/shared/useConfirm';

export default function useUnsavedGuard(dirty: boolean): { run: (then: () => void) => void; dialog: ReactNode } {
    const { t } = useTranslation();
    const { confirm, confirmDialog } = useConfirm();
    const run = (then: () => void) => {
        if (!dirty) return then();
        void confirm({
            title: t('studio_measures.close_unsaved_title', 'Close without saving?'),
            description: t('studio_measures.close_unsaved_body', 'Your changes to this measure are not saved. Closing throws them away.'),
            confirmLabel: t('studio_measures.close_unsaved_confirm', 'Throw away changes'),
            cancelLabel: t('studio_measures.close_unsaved_cancel', 'Keep editing'),
            destructive: true,
        }).then((ok) => { if (ok) then(); });
    };
    return { run, dialog: confirmDialog };
}
