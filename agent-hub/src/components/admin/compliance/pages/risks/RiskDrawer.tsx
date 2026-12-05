import { useState } from 'react';
import type { SideDrawerMode } from '@/components/shared/SideDrawer';
import { CheckCircle2, Plus, ShieldCheck } from 'lucide-react';
import { useTranslation } from '@/hooks/useTranslation';
import SideDrawer, { DrawerSection, DrawerId, DrawerFooter } from '@/components/shared/SideDrawer';
import { Button } from '@/ui/Button';
import { cx, TEXT_MD, TEXT_SM, TEXT_XS } from '@/ui/cx';
import { Field, TextInput, TextArea, DateInput, Select } from '../audits/auditForms';
import { useDateFormat } from '../../shared/formatDates';
import { CATEGORIES, OPTIONS, SCALE, RISK_STATUSES, ScorePill, RiskStatusPill, riskRef, ownerName } from './RisksTable';
import type { Member, RiskDraft, RiskPatch, TreatmentDraft } from './riskDraft';
import { acceptPatchOf, draftOf, memberOptions, patchOf, treatmentOf } from './riskDraft';
import type { RiskRecord } from './RisksTable';

/** A treatment as GET /iso/risks lists it (stores/riskStore.js `iso_risk_treatments`). */
export interface RiskTreatment {
    id: number;
    risk_id: number;
    option: string;
    description?: string | null;
    due_at?: string | null;
    done_at?: string | null;
}

interface RiskDrawerProps {
    risk?: RiskRecord | null;
    treatments?: RiskTreatment[];
    orgUsers?: Member[] | null;
    busy?: boolean;
    onUpdate?: (id: number, patch: RiskPatch) => unknown;
    onAddTreatment?: (riskId: number, fields: ReturnType<typeof treatmentOf>) => unknown;
    onClose?: () => void;
    mode?: SideDrawerMode;
    testId?: string;
}

/**
 * RiskDrawer — one register row: the edit form (title, scenario, category,
 * likelihood × impact, owner, next review, status), the acceptance stamp
 * (an explicit, recorded human decision — never automatic) and the
 * treatment plan with the add-treatment row. Same handlers as the legacy
 * page: onUpdate(id, patch), onAddTreatment(riskId, fields).
 *
 * The footer holds the two decisions: "Accept risk" (secondary, left) and
 * "Save changes" (primary, right). Accepting sends the whole draft WITH the
 * new status in one write (riskDraft.acceptPatchOf). The form state and the
 * bodies it sends live in riskDraft.ts.
 */
const EMPTY_TREATMENT: Readonly<TreatmentDraft> = Object.freeze({ option: 'mitigate', description: '', due_at: '' });

