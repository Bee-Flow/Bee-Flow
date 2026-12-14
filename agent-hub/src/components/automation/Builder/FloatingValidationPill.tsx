import { AlertCircle, AlertTriangle, X, ChevronDown, ChevronUp } from 'lucide-react';
import React, { useState, useId, useMemo, useRef } from 'react';
import useOutsideDismiss from '@/hooks/useOutsideDismiss';
import { buildStepLabelMap, resolveOwningStepId, humanizeIssueText } from './flow/displayHelpers';
import { useTranslation, type TranslateFn } from '@/hooks/useTranslation';
import FindingRow from '../../shared/FindingRow';
import type { StepIssue, StepIssues } from './flow/nodes/nodeProps';

/**
 * The validation chip in the canvas's north-west zone (design 1a: "● 1
 * binding missing · step 12"), next to the flow summary. It used to float
 * bottom-right — on top of the minimap.
 *
 * Collapsed: a small chip with a count + severity dot.
 * Expanded:  the full record list, dropping down from the chip.
 *
 * Same data shape as the old BuilderErrorBanner so the structured
 * `{code, path, message, hint}` records stay readable. Renders nothing when
 * there is nothing to surface, so a healthy automation has zero visual noise.
 *
 * Records never show raw step ids — `def` (passed so we can resolve labels)
 * lets each record show the step's NAME instead, and clicking a record
 * (`onFocusStep`) jumps to that node on the canvas.
 */
interface FloatingValidationPillProps {
    fatalError?: string | null;
    validation: StepIssues | null;
    aborted?: { reason?: string; iterations?: number } | null;
    def?: unknown;
    onFocusStep?: ((stepId: string) => void) | null;
    onDismissFatal: React.MouseEventHandler<HTMLButtonElement>;
}

