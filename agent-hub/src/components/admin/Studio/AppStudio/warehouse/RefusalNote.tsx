/**
 * A refused read or request in the source wizard and the source panel: what went wrong as a
 * sentence, and the server's own text (what the source or the integration answered) under
 * "Details", the way the run log shows a failed load.
 */
import useTranslation from '@/hooks/useTranslation';
import type { Refusal } from './sourcesModel';

export default function RefusalNote({ refusal }: { refusal: Refusal }) {
    const { t } = useTranslation();
    return (
        <div className="flex flex-col gap-1 text-xs text-[var(--text-secondary)]" role="alert">
            <p>{refusal.text}</p>
            {refusal.details ? (
                <details className="text-[var(--text-tertiary)]">
                    <summary className="cursor-pointer">{t('studio_warehouse.runs.details', 'Details')}</summary>
                    <div className="break-words">{refusal.details}</div>
                </details>
            ) : null}
        </div>
    );
}
