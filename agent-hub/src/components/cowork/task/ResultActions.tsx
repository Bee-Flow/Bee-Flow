/** What can be done with a result that is read: copy it, or look at the runs before it. */
import { useEffect, useState } from 'react';
import { Check, Copy, History } from 'lucide-react';
import type { TranslateFn } from '@/hooks/useTranslation';
import { copyText } from '@/utils/copyText';
import { LINK_INLINE } from '../coworkUi';

const SAID_MS = 2500;

export default function ResultActions({ markdown, onRuns, t }: { markdown: string; onRuns?: () => void; t: TranslateFn }) {
    const [said, setSaid] = useState<'copied' | 'failed' | null>(null);
    useEffect(() => {
        if (!said) return undefined;
        const timer = window.setTimeout(() => setSaid(null), SAID_MS);
        return () => window.clearTimeout(timer);
    }, [said]);
    const copy = () => { copyText(markdown, { fallbackOnReject: true }).then(() => setSaid('copied'), () => setSaid('failed')); };
    const words = { copied: t('cowork_task.result.copied', 'Copied'), failed: t('cowork_task.result.copy_failed', 'Could not copy it') };
    return <div className="flex flex-wrap items-center gap-1 -ml-2">
        {markdown && <button type="button" className={LINK_INLINE} onClick={copy}>
            {said === 'copied' ? <Check aria-hidden="true" size={15} /> : <Copy aria-hidden="true" size={15} />}<span role="status">{said ? words[said] : t('cowork_task.result.copy', 'Copy')}</span>
        </button>}
        {onRuns && <button type="button" className={LINK_INLINE} onClick={onRuns}><History aria-hidden="true" size={15} />{t('cowork_task.runs.heading', 'Earlier runs')}</button>}
    </div>;
}
