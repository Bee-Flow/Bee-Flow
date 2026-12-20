import { useId, useMemo, useState } from 'react';
import { ArrowDownToLine, ArrowUpFromLine, Hourglass, Settings2, TriangleAlert } from 'lucide-react';
import { useTranslation } from '@/hooks/useTranslation';
import type { RunStepRecord } from '@/api/queries/automation/runs';
import { STATUS_BADGE } from '../flow/nodeTypeColors';
import ErrorCard from '../output/ErrorCard';
import { previewData, previewStepLabel } from '../flow/simulatedStep';
import OutputView from '../OutputView';
import type { IoField } from './runIo';
import { configFields, ioFields } from './runIo';
import BindingWarnings from './BindingWarnings';
import RunFileChips from './RunFileChips';
import RunTableChips from './RunTableChips';
import SaveAsTestCaseAction from './SaveAsTestCaseAction';
import { skipInfo } from './stepSkip';
import { stepBindingWarnings } from './bindingMisses';

interface Props {
    step: RunStepRecord | null;
    label: string;
    onOpenEditor?: (id: string) => void;
    onRetry?: (id: string) => void;
    busy?: boolean;
    readOnly?: boolean;
    /** The step as this run's version defined it (BFSF-456): what it was set up to do. */
    stepDef?: Record<string, unknown> | null;
    labelById?: Map<string, string> | null;
    /** Step id → type, so a path into a Condition's outputs names the output. */
    typeById?: Map<string, string> | null;
    /** The automation the run belongs to; with it, a code step offers "Save as test case". */
    automationId?: string | null;
}

type VisibleProps = Props & { step: RunStepRecord };
type Pane = 'input' | 'output' | 'settings';

/** Never mount file, table or data renderers when the caller's data is private. */
export default function RunIo({ step, ...rest }: Props) {
    const { t } = useTranslation();
    if (!step) return <p className="p-5 text-sm text-[var(--text-secondary)]">{t('runs.tab.pick_step', 'Pick a step to see what it got and passed on.')}</p>;
    if (step.dataHidden) {
        return <p className="p-5 text-sm text-[var(--text-secondary)]">{t('automation_canvas.step_access', 'The inputs and outputs of this step are private to the person who ran it.')}</p>;
    }
    return <StepData key={step.stepId} {...rest} step={step} />;
}

function Problem({ step, onRetry, onOpenEditor, busy, readOnly }: VisibleProps) {
    if (!step.error && !step.errorInfo && step.status !== 'error' && step.status !== 'failed') return null;
    return (
        <ErrorCard
            info={step.errorInfo ?? null}
            error={step.error || null}
            remediation={step.remediation}
            readOnly={readOnly}
            busy={busy}
            onFix={onOpenEditor ? () => { onOpenEditor(step.stepId); } : null}
            onRetry={onRetry ? () => onRetry(step.stepId) : null}
        />
    );
}

function explained(t: ReturnType<typeof useTranslation>['t'], pane: Pane, step: RunStepRecord) {
    return pane === 'output' && !!skipInfo(t, step);
}

function SkipNotice({ step, onOpenEditor }: VisibleProps) {
    const { t } = useTranslation();
    const info = skipInfo(t, step);
    if (!info) return null;
    return (
        <div className="rounded-lg border border-[color-mix(in_srgb,var(--warning)_35%,transparent)] bg-[color-mix(in_srgb,var(--warning)_7%,transparent)] p-3 text-[13px] leading-5">
            <div className="flex items-center gap-1.5 font-semibold text-[var(--warning-ink)]">
                <TriangleAlert size={15} aria-hidden />{info.title}
            </div>
            <p className="mt-1 text-[var(--text-primary)]">{info.help}</p>
            {onOpenEditor && <button type="button" onClick={() => onOpenEditor(step.stepId)}
                className="mt-2 rounded-sm underline underline-offset-2 font-semibold text-[var(--text-primary)]">
                {t('automation_canvas.incomplete_review', 'Review step')}
            </button>}
        </div>
    );
}

function Waiting({ step }: { step: RunStepRecord }) {
    const { t } = useTranslation();
    if (!step.status?.startsWith('awaiting')) return null;
    const prompt = step.input && typeof step.input === 'object' && 'prompt' in step.input ? step.input.prompt : null;
    const title = step.status === 'awaiting_approval' ? t('runs.sentence.waiting_approval', 'Waiting for approval')
        : step.status === 'awaiting_time' ? t('run_status.awaiting_time', 'Waiting until the selected time')
        : step.status === 'awaiting_callback' ? t('run_status.awaiting_callback', 'Waiting for an external callback')
        : step.status === 'awaiting_form' ? t('runs.sentence.waiting_form', 'Waiting for the next form page to be filled in')
        : t('runs.sentence.waiting_confirm', 'Waiting for someone to confirm the first run');
    return (
        <div className="rounded-lg border border-[color-mix(in_srgb,var(--warning)_35%,transparent)] bg-[color-mix(in_srgb,var(--warning)_7%,transparent)] p-3.5 text-[13px]">
            <p className="flex items-center gap-2 font-semibold text-[var(--warning-ink)]"><Hourglass size={15} />{title}</p>
            {typeof prompt === 'string' && <p className="mt-1 text-[var(--text-secondary)] whitespace-pre-wrap [overflow-wrap:anywhere]">{prompt}</p>}
        </div>
    );
}

