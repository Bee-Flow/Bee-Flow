import { Plus } from 'lucide-react';
import { useId, useState } from 'react';
import type { ReactNode } from 'react';
import { createBodyOf, localInputValue } from './incidentClocks';
import { useTranslation } from '@/hooks/useTranslation';
import { useNow } from '@/components/shared/DeadlineClock';
import Modal from '@/components/shared/Modal';
import { Button } from '@/ui/Button';
import { Checkbox, TextField } from '@/ui/fields';
import { cx, TEXT_MD, TEXT_SM } from '@/ui/cx';
import { INPUT_CLASS, LABEL_CLASS, Select } from '../audits/auditForms';

/**
 * IncidentCreateModal — "Record incident" / "Record vulnerability".
 *
 * Recording STARTS the clock (GDPR 72 h from awareness; CRA 24 h / 72 h /
 * 14 d), so the form is short on purpose: what happened, severity, when it
 * occurred (if known), when the organisation BECAME AWARE of it, and — for a
 * vulnerability — the CVE ids, whether it is exploited and which products it
 * affects. "Became aware at" defaults to now and cannot lie in the future: a
 * breach found yesterday and recorded today has 48 hours left, not 72. The
 * body is built by `createBodyOf` (an allow-list), never from the form state.
 *
 * props: open, kind ('breach' | 'vulnerability'), busy, onCreate(body) → Promise, onClose
 */
interface IncidentDraft {
    title: string;
    description: string;
    severity: string;
    occurred_at: string;
    detected_at: string;
    high_risk: boolean;
    cve_ids: string;
    exploited_in_wild: boolean;
    affected_products: string;
}

interface IncidentCreateModalProps {
    open: boolean;
    kind?: 'breach' | 'vulnerability';
    busy?: boolean;
    onCreate?: (body: unknown) => unknown;
    onClose: () => void;
    testId?: string;
}

const EMPTY: Readonly<IncidentDraft> = Object.freeze({ title: '', description: '', severity: 'medium', occurred_at: '', detected_at: '', high_risk: false, cve_ids: '', exploited_in_wild: false, affected_products: '' });
/** The server refuses an awareness moment more than five minutes ahead of its own clock. */
const FUTURE_SKEW_MS = 5 * 60 * 1000;

const freshDraft = (): IncidentDraft => ({ ...EMPTY, detected_at: localInputValue() });
const SEVERITIES = ['low', 'medium', 'high', 'critical'];
const SEVERITY_EN: Readonly<Record<string, string>> = Object.freeze({ low: 'Low', medium: 'Medium', high: 'High', critical: 'Critical' });