export default function FloatingValidationPill({ fatalError, validation, aborted, onDismissFatal, def = null, onFocusStep = null }: FloatingValidationPillProps) {
    const { t } = useTranslation();
    const [open, setOpen] = useState(false);
    // Hooks must run unconditionally — keep them above the empty-state return.
    const labelById = useMemo(() => buildStepLabelMap(def, t), [def, t]);
    const menu = useRef<HTMLDivElement>(null);
    const toggle = useRef<HTMLButtonElement>(null);
    const panelId = useId();
    const close = () => { setOpen(false); toggle.current?.focus(); };
    useOutsideDismiss(menu, () => setOpen(false), { enabled: open, escape: false });
    const errors = validation?.errors || [];
    const warnings = validation?.warnings || [];
    const total = errors.length + warnings.length + (fatalError ? 1 : 0) + (aborted ? 1 : 0);
    if (total === 0) return null;

    const hasErrors = !!fatalError || errors.length > 0;
    const tone = hasErrors ? 'border-[var(--error)] text-[var(--error-ink)]' : 'border-[var(--warning)] text-[var(--warning-ink)]';
    const Icon = hasErrors ? AlertCircle : AlertTriangle;
    // Only call it "Validation" when there are actual validation records; a
    // fatal connection/build error or an abort isn't a validation failure.
    const hasValidationRecords = errors.length > 0 || warnings.length > 0;
    const headerLabel = hasValidationRecords
        ? t('automations.issue.validation', 'Validation')
        : (fatalError ? t('automations.issue.interrupted', 'Build interrupted') : t('automations.issue.builder', 'Builder'));
    const focusStep = onFocusStep ? (id: string) => { setOpen(false); onFocusStep(id); } : null;
    const countLabel = countText(total, hasErrors, t);
    const fatalErrorText = humanizeIssueText(fatalError, labelById);
    // The one record's own words on the chip when there is exactly one —
    // "1 binding missing · step 12" reads; "1 issue" only counts.
    const only = total === 1 && hasValidationRecords ? (errors[0] || warnings[0]) : null;
    const onlyStep = only ? resolveOwningStepId(only, def) : null;
    const onlyLabel = only && humanizeIssueText(only.message, labelById);
    const stepName = onlyStep && labelById.get(onlyStep);

    return (
        <div ref={menu} className="relative flex max-w-full flex-col items-start gap-2" data-testid="validation-pill"
            onKeyDownCapture={(event) => {
                if (open && event.key === 'Escape') {
                    event.stopPropagation();
                    event.preventDefault();
                    close();
                }
            }}>
            <button
                type="button" ref={toggle} aria-expanded={open} aria-controls={open ? panelId : undefined}
                onClick={() => setOpen(o => !o)}
                className={`flex items-center gap-1.5 rounded-lg bg-[var(--bg-card)] border px-2.5 py-[5px] text-[12px] font-semibold shadow-sm hover:bg-[var(--bg-tertiary)] transition max-w-[min(360px,100%)] ${tone}`}
                title={open ? t('automations.floating_validation_pill.collapse', 'Collapse') : t('automations.issue.count', 'Review validation issues ({n})', { n: total })}
            >
                <Icon size={14} aria-hidden className="shrink-0" />
                <span className="truncate">
                    {/* Expanded, the chip is the collapse control and says the
                        count; the record itself is in the list right below. */}
                    {!open && onlyLabel ? <>
                        {onlyLabel}
                        {stepName && <span className="@max-[42rem]/canvas:sr-only"> · {stepName}</span>}
                    </> : countLabel}
                </span>
                {open ? <ChevronUp size={12} className="opacity-80 shrink-0" /> : <ChevronDown size={12} className="opacity-80 shrink-0" />}
            </button>
            {open && (
                <div
                    id={panelId} className="absolute left-0 top-full mt-1 z-30 rounded-lg border border-[var(--border-default)] bg-[var(--bg-card)] w-[min(420px,calc(100cqw-3rem))] max-h-[min(50vh,280px)] wrap-anywhere overflow-y-auto [box-shadow:var(--shadow-popover)]"
                >
                    <div className="flex items-center justify-between px-3 py-2 border-b border-[var(--border-default)]">
                        <div className="text-xs uppercase tracking-wide font-semibold text-[var(--text-tertiary)]">
                            {headerLabel} ({total})
                        </div>
                        <button
                            type="button" onClick={close}
                            className="p-1 rounded text-[var(--text-tertiary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-secondary)]"
                            title={t('automations.floating_validation_pill.collapse', 'Collapse')}
                            aria-label={t('automations.floating_validation_pill.collapse', 'Collapse')}
                        >
                            <X size={14} />
                        </button>
                    </div>
                    <div className="p-2 space-y-1.5 text-xs">
                        {fatalError && (
                            <div className="rounded px-2.5 py-2 flex items-start gap-2 [background:color-mix(in_srgb,var(--error)_10%,transparent)] [border:1px_solid_color-mix(in_srgb,var(--error)_30%,transparent)] text-[var(--error-ink)]">
                                <AlertCircle size={13} className="flex-shrink-0 mt-px" />
                                <div className="flex-1 min-w-0">
                                    <div>{fatalErrorText}</div>
                                </div>
                                {onDismissFatal && (
                                    <button onClick={onDismissFatal} className="text-[10px] underline hover:no-underline opacity-80 flex-shrink-0">
                                        {t('automations.floating_validation_pill.dismiss', 'dismiss')}
                                    </button>
                                )}
                            </div>
                        )}
                        {aborted && (
                            <div className="rounded px-2.5 py-2 flex items-start gap-2 [background:color-mix(in_srgb,var(--warning)_10%,transparent)] [border:1px_solid_color-mix(in_srgb,var(--warning)_30%,transparent)] text-[var(--warning-ink)]">
                                <AlertTriangle size={13} className="flex-shrink-0 mt-px" />
                                <div className="flex-1">
                                    {/* The server ends a turn early when one step was
                                        refused three times running, or when four rounds
                                        in a row built nothing; the sentence that says
                                        WHICH step is in the chat, so the chip points there
                                        instead of at "iterations" the user never chose. */}
                                    {(aborted.reason === 'repeated_rejection' || aborted.reason === 'no_progress')
                                        ? t('automations.issue.rejected', 'The assistant stopped after repeated attempts. Review the last message in the chat.')
                                        : t('automations.issue.stopped', 'The assistant stopped after {n} attempts. Review the issues below.', { n: aborted.iterations || 0 })}
                                </div>
                            </div>
                        )}
                        {errors.map((e, i) => <Record key={`e-${i}`} record={e} def={def} labelById={labelById} onFocusStep={focusStep} />)}
                        {warnings.map((w, i) => <Record key={`w-${i}`} record={w} def={def} labelById={labelById} onFocusStep={focusStep} />)}
                    </div>
                </div>
            )}
        </div>
    );
}

/**
 * One validation record, mapped onto the SHARED finding row
 * (shared/FindingRow.jsx — this used to be that row's markup, and moved there
 * so Studio's "Needs attention" list draws an item exactly like the canvas
 * does). Everything canvas-specific stays here: resolving which step owns the
 * record, turning its raw ids into step names, and where a click goes.
 */
interface RecordProps {
    record: StepIssue;
    def: unknown;
    labelById: Map<string, string>;
    onFocusStep?: ((stepId: string) => void) | null;
}

function Record({ record, def, labelById, onFocusStep }: RecordProps) {
    const owningId = resolveOwningStepId(record, def);
    const stepLabel = owningId ? (labelById.get(owningId) || null) : null;
    const clickable = !!(onFocusStep && owningId);
    return (
        <FindingRow
            size="sm"
            code={record.code}
            severity={record.severity === 'error' ? 'error' : 'warning'}
            label={stepLabel}
            message={humanizeIssueText(record.message, labelById)}
            hint={record.hint ? humanizeIssueText(record.hint, labelById) : null}
            onOpen={clickable ? () => onFocusStep(owningId) : null}
        />
    );
}

function countText(total: number, hasErrors: boolean, t: TranslateFn) {
    if (hasErrors) return total === 1 ? t('automations.issue.one', '1 issue') : t('automations.issue.many', '{n} issues', { n: total });
    return total === 1 ? t('automations.issue.warning', '1 warning') : t('automations.issue.warnings', '{n} warnings', { n: total });
}
