import { History, TriangleAlert } from 'lucide-react';
import { useTranslation } from '@/hooks/useTranslation';

interface Result {
    status?: string | null;
    parentStepId?: unknown;
    output?: unknown;
    dataHidden?: unknown;
}

export interface PreviewCounts {
    reused: number;
    missing: number;
}

/** Count settled top-level results on the canvas, without reading or naming their values. */
export function previewCounts(steps: Iterable<Result>): PreviewCounts | null {
    let reused = 0;
    let missing = 0;
    for (const { status, parentStepId, output, dataHidden } of steps) {
        if (status !== 'success' || parentStepId || dataHidden || !output || typeof output !== 'object') continue;
        if ('_dryRunFallback' in output && output._dryRunFallback === 'no_recording') missing++;
        if ('_dryRunRecorded' in output && (output._dryRunRecorded === true || output._dryRunRecorded === 'receipt')) reused++;
    }
    return reused || missing ? { reused, missing } : null;
}

export default function PreviewSummary({ counts }: { counts: PreviewCounts }) {
    const { t } = useTranslation();
    return (
        <span className="flex flex-wrap gap-x-3 gap-y-1 text-xs tabular-nums text-[var(--text-secondary)]">
            {counts.reused > 0 && <span className="inline-flex items-center gap-1">
                <History size={13} aria-hidden />{t('automation_history.reused_count', 'From previous run · {count}', { count: counts.reused })}
            </span>}
            {counts.missing > 0 && <span className="inline-flex items-center gap-1 text-[var(--warning-ink)]">
                <TriangleAlert size={13} aria-hidden />{t('automation_history.missing_count', 'No matching result · {count}', { count: counts.missing })}
            </span>}
        </span>
    );
}
