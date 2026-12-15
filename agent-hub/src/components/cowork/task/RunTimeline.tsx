import { AlertCircle, Check, Circle, CircleDashed, Clock3, ListChecks, RotateCw, Workflow } from 'lucide-react';
import type { Ref } from 'react';
import type { CoworkRun } from '@/api/cowork.types';
import type { PlanTryStep } from '@/api/coworkPlan.types';
import type { useCoworkRunTrace } from '@/api/queries/coworkPlan';
import { paletteItemForType } from '@/components/automation/Builder/flow/stepPalette';
import IntegrationLogo from '@/components/automation/Builder/flow/nodes/IntegrationLogo';
import type { TranslateFn } from '@/hooks/useTranslation';
import { plainStepTitle, scriptSummary } from '../coworkOverviewModel';
import { TechnicalDetails } from './taskRows';
import { BTN_LINK, META } from './taskUi';
import { elapsed, mailSummary, problemStepId, traceLabel, traceState, type TraceState } from './traceModel';

const MARKERS = {
    done: Check, failed: AlertCircle, incomplete: AlertCircle, partial: AlertCircle,
    live: Clock3, waiting: Clock3, pending: Circle, skipped: CircleDashed, missed: CircleDashed, stopped: CircleDashed, unknown: CircleDashed,
};

function TraceRow({ step, state, t, problemRef }: { step: PlanTryStep; state: TraceState; t: TranslateFn; problemRef?: Ref<HTMLLIElement> }) {
    const Marker = MARKERS[state];
    const Icon = paletteItemForType(step.type ?? '')?.icon ?? Workflow;
    const duration = elapsed(step.durationMs);
    return <li ref={problemRef} tabIndex={problemRef ? -1 : undefined} className="cowork-trace-step" data-state={state} data-nested={step.depth > 0 || undefined}>
        <span aria-hidden="true" className="cowork-trace-icon"><IntegrationLogo integrationId={step.app} fallback={<Icon size={16} />} /></span>
        <div className="cowork-trace-label">
            <span>{plainStepTitle(step, t)}</span>
            {step.mail && <small>{mailSummary(step.mail, t)}</small>}
            {step.type === 'code' && <small>{scriptSummary(step, t)}</small>}
            <TechnicalDetails text={step.error} t={t} />
        </div>
        <span className="cowork-trace-state"><Marker aria-hidden="true" size={14} />{traceLabel(state, t)}</span>
        {duration && <span className="cowork-trace-time">{duration}</span>}
    </li>;
}

type Trace = ReturnType<typeof useCoworkRunTrace>;
type PanelProps = { run: CoworkRun; trace: Trace; t: TranslateFn; problemRef?: Ref<HTMLLIElement> };

function Timeline({ run, trace, t, problemRef }: PanelProps) {
    if (trace.isPending) return <p role="status" className={META}>{t('cowork_task.trace.loading', 'Loading run steps…')}</p>;
    if (trace.isError && !trace.data) return <div className="cowork-trace-error">
        <p role="alert">{t('cowork_task.trace.load_failed', 'Couldn’t load the steps for this run.')}</p>
        <button type="button" className={BTN_LINK} disabled={trace.isFetching} onClick={() => { void trace.refetch(); }}>
            <RotateCw aria-hidden="true" size={14} />{t('cowork_task.retry', 'Try again')}
        </button>
    </div>;
    if (!trace.data?.recorded || trace.data.runId !== run.id || !trace.data.steps.length) return <p className={META}>{t('cowork_task.trace.missing', 'Step details are unavailable for this run.')}</p>;
    const { steps } = trace.data;
    const problem = problemStepId(run, steps);
    return <ol className="cowork-trace-list">
        {steps.map(step => <TraceRow key={step.id} problemRef={problem === step.id ? problemRef : undefined} step={step} state={traceState(step, run, problem)} t={t} />)}
    </ol>;
}

export default function RunTimeline({ run, trace, t, problemRef }: PanelProps) {
    const steps = trace.data?.recorded && trace.data.runId === run.id ? trace.data.steps : [];
    return <section className="cowork-trace" data-testid="cowork-run-trace">
        <header className="cowork-trace-head">
            <ListChecks size={18} aria-hidden="true" />
            <h3>{t('cowork_task.trace.heading', 'Run steps')}</h3>
            {steps.length > 0 && <span>{steps.length}</span>}
        </header>
        <Timeline run={run} trace={trace} problemRef={problemRef} t={t} />
    </section>;
}
