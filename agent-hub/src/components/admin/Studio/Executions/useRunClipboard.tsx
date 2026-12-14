import { useState } from 'react';
import { useTranslation } from '@/hooks/useTranslation';
import useCopyToClipboard from '@/hooks/useCopyToClipboard';
import FileFeedbackDialog from '@/components/automation/FileFeedbackDialog';
import { toast } from '@/components/shared/Toast';

function linkToRun(id: string) {
    const url = new URL(window.location.href);
    if (url.searchParams.get('run') !== id) url.searchParams.delete('step');
    url.searchParams.set('view', 'runs');
    url.searchParams.set('run', id);
    return url.toString();
}

/** The row and the open run offer the same link, even when clipboard
 * access is unavailable and the user has to copy it by hand. */
export function useRunClipboard() {
    const { t } = useTranslation();
    const { copy } = useCopyToClipboard();
    const [manual, setManual] = useState<{ title: string; value: string } | null>(null);
    const copyRun = async (id: string, kind: 'link' | 'id') => {
        const value = kind === 'link' ? linkToRun(id) : id;
        if (await copy(value)) {
            toast.success(kind === 'link'
                ? t('automation_library.run_link_copied', 'Run link copied.')
                : t('automation_library.run_id_copied', 'Run ID copied.'));
            return;
        }
        const title = kind === 'link' ? t('studio_misc.runbar.copy_link', 'Copy link') : t('studio_misc.runrow.copy_id', 'Copy run id');
        setManual({ title, value });
    };
    const manualCopy = manual && (
        <FileFeedbackDialog feedback={{ kind: 'clipboard', id: manual.value, label: manual.title }} onClose={() => setManual(null)} />
    );
    return { copyRun, manualCopy };
}
