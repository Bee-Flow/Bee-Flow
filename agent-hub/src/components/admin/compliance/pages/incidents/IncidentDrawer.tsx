import { CheckCircle2, Mail, Play } from 'lucide-react';
import { useState } from 'react';
import { clocksOf, isVulnerability, stepsOf } from './incidentClocks';
import { ReportingList, StepAction, usesCraRoute, type StepFields, type StepId } from './IncidentReporting';
import { IncidentClock, IncidentStatusPill, incidentRef, type IncidentRecord } from './IncidentsTable';
import { useTranslation } from '@/hooks/useTranslation';
import SideDrawer, { DrawerFooter, DrawerSection, DrawerId } from '@/components/shared/SideDrawer';
import type { SideDrawerMode } from '@/components/shared/SideDrawer';
import { useDateFormat } from '../../shared/formatDates';
import SeverityTag from '../../shared/SeverityTag';
import { Button } from '@/ui/Button';
import { Checkbox } from '@/ui/fields';
import { cx, TEXT_MD, TEXT_SM } from '@/ui/cx';
import { Field, Select, TextArea, TextInput } from '../audits/auditForms';

/**
 * IncidentDrawer — one row of the incident / vulnerability register.
 *
 * Top to bottom: the running clock; directly under it the NEXT filing step
 * as the primary button (record the authority notification, report the CRA
 * early warning or full report, stamp the customer notice; incidentClocks
 * stepsOf); one "Reporting" list of every stage (IncidentReporting); the
 * other actions (start the assessment, notify the configured breach
 * recipients, the remaining filing steps); the editable facts; the log.
 * "Close incident" is last, a secondary in the footer: while a stage is
 * still unfiled it asks why the authority was not notified (Art. 33(5): the
 * controller documents every breach, notified or not) and sends that as the
 * PATCH's `note`. Save appears in the footer only while the facts are edited.
 *
 * Reporting is an attestation: the org files with the authority itself; Bee
 * Flow records that it did, when, and the reference. On a server without the
 * CRA routes (404) those steps stay, disabled, with a sentence saying so —
 * never a silent no-op.
 *
 * props: incident, busy, onUpdate(id, patch), onNotify(id), onCraReport(id, body), onCustomerNotified(id),
 *        craUnavailable (bool), onClose, mode, testId
 */
const SEVERITIES = ['low', 'medium', 'high', 'critical'];

interface IncidentDrawerProps {
    incident: IncidentRecord;
    busy?: boolean;
    onUpdate?: (id: IncidentRecord['id'], patch: Record<string, unknown>) => unknown;
    onNotify?: (id: IncidentRecord['id']) => unknown;
    onCraReport?: (id: IncidentRecord['id'], body: Record<string, unknown>) => unknown;
    onCustomerNotified?: (id: IncidentRecord['id']) => unknown;
    craUnavailable?: boolean;
    onClose: () => void;
    mode?: SideDrawerMode;
    testId?: string;
}