function SettingsList({ fields }: { fields: IoField[] }) {
    const { t } = useTranslation();
    return (
        <div className="overflow-auto custom-scrollbar text-[13px]">
            <p className="mb-2 text-xs text-[var(--text-secondary)]">{t('runs.tab.settings', 'Settings in this run')}</p>
            <dl className="rounded-lg border border-[var(--border-default)] divide-y divide-[var(--border-default)]">
                {fields.map(f => (
                    <div key={f.key || f.label} className="grid grid-cols-[minmax(90px,30%)_1fr] gap-3 p-3 [overflow-wrap:anywhere]">
                        <dt className="text-[var(--text-secondary)]">{f.label}</dt>
                        <dd className="whitespace-pre-wrap">{f.preview}</dd>
                    </div>
                ))}
            </dl>
        </div>
    );
}

function paneValue(pane: Exclude<Pane, 'settings'>, step: RunStepRecord) {
    return pane === 'output' ? previewData(step.output) : step.input;
}

function statusText(t: ReturnType<typeof useTranslation>['t'], step: RunStepRecord) {
    const source = previewStepLabel(step, t);
    if (source) return source;
    const descriptor = STATUS_BADGE[step.status || ''];
    if (descriptor && !step.status?.startsWith('awaiting')) return t(descriptor.key, descriptor.en);
    return null;
}

/** Full values stay available even when a step produced both a table and metadata. */
function StepData(props: VisibleProps) {
    const { step, label, stepDef, labelById, typeById, automationId } = props;
    const { t } = useTranslation();
    const settings = useMemo(() => configFields(t, stepDef, labelById), [t, stepDef, labelById]);
    const [choice, setChoice] = useState<Pane | null>(null);
    const pane = choice ?? (step.output == null && step.input != null ? 'input' : 'output');
    const misses = useMemo(() => stepBindingWarnings(step), [step]);
    const id = useId();
    const status = statusText(t, step);
    const waiting = step.status?.startsWith('awaiting');
    return (
        <section className="flex min-h-[360px] @[670px]/rundetail:min-h-0 min-w-0 flex-col gap-3 p-4 overflow-y-auto custom-scrollbar text-xs">
            <div className="flex shrink-0 items-center gap-2 flex-wrap">
                <h3 className="text-[15px] leading-5 font-semibold text-[var(--text-primary)] [overflow-wrap:anywhere]">{label}</h3>
                {status && <span className="rounded-md bg-[var(--bg-secondary)] px-2 py-1 text-[var(--text-secondary)]">{status}</span>}
                <SaveAsTestCaseAction automationId={automationId ?? null} step={step} stepDef={stepDef ?? null} />
            </div>
            <div className="shrink-0 flex flex-col gap-2 empty:hidden">
                <Problem {...props} />
                <SkipNotice {...props} />
                <Waiting step={step} />
                <BindingWarnings warnings={misses} labelById={labelById ?? null} typeById={typeById ?? null} />
                <RunFileChips runId={step.runId} output={step.output} />
                <RunTableChips runId={step.runId} output={step.output} />
            </div>
            <PaneTabs id={id} pane={pane} step={step} withSettings={settings.length > 0} onChange={setChoice} />
            <div id={id} role="tabpanel" aria-labelledby={`${id}-${pane}`}
                className="flex flex-col min-h-[180px] flex-1">
                {pane === 'settings' ? (
                    <SettingsList fields={settings} />
                ) : (
                    <OutputView key={pane} value={paneValue(pane, step)} stepLabel={label} fill
                        skipExplained={explained(t, pane, step)}
                        emptyMessage={pane === 'input'
                            ? t('automation_canvas.no_input', 'This step received no input.')
                            : waiting ? t('automation_canvas.waiting_output', 'Output will appear when the step continues.')
                                : t('runs.tab.no_output', 'This step passed nothing on.')} />
                )}
            </div>
        </section>
    );
}

function PaneTabs({ id, pane, step, withSettings, onChange }: {
    id: string; pane: Pane; step: RunStepRecord; withSettings: boolean; onChange: (pane: Pane) => void;
}) {
    const { t } = useTranslation();
    const tabs = [
        { key: 'input', label: t('automation_canvas.run_input', 'Input'), Icon: ArrowDownToLine },
        { key: 'output', label: t('automation_canvas.run_output', 'Output'), Icon: ArrowUpFromLine },
        { key: 'settings', label: t('automation_canvas.run_settings', 'Settings'), Icon: Settings2 },
    ] as const;
    return (
        <div role="tablist" aria-label={t('automation_canvas.step_data', 'Step data')} className="flex flex-wrap gap-1 border-b border-[var(--border-default)] shrink-0">
            {tabs.filter(tab => tab.key !== 'settings' || withSettings).map(({ key, label, Icon }) => (
                <button type="button" role="tab" id={`${id}-${key}`} key={key} aria-selected={pane === key}
                    aria-controls={id} tabIndex={pane === key ? 0 : -1}
                    title={key === 'settings' ? t('runs.tab.settings', 'Settings in this run') : ioFields(t, step[key]).map(f => f.label).join(', ') || undefined}
                    className="flex items-center justify-center gap-1.5 px-3 h-9 border-b-2 border-transparent text-[13px] text-[var(--text-secondary)] hover:bg-[var(--bg-secondary)] aria-selected:border-[var(--text-primary)] aria-selected:text-[var(--text-primary)] aria-selected:font-semibold"
                    onClick={() => onChange(key)}
                    onKeyDown={e => {
                        if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) return;
                        const buttons = Array.from(e.currentTarget.parentElement?.querySelectorAll('button') || []);
                        const index = buttons.indexOf(e.currentTarget);
                        const next = { ArrowLeft: index - 1, ArrowRight: index + 1, Home: 0, End: buttons.length - 1 }[e.key];
                        if (next == null || !buttons.length) return;
                        e.preventDefault();
                        e.stopPropagation();
                        const target = buttons[(next + buttons.length) % buttons.length];
                        target.focus();
                        target.click();
                    }}>
                    <Icon size={14} /> {label}
                </button>
            ))}
        </div>
    );
}