export default function IncidentCreateModal({ open, kind = 'breach', busy = false, onCreate, onClose, testId = 'inc-create' }: IncidentCreateModalProps) {
    const { t } = useTranslation();
    const [draft, setDraft] = useState(freshDraft);
    const hintId = useId();
    const now = useNow(60_000);
    // Every opening starts from "now": a modal left open over lunch must not record the morning.
    const [seenOpen, setSeenOpen] = useState(open);
    if (seenOpen !== open) {
        setSeenOpen(open);
        if (open) setDraft(freshDraft());
    }
    const vuln = kind === 'vulnerability';
    const patch = (p: Partial<IncidentDraft>) => setDraft(d => ({ ...d, ...p }));
    const awareMs = draft.detected_at ? new Date(draft.detected_at).getTime() : NaN;
    const awareInFuture = Number.isFinite(awareMs) && awareMs > now + FUTURE_SKEW_MS;
    const canSubmit = !busy && draft.title.trim() && !awareInFuture;

    const submit = async () => {
        if (!canSubmit) return;
        await onCreate?.(createBodyOf(draft, kind));
        setDraft(freshDraft());
        onClose?.();
    };

    const footer = (
        <div className="flex items-center justify-end gap-2">
            <Button variant="secondary" onClick={onClose} data-testid={`${testId}-cancel`}>
                {t('common.cancel', 'Cancel')}
            </Button>
            <Button
                variant="primary"
                icon={Plus}
                disabled={!canSubmit}
                onClick={submit}
                data-testid={`${testId}-submit`}
            >
                {vuln ? t('compliance.vuln_create', 'Record — start the CRA clocks') : t('compliance.inc_create', 'Record — start the clock')}
            </Button>
        </div>
    );

    return (
        <Modal
            open={open}
            onClose={onClose}
            size="md"
            title={vuln ? t('compliance.vuln_record', 'Record vulnerability') : t('compliance.inc_record', 'Record incident')}
            description={vuln
                ? t('compliance.vuln_clock_hint', 'Recording starts the CRA Art. 14 clocks: early warning within 24 hours, notification within 72 hours, final report within 14 days.')
                : t('compliance.inc_clock_hint', 'The reporting clocks run from the moment your organisation became aware of the breach.')}
            footer={footer}
        >
            <div className="flex flex-col gap-4" data-testid={testId}>
                <Field label={t('compliance.inc_f_title', 'What happened?')}>
                    <TextField autoFocus value={draft.title} onChange={e => patch({ title: e.target.value })} className="w-full" data-testid={`${testId}-title`} />
                </Field>
                <Field label={t('compliance.inc_f_desc', 'Details')}>
                    <textarea rows={3} value={draft.description} onChange={e => patch({ description: e.target.value })} placeholder={t('compliance.inc_f_desc_ph', 'What data, how many people, how discovered, first containment steps…')} className={cx(INPUT_CLASS, 'resize-y')} data-testid={`${testId}-description`} />
                </Field>
                <div className="grid grid-cols-2 gap-3 max-sm:grid-cols-1">
                    <Field label={t('compliance.inc_f_occurred', 'Occurred at (if known)')}>
                        <TextField type="datetime-local" value={draft.occurred_at} max={localInputValue(now)} onChange={e => patch({ occurred_at: e.target.value })} className="w-full" data-testid={`${testId}-occurred`} />
                    </Field>
                    <Field
                        label={t('compliance.inc_became_aware', 'Became aware at')}
                        hint={(
                            <span id={hintId} className={cx('text-[var(--ui-text-muted)]', TEXT_SM)}>
                                {vuln ? t('compliance.vuln_became_aware_hint', 'The CRA clocks run from here') : t('compliance.inc_became_aware_hint', 'The 72-hour clock runs from here')}
                            </span>
                        )}
                    >
                        <TextField
                            type="datetime-local"
                            value={draft.detected_at}
                            max={localInputValue(now)}
                            onChange={e => patch({ detected_at: e.target.value })}
                            aria-describedby={hintId}
                            aria-invalid={awareInFuture || undefined}
                            className="w-full"
                            data-testid={`${testId}-aware`}
                        />
                    </Field>
                    <Field label={t('compliance.inc_f_severity', 'Severity')}>
                        <Select value={draft.severity} onChange={v => patch({ severity: v })} data-testid={`${testId}-severity`}
                            options={SEVERITIES.map(s => ({ value: s, label: t(`compliance.inc_sev_${s}`, SEVERITY_EN[s]) }))} />
                    </Field>
                </div>
                {vuln ? (
                    <>
                        <Field label={t('compliance.vuln_f_cve', 'CVE ids')}>
                            <TextField value={draft.cve_ids} onChange={e => patch({ cve_ids: e.target.value })} placeholder={t('admin_shared.compliance_cve_ids_ph', 'CVE-2026-1234, CVE-2026-5678')} className="w-full font-mono" data-testid={`${testId}-cve`} />
                        </Field>
                        <Field label={t('compliance.vuln_f_products', 'Affected products (one per line: name version-range)')}>
                            <textarea rows={2} value={draft.affected_products} onChange={e => patch({ affected_products: e.target.value })} className={cx(INPUT_CLASS, 'resize-y')} data-testid={`${testId}-products`} />
                        </Field>
                        <label className={cx('inline-flex items-center gap-2 cursor-pointer text-[var(--ui-text)]', TEXT_MD)}>
                            <Checkbox checked={draft.exploited_in_wild} onChange={e => patch({ exploited_in_wild: e.target.checked })} data-testid={`${testId}-exploited`} />
                            {t('compliance.vuln_f_exploited', 'Actively exploited (CRA Art. 14(1) — report without delay)')}
                        </label>
                    </>
                ) : (
                    <label className={cx('inline-flex items-center gap-2 cursor-pointer text-[var(--ui-text)]', TEXT_MD)}>
                        <Checkbox checked={draft.high_risk} onChange={e => patch({ high_risk: e.target.checked })} data-testid={`${testId}-high-risk`} />
                        {t('compliance.inc_f_high_risk', 'High risk for the people involved (triggers Art. 34)')}
                    </label>
                )}
            </div>
        </Modal>
    );
}

/** A labelled field; `hint` sits under it, outside the label, so it describes the input without renaming it. */
function Field({ label, hint = null, children }: { label: ReactNode; hint?: ReactNode; children?: ReactNode }) {
    const field = (
        <label className="flex flex-col gap-1.5">
            <span className={LABEL_CLASS}>{label}</span>
            {children}
        </label>
    );
    if (!hint) return field;
    return <div className="flex flex-col gap-1.5">{field}{hint}</div>;
}
