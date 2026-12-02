import type { CoworkItem } from '@/api/cowork.types';
import type { TranslateFn } from '@/hooks/useTranslation';
import { heldWords, type HeldBy } from './CoworkTaskHeader';
import { oneOffRan } from '@/utils/coworkTaskState';
import { runEffectWords } from './actionWords';
import { BTN_PRIMARY, BTN_QUIET, META, ROW_ACTIONS } from './taskUi';
import { useAsked } from './useAsked';
import type { TaskActions } from './useTaskActions';
import type { PlanState } from '@/api/coworkPlan.types';

export type TaskOperation = 'run' | 'pause' | 'resume';

function operationLabel(operation: TaskOperation, t: TranslateFn) {
    switch (operation) {
        case 'run': return t('cowork_task.action.run_now', 'Run now');
        case 'pause': return t('cowork_task.action.pause', 'Pause');
        case 'resume': return t('cowork_task.action.resume', 'Resume');
    }
}

function unavailable(operation: TaskOperation, item: CoworkItem, heldBy: HeldBy, t: TranslateFn) {
    if (heldBy === 'live' || (operation === 'run' && heldBy)) return heldWords(heldBy, t);
    if (operation === 'run' && item.triggerKind === 'app_event') return t('cowork_task.held.by_mail', 'It starts when a new e-mail arrives, so it cannot be started by hand.');
    if (operation === 'pause' && item.isActive !== false && oneOffRan(item)) return t('cowork_task.operation.ran_once', 'This one-off assignment has already run, so there is nothing left to pause.');
    if (operation === 'pause' && item.isActive === false) return t('cowork_task.operation.already_paused', 'This assignment is already paused.');
    if (operation === 'resume' && item.isActive === true) return t('cowork_task.operation.already_active', 'This assignment is already active.');
    return null;
}

function question(operation: TaskOperation, title: string, t: TranslateFn) {
    switch (operation) {
        case 'run': return t('cowork_task.operation.run', 'Run “{title}” once now using its current settings?', {title});
        case 'pause': return t('cowork_task.operation.pause', 'Pause future runs of “{title}”?', {title});
        case 'resume': return t('cowork_task.operation.resume', 'Let “{title}” run again on its usual trigger?', {title});
    }
}

/** What was asked of Bee, or by a button, and reaches beyond its owner, is only done once they confirm it here. */
export default function CoworkOperationReview({operation, item, plan, heldBy, actions, onDone, t}: {
    operation: TaskOperation; item: CoworkItem; plan: PlanState | undefined; heldBy: HeldBy; actions: TaskActions; onDone: () => void; t: TranslateFn;
}) {
    const asked = useAsked(onDone);
    const why = unavailable(operation, item, heldBy, t);
    if (why) return <div {...asked} className="grid justify-items-start gap-3 outline-none">
        <p role="status">{why}</p>
        <button className={BTN_QUIET} onClick={onDone}>{t('cowork_task.close', 'Close')}</button>
    </div>;
    const effect = operation === 'run' ? runEffectWords(item, plan, t) : '';
    const confirm = () => {
        ({ run: actions.start, pause: actions.pause, resume: actions.resume })[operation]();
        onDone();
    };
    return <div {...asked} className="grid gap-3 outline-none" role="group" aria-label={operationLabel(operation, t)}>
        <p className="m-0">{question(operation, item.title, t)}</p>
        {effect && <p className={META}>{effect}</p>}
        <div className={ROW_ACTIONS}>
            <button className={BTN_PRIMARY} disabled={actions.busy} onClick={confirm}>{operationLabel(operation, t)}</button>
            <button className={BTN_QUIET} disabled={actions.busy} onClick={onDone}>{t('cowork_task.edit.cancel', 'Cancel')}</button>
        </div>
    </div>;
}
