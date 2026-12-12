/**
 * What both drawers of a new or saved test share (TestDetail.tsx, ComponentTestDrawer.tsx): the
 * notice after a save, and closing a panel with edits that are not saved.
 */
import type { ReactNode } from 'react';
import useTranslation from '@/hooks/useTranslation';
import toast from '@/components/shared/Toast';
import useConfirm from '@/components/shared/useConfirm';
import type { TestSaved } from './testsApi';

/** A save's answer as one notice: what is not mocked yet comes first, it decides whether the test can pass. */
export function noticeOfSave(out: TestSaved, saved: string): void {
    if (out.hints?.length) toast.info(out.hints[0]);
    else toast.success(saved);
}

/**
 * Closing the panel with edits that are not saved asks first: they would be gone without a word.
 * Answers the close to give the drawer, and the dialog to render.
 */
export function useGuardedClose(dirty: boolean, onClose: () => void): { close: () => void; run: (then: () => void) => void; dialog: ReactNode } {
    const { t } = useTranslation();
    const { confirm, confirmDialog } = useConfirm();
    // Anything that leaves the panel (closing it, handing the test to the assistant) goes through here.
    const run = (then: () => void) => {
        if (!dirty) return then();
        void confirm({
            title: t('studio_tests.close_unsaved_title', 'Close without saving?'),
            description: t('studio_tests.close_unsaved_body', 'Your changes to this test are not saved. Closing throws them away.'),
            confirmLabel: t('studio_tests.close_unsaved_confirm', 'Throw away changes'),
            cancelLabel: t('studio_tests.close_unsaved_cancel', 'Keep editing'),
            destructive: true,
        }).then((ok) => { if (ok) then(); });
    };
    return { close: () => run(onClose), run, dialog: confirmDialog };
}