export default function IncidentDrawer({
    incident, busy = false, onUpdate, onNotify, onCraReport, onCustomerNotified, craUnavailable = false, onClose, mode = 'inline', testId = 'inc-drawer',
}: IncidentDrawerProps) {
    const { t } = useTranslation();
    const { formatDayTime } = useDateFormat();
    const [draft, setDraft] = useState(() => draftOf(incident));
    const [closing, setClosing] = useState(false);
    const [closeReason, setCloseReason] = useState('');
    // A fresh draft when another incident opens or this one changed on the
    // server — during render, so typing is never reset by a parent re-render.
    const incidentKey = `${incident?.id}:${incident?.updated_at}:${incident?.status}`;
    const [seenIncident, setSeenIncident] = useState(incidentKey);
    if (seenIncident !== incidentKey) {
        setSeenIncident(incidentKey);
        setDraft(draftOf(incident)); setClosing(false); setCloseReason('');
    }

    if (!incident) return null;
    const vuln = isVulnerability(incident);
    const closed = incident.status === 'closed';
    const patch = (p: { title: string; } | { description: string; } | { severity: string; } | { high_risk: boolean; }) => setDraft(d => ({ ...d, ...p }));
    const dirty = draft.title !== (incident.title || '') || draft.description !== (incident.description || '')
        || draft.severity !== (incident.severity || 'medium') || !!draft.high_risk !== !!incident.high_risk;
    const steps = stepsOf(incident);
    // Closing while a stage is unfiled is the Art. 33(5) decision not to notify: it needs its reason.
    const needsReason = clocksOf(incident).some(c => !c.sentAt);

    const runStep = (step: StepId, fields: StepFields) => {
        if (step === 'authority') return onUpdate?.(incident.id, { status: 'authority_notified', authority_reference: fields.authority_reference?.trim() || undefined });
        if (step === 'subjects') return onUpdate?.(incident.id, { status: 'subjects_notified' });
        if (step === 'customers') return onCustomerNotified?.(incident.id);
        return onCraReport?.(incident.id, craBody(step.replace(/^cra_/, ''), fields));
    };
    const stepBusy = (step: StepId) => busy || (craUnavailable && usesCraRoute(step));
    const close = (note: string) => onUpdate?.(incident.id, { status: 'closed', note });

    const header = (
        <div className="flex items-center gap-2 min-w-0">
            <DrawerId>{incidentRef(incident)}</DrawerId>
            <span className={cx('truncate font-semibold text-[var(--ui-text)]', TEXT_MD)} title={incident.title}>{incident.title}</span>
            {!closed && incident.severity && <SeverityTag severity={incident.severity} vocabulary="incident" testId={`${testId}-severity`} />}
            <IncidentStatusPill status={incident.status} testId={`${testId}-status`} />
        </div>
    );

    const save = dirty ? { onPrimary: () => onUpdate?.(incident.id, savePatch(draft, vuln)), primaryDisabled: busy || !draft.title.trim() } : {};
    const closeLabel = vuln ? t('compliance.vuln_close_reason', 'Why was it not reported? (CRA Art. 14)') : t('compliance.inc_close_reason', 'Why was the authority not notified? (Art. 33(5))');
    const footer = (closed && !dirty) ? null : (
        <>
            {closing && (
                <div className="flex flex-col gap-2" data-testid={`${testId}-close-form`}>
                    <label className={cx('font-medium text-[var(--ui-text)]', TEXT_SM)} htmlFor={`${testId}-close-reason`}>{closeLabel}</label>
                    <TextArea id={`${testId}-close-reason`} rows={2} value={closeReason} onChange={setCloseReason} data-testid={`${testId}-close-reason`} />
                    <div className="flex gap-2">
                        <Button variant="secondary" icon={CheckCircle2} disabled={busy || !closeReason.trim()} onClick={() => close(closeReason.trim())} data-testid={`${testId}-close-confirm`}>
                            {t('compliance.inc_close', 'Close incident')}
                        </Button>
                        <Button variant="ghost" onClick={() => { setClosing(false); setCloseReason(''); }}>{t('common.cancel', 'Cancel')}</Button>
                    </div>
                </div>
            )}
            <DrawerFooter testId={`${testId}-foot`} {...save}>
                {!closed && !closing && (
                    <Button
                        variant="secondary"
                        icon={CheckCircle2}
                        disabled={busy}
                        aria-expanded={needsReason ? false : undefined}
                        onClick={() => (needsReason ? setClosing(true) : close(t('compliance.inc_closed_note', 'Closed after assessment.')))}
                        data-testid={`${testId}-close-incident`}
                    >
                        {t('compliance.inc_close', 'Close incident')}
                    </Button>
                )}
            </DrawerFooter>
        </>
    );

    const others = steps.others as StepId[];
    const hasActions = !closed && (incident.status === 'open' || !incident.recipients_notified_at || others.length > 0);

    return (
        <SideDrawer open onClose={onClose} header={header} footer={footer} mode={mode} ariaLabel={t(vuln ? 'compliance.vuln_drawer_aria' : 'compliance.inc_drawer_aria', vuln ? 'Vulnerability' : 'Incident')} testId={testId}>
            <IncidentClock incident={incident} variant="block" testId={`${testId}-clock`} />

            {steps.primary && (
                <div className="flex flex-col gap-2" data-testid={`${testId}-next`}>
                    <StepAction key={`${incidentKey}:${steps.primary}:primary`} step={steps.primary as StepId} primary busy={stepBusy(steps.primary as StepId)} onRun={runStep} testId={testId} />
                    {craUnavailable && (
                        <p className={cx('m-0 text-[var(--warning-ink)]', TEXT_SM)} data-testid={`${testId}-cra-unavailable`}>
                            {t('compliance.vuln_reporting_unavailable', 'CRA reporting is not available on this server yet — record the stamps once it is updated.')}
                        </p>
                    )}
                    {steps.primary.startsWith('cra_') && (
                        <p className={cx('m-0 text-[var(--ui-text-muted)]', TEXT_SM)}>
                            {t('compliance.vuln_attestation_note', 'Reporting is an attestation: your organisation files on the ENISA single reporting platform itself; Bee Flow records the stage, the channel and the reference — never the vulnerability details.')}
                        </p>
                    )}
                    {steps.primary === 'authority' && (
                        <p className={cx('m-0 text-[var(--ui-text-muted)]', TEXT_SM)}>
                            {t('compliance.inc_attestation_note', '"Record authority notification" is an attestation: your organisation files with the supervisory authority itself; Bee Flow only records that it was done, by whom and when.')}
                        </p>
                    )}
                </div>
            )}

            <ReportingList incident={incident} testId={testId} />

            {vuln && (
                <DrawerSection label={t('compliance.vuln_details', 'Vulnerability')}>
                    <div className={cx('text-[var(--ui-text)] flex flex-col gap-1', TEXT_SM)}>
                        <div className="font-mono">{Array.isArray(incident.cve_ids) && incident.cve_ids.length ? incident.cve_ids.join(' · ') : t('compliance.vuln_no_cve', 'no CVE id yet')}</div>
                        {incident.exploited_in_wild != null && (
                            <div className={incident.exploited_in_wild ? 'text-[var(--error-ink)]' : ''}>
                                {incident.exploited_in_wild ? t('compliance.vuln_exploited_long', 'Actively exploited — CRA Art. 14(1)') : t('compliance.vuln_not_exploited', 'No active exploitation known')}
                            </div>
                        )}
                        {Array.isArray(incident.affected_products) && incident.affected_products.length > 0 && (
                            <div>{t('compliance.vuln_affected', 'Affects')}: {incident.affected_products.map(p => [p.name, p.version_range].filter(Boolean).join(' ')).join(', ')}</div>
                        )}
                    </div>
                </DrawerSection>
            )}

            {hasActions && (
                <DrawerSection label={t('compliance.inc_actions', 'Actions')} testId={`${testId}-actions`}>
                    <div className="flex flex-wrap gap-2">
                        {incident.status === 'open' && (
                            <Button variant="secondary" icon={Play} disabled={busy} onClick={() => onUpdate?.(incident.id, { status: 'assessing' })} data-testid={`${testId}-assess`}>
                                {t('compliance.inc_start_assess', 'Start assessment')}
                            </Button>
                        )}
                        {!incident.recipients_notified_at && (
                            <Button variant="secondary" icon={Mail} disabled={busy} onClick={() => onNotify?.(incident.id)} data-testid={`${testId}-notify`}>
                                {t('compliance.inc_notify_recipients', 'Notify breach recipients')}
                            </Button>
                        )}
                        {others.map(step => (
                            <StepAction key={`${incidentKey}:${step}`} step={step} busy={stepBusy(step)} onRun={runStep} testId={testId} />
                        ))}
                    </div>
                </DrawerSection>
            )}

            <DrawerSection label={t('compliance.inc_f_title', 'What happened?')}>
                <TextInput value={draft.title} onChange={v => patch({ title: v })} aria-label={t('compliance.inc_f_title', 'What happened?')} data-testid={`${testId}-title`} />
                <TextArea value={draft.description} rows={3} onChange={v => patch({ description: v })} aria-label={t('compliance.inc_f_desc', 'Details')} placeholder={t('compliance.inc_f_desc_ph', 'What data, how many people, how discovered, first containment steps…')} data-testid={`${testId}-description`} />
                <div className="flex items-end gap-4 flex-wrap">
                    <Field label={t('compliance.inc_f_severity', 'Severity')} className="w-[180px]">
                        <Select value={draft.severity} onChange={v => patch({ severity: v })} data-testid={`${testId}-severity-select`}
                            options={SEVERITIES.map(s => ({ value: s, label: t(`compliance.inc_sev_${s}`, SEVERITY_EN[s as keyof typeof SEVERITY_EN]) }))} />
                    </Field>
                    {!vuln && (
                        <label className={cx('inline-flex items-center gap-2 min-h-[var(--ui-height-control)] cursor-pointer text-[var(--ui-text)]', TEXT_MD)}>
                            <Checkbox checked={!!draft.high_risk} onChange={e => patch({ high_risk: e.target.checked })} data-testid={`${testId}-high-risk`} />
                            {t('compliance.inc_f_high_risk', 'High risk for the people involved (triggers Art. 34)')}
                        </label>
                    )}
                </div>
            </DrawerSection>

            {Array.isArray(incident.notes) && incident.notes.length > 0 && (
                <DrawerSection label={t('compliance.inc_notes', 'Log')}>
                    <ul className={cx('m-0 p-0 list-none flex flex-col gap-1.5 text-[var(--ui-text)]', TEXT_SM)}>
                        {incident.notes.map((n, i) => (
                            <li key={i}><span className="text-[var(--ui-text-subtle)] tabular-nums">{n.at ? formatDayTime(n.at) : ''}</span> — {n.text}</li>
                        ))}
                    </ul>
                </DrawerSection>
            )}
        </SideDrawer>
    );
}

