import { Eye, FlaskConical } from 'lucide-react';
import useTranslation from '@/hooks/useTranslation';
import { useEditorChrome } from '../editor/EditorChromeContext';

/** Direct editor navigation after the latest saved change. Both destinations
 * use the same permission and unsaved-role checks as the header controls. */
export default function ReplyActions({ hasCheck }: { hasCheck: boolean }) {
    const { t } = useTranslation();
    const chrome = useEditorChrome();
    if (!chrome?.openPreview && !chrome?.openTests) return null;
    return (
        <div className="studio-reply-actions flex flex-wrap gap-1.5 pt-1.5">
            {chrome.openPreview && <button type="button" onClick={chrome.openPreview}>
                <Eye size={14} aria-hidden />{t('studio_conversation.try_draft', 'Try the draft')}
            </button>}
            {!hasCheck && chrome.openTests && <button type="button" onClick={chrome.openTests}>
                <FlaskConical size={14} aria-hidden />{t('studio_conversation.open_checks', 'View tests')}
            </button>}
        </div>
    );
}
