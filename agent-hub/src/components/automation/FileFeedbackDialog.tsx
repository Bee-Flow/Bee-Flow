import { useRef } from 'react';
import { useTranslation } from '@/hooks/useTranslation';
import Modal from '../shared/Modal';
import type { FileFeedback } from './useAutomationFiles';

/** Warnings must remain available long enough to read and copy every item. */
export default function FileFeedbackDialog({ feedback, onClose }: { feedback: FileFeedback; onClose: () => void }) {
    const { t } = useTranslation();
    const input = useRef<HTMLInputElement>(null);
    const copyLabel = feedback.kind === 'clipboard' ? feedback.label : null;
    const titles = {
        clipboard: copyLabel || t('automation_library.copy_id', 'Copy automation ID'),
        export: t('automation_library.exported', 'Export ready'),
        import: t('automation_library.imported', 'Imported as a draft.'),
        refused: t('automation_library.refused', 'Could not import the automation'),
    };
    const descriptions = {
        clipboard: copyLabel
            ? t('automation_library.copy_manual', 'Clipboard access is unavailable. Select and copy the text below.')
            : t('automation_library.copy_failed', 'Clipboard access is unavailable. Select and copy the ID below.'),
        export: t('automation_library.export_notes', 'Check what changed in the file before you share it. The original automation is unchanged.'),
        import: t('automation_library.review', 'Review these items before you activate the automation.'),
        refused: t('automation_library.fix_import', 'Check the file and try again.'),
    };
    return (
        <Modal
            open size="md" zIndex={1000} title={titles[feedback.kind]} description={descriptions[feedback.kind]}
            onClose={onClose} initialFocus={input}
            footer={
                <button type="button" className="min-h-9 rounded-lg px-4 text-sm font-medium bg-[var(--accent-primary)] text-[var(--accent-primary-fg)]" onClick={onClose}>
                    {t('automations.library.close', 'Close')}
                </button>
            }
        >
            {feedback.kind === 'clipboard' ? (
                <input
                    ref={input} readOnly aria-label={titles.clipboard} value={feedback.id} onFocus={event => event.currentTarget.select()}
                    className="w-full px-3 py-2 rounded-lg text-sm font-mono border border-[var(--border-default)] bg-[var(--bg-secondary)]"
                />
            ) : (
                <ul className="m-0 pl-5 text-sm text-[var(--text-primary)] list-disc space-y-3 [overflow-wrap:anywhere] max-h-[45vh] overflow-auto">
                    {feedback.messages.map(message => <li key={message}>{message}</li>)}
                </ul>
            )}
        </Modal>
    );
}