const SEVERITY_EN = Object.freeze({ low: 'Low', medium: 'Medium', high: 'High', critical: 'Critical' });

function draftOf(incident: IncidentRecord) {
    return {
        title: incident?.title || '',
        description: incident?.description || '',
        severity: incident?.severity || 'medium',
        high_risk: !!incident?.high_risk,
    };
}

/** The PUT body — allow-listed fields only. */
export function savePatch(draft: { title: string; description: string; severity: string; high_risk?: boolean }, vuln: boolean) {
    const out: { title: string | undefined; description: string | null; severity: string; high_risk?: boolean } = {
        title: String(draft.title || '').trim() || undefined,
        description: String(draft.description || '').trim() || null,
        severity: draft.severity,
    };
    if (!vuln) out.high_risk = !!draft.high_risk;
    return out;
}

/**
 * POST /incidents/:id/cra-report body. The route knows two stages:
 * `early_warning` and `full` (the 72 h notification and the final report,
 * which it stamps together); sending the clock's own stage name
 * ('notification', 'final_report') was refused with a 400.
 */
export function craBody(stage: string, cra: StepFields | undefined) {
    return {
        stage: stage === 'early_warning' ? 'early_warning' : 'full',
        reported_via: String(cra?.reported_via || '').trim() || undefined,
        reference: String(cra?.reference || '').trim() || undefined,
    };
}