export default function RiskDrawer({ risk, treatments = [], orgUsers, busy = false, onUpdate, onAddTreatment, onClose, mode = 'inline', testId = 'risk-drawer' }: RiskDrawerProps) {
    const { t } = useTranslation();
    const { formatDay } = useDateFormat();
    const [draft, setDraft] = useState(() => draftOf(risk));
    const [treat, setTreat] = useState<TreatmentDraft>(EMPTY_TREATMENT);
    // A fresh draft when another risk opens or this one changed on the
    // server — during render, so typing is never reset by a parent re-render.
    const riskKey = `${risk?.id}:${risk?.updated_at}`;
    const [seenRisk, setSeenRisk] = useState(riskKey);
    if (seenRisk !== riskKey) {
        setSeenRisk(riskKey);
        setDraft(draftOf(risk)); setTreat(EMPTY_TREATMENT);
    }

    if (!risk) return null;
    const patch = (p: Partial<RiskDraft>) => setDraft(d => ({ ...d, ...p }));
    const preview = { ...risk, likelihood: Number(draft.likelihood), impact: Number(draft.impact), score: Number(draft.likelihood) * Number(draft.impact) };

    const header = (
        <div className="flex items-center gap-2 min-w-0">
            <DrawerId>{riskRef(risk)}</DrawerId>
            <span className={cx('truncate font-semibold text-[var(--ui-text)]', TEXT_MD)} title={risk.title}>{risk.title}</span>
            <RiskStatusPill status={risk.status} className="flex-shrink-0" />
        </div>
    );

    const canAccept = risk.status !== 'accepted' && risk.status !== 'closed';
    const footer = (
        <DrawerFooter
            onPrimary={() => onUpdate?.(risk.id, patchOf(draft))}
            primaryLabel={t('compliance.risk_save', 'Save changes')}
            primaryDisabled={busy || !draft.title.trim()}
            testId={`${testId}-actions`}
        >
            {canAccept && (
                <Button variant="secondary" icon={CheckCircle2} disabled={busy} onClick={() => onUpdate?.(risk.id, acceptPatchOf(draft))} data-testid={`${testId}-accept`}>
                    {t('compliance.risk_accept_button', 'Accept risk')}
                </Button>
            )}
        </DrawerFooter>
    );

    return (
        <SideDrawer open onClose={onClose} header={header} footer={footer} mode={mode} ariaLabel={t('compliance.risk_drawer_aria', 'Risk')} testId={testId}>
            <DrawerSection label={t('compliance.risk_f_title', 'Title')}>
                <TextInput value={draft.title} onChange={v => patch({ title: v })} aria-label={t('compliance.risk_f_title', 'Title')} data-testid={`${testId}-title`} />
                <TextArea rows={3} value={draft.description} onChange={v => patch({ description: v })} placeholder={t('compliance.risk_f_desc_ph', 'What could go wrong, and what would the consequence be?')} data-testid={`${testId}-description`} />
            </DrawerSection>

            <DrawerSection label={t('compliance.risk_col_score', 'Score')} hint={t('compliance.risk_score_hint', 'likelihood × impact, 1–5 each')}>
                <div className="grid grid-cols-[1fr_1fr_auto] items-end gap-3">
                    <Field label={t('compliance.risk_f_likelihood', 'Likelihood (1–5)')}>
                        <Select value={String(draft.likelihood)} onChange={v => patch({ likelihood: v })} data-testid={`${testId}-likelihood`}
                            options={SCALE.map(n => ({ value: n, label: n }))} />
                    </Field>
                    <Field label={t('compliance.risk_f_impact', 'Impact (1–5)')}>
                        <Select value={String(draft.impact)} onChange={v => patch({ impact: v })} data-testid={`${testId}-impact`}
                            options={SCALE.map(n => ({ value: n, label: n }))} />
                    </Field>
                    <div className="flex h-[var(--ui-height-control)] items-center"><ScorePill risk={preview} testId={`${testId}-score`} /></div>
                </div>
                <div className="grid grid-cols-2 gap-3">
                    <Field label={t('compliance.risk_f_category', 'Category')}>
                        <Select value={draft.category} onChange={v => patch({ category: v })} data-testid={`${testId}-category`}
                            options={[
                                ...CATEGORIES.map(c => ({ value: c, label: t(`compliance.risk_cat_${c}`, c) })),
                                ...(CATEGORIES.includes(draft.category) ? [] : [{ value: draft.category, label: draft.category }]),
                            ]} />
                    </Field>
                    <Field label={t('compliance.risk_col_status', 'Status')}>
                        <Select value={draft.status} onChange={v => patch({ status: v })} data-testid={`${testId}-status`}
                            options={RISK_STATUSES.filter(s => s !== 'accepted' || draft.status === 'accepted').map(s => ({ value: s, label: t(`compliance.risk_status_${s}`, s) }))} />
                    </Field>
                    <Field label={t('compliance.risk_f_review_due', 'Next review')}>
                        <DateInput value={draft.review_due_at} onChange={v => patch({ review_due_at: v })} data-testid={`${testId}-review`} />
                    </Field>
                </div>
            </DrawerSection>

            <DrawerSection label={t('compliance.risk_f_owner', 'Owner')}>
                <Select value={draft.owner_user_id} onChange={v => patch({ owner_user_id: v })} disabled={busy}
                    aria-label={t('compliance.risk_f_owner', 'Owner')} data-testid={`${testId}-owner`}
                    options={[{ value: '', label: t('compliance.risk_owner_none', 'No owner') }, ...memberOptions(orgUsers, draft.owner_user_id)]} />
            </DrawerSection>

            <DrawerSection label={t('compliance.risk_acceptance', 'Acceptance')}>
                {risk.status === 'accepted' && risk.accepted_at ? (
                    <div className={cx('inline-flex items-center gap-1.5 text-[var(--success-ink)]', TEXT_MD)} data-testid={`${testId}-accepted`}>
                        <ShieldCheck className="size-4" aria-hidden="true" />
                        {t('compliance.risk_accepted_stamp', 'Accepted by {name} on {date}', { name: ownerName(orgUsers, risk.accepted_by) || '—', date: formatDay(risk.accepted_at) || '—' })}
                    </div>
                ) : risk.status !== 'closed' ? (
                    <p className={cx('m-0 text-[var(--ui-text-muted)]', TEXT_SM)} data-testid={`${testId}-accept-note`}>{t('compliance.risk_accept_note', 'Accepting is a management decision: it records who accepted this risk and when. Nothing is ever accepted automatically.')}</p>
                ) : (
                    <p className={cx('m-0 text-[var(--ui-text-muted)]', TEXT_SM)}>{t('compliance.risk_closed_note', 'Closed — no acceptance needed.')}</p>
                )}
            </DrawerSection>

            <DrawerSection label={t('compliance.risk_treatments', 'Treatment plan')} hint={treatments.length ? String(treatments.length) : null}>
                {treatments.length === 0 ? (
                    <p className={cx('m-0 text-[var(--ui-text-muted)]', TEXT_SM)}>{t('compliance.risk_no_treatments', 'No treatments recorded yet.')}</p>
                ) : (
                    <ul className="m-0 p-0 list-none flex flex-col gap-1" data-testid={`${testId}-treatments`}>
                        {treatments.map(tr => (
                            <li key={tr.id} className={cx('flex items-center gap-2 rounded-[var(--ui-radius-md)] px-3 py-2 bg-[var(--ui-bg-subtle)]', TEXT_SM)} data-done={tr.done_at ? 'true' : 'false'}>
                                <span className={cx('font-medium', tr.done_at ? 'text-[var(--success-ink)]' : 'text-[var(--ui-text)]')}>
                                    {t(`compliance.risk_opt_${tr.option}`, tr.option)}
                                </span>
                                <span className="flex-1 min-w-0 truncate text-[var(--ui-text-muted)]" title={tr.description || undefined}>{tr.description || '—'}</span>
                                <span className={cx('text-[var(--ui-text-subtle)] whitespace-nowrap', TEXT_XS)}>
                                    {tr.done_at ? t('compliance.risk_t_done', 'Done {date}', { date: formatDay(tr.done_at) || '—' }) : tr.due_at ? `${t('compliance.risk_t_due', 'Due')} ${formatDay(tr.due_at) || '—'}` : '—'}
                                </span>
                            </li>
                        ))}
                    </ul>
                )}
                <div className="flex flex-wrap items-center gap-2">
                    <Select value={treat.option} onChange={v => setTreat(s => ({ ...s, option: v }))} className="w-auto" data-testid={`${testId}-t-option`}
                        options={OPTIONS.map(o => ({ value: o, label: t(`compliance.risk_opt_${o}`, o) }))} />
                    <TextInput value={treat.description} onChange={v => setTreat(s => ({ ...s, description: v }))} placeholder={t('compliance.risk_t_desc', 'What will be done')} aria-label={t('compliance.risk_t_desc', 'What will be done')} className="flex-1 min-w-[140px] w-auto" data-testid={`${testId}-t-desc`} />
                    <DateInput value={treat.due_at} onChange={v => setTreat(s => ({ ...s, due_at: v }))} aria-label={t('compliance.risk_t_due', 'Due')} className="w-auto" data-testid={`${testId}-t-due`} />
                    <Button variant="secondary" icon={Plus} disabled={busy}
                        onClick={async () => { await onAddTreatment?.(risk.id, treatmentOf(treat)); setTreat(EMPTY_TREATMENT); }}
                        data-testid={`${testId}-t-add`}>
                        {t('compliance.risk_t_add', 'Add treatment')}
                    </Button>
                </div>
            </DrawerSection>
        </SideDrawer>
    );
}
