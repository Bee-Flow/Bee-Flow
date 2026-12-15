import type { RunRowData } from '@/api/queries/automation/runs';
import { mayEditRun, mayStartRun } from '@/api/queries/automation/runAccess';
import type { TranslateFn } from '@/hooks/useTranslation';
import { runPhase } from './runPhase';

type RetryOptions = { title: string; description: string; confirmLabel: string; cancelLabel: string; destructive: boolean };

/** Server: replayFacts. Legacy preview rows may only record a trigger kind. */
export function isPreview(run: RunRowData) {
    return runPhase(run).isDry || run.profile?.effects === 'simulated' || run.mode === 'dry_run' || run.triggerKind === 'dry_run';
}

/** The retry endpoint starts the WHOLE flow. Partial runs belong in the editor. */
export function offersFullRetry(run: RunRowData, hidden = false) {
    const { profile } = run;
    if (hidden || run.dataHidden || profile?.stopAfterStepId || profile?.pauses === 'harness'
        || profile?.origin === 'builder_step' || run.triggerKind === 'manual_step') return false;
    return !(runPhase(run).isTest || run.isTest || isPreview(run)) || mayEditRun(run);
}

/** A preview starts from a complete, readable run. The server checks every leg again. */
export function canPreviewValues(run: RunRowData) {
    return mayEditRun(run) && offersFullRetry(run) && !isPreview(run)
        && run.connectionsMode !== 'caller' && runPhase(run).terminal;
}

/** A real test still writes data. The starter needs to know what could repeat. */
export async function confirmRetry(t: TranslateFn, ask: (options: RetryOptions) => Promise<unknown>, run: RunRowData) {
    if (!mayStartRun(run) || !offersFullRetry(run) || !runPhase(run).terminal) return false;
    if (isPreview(run)) return true;
    const test = runPhase(run).isTest || run.isTest;
    const working = test && run.profile?.copy !== 'live';
    return await ask({
        title: t('automation_canvas.repeat_title', 'Run the entire automation again?'),
        description: working
            ? t('automation_canvas.repeat_test', 'This test uses the latest saved draft and the same input. It can send real messages and write data again.')
            : t('automation_canvas.repeat_live', 'This starts at the beginning with the same input and the current live version. Messages may be sent and data written again.'),
        confirmLabel: t('automation_canvas.repeat_confirm', 'Run from the start'),
        cancelLabel: t('automation_canvas.repeat_cancel', 'Cancel'),
        destructive: true,
    }) === true;
}
