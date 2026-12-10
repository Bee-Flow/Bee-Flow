import { GraduationCap, Plus, CheckCircle2, Users } from 'lucide-react';
import { useMemo, useState } from 'react';
import { fmtDate, Field, TextInput, DateInput, Select, UserSelect, ActionButton, Intro, ReadFailed, RegisterLayout } from './audits/auditForms';
import useHeaderPrimary from './audits/useHeaderPrimary';
import { attestationDueAt, needsAttestation, QUIET_UNTIL_MS } from './trainingAttestation';
import { TranslateParams, useTranslation } from '@/hooks/useTranslation';
import DataTable, { TableRow, TableCell } from '@/components/shared/DataTable';
import DeadlineClock from '@/components/shared/DeadlineClock';
import { EmptyState } from '@/ui/EmptyState';
import SideDrawer, { DrawerSection } from '@/components/shared/SideDrawer';
import maskEmail from '../shared/maskEmail';
import StatusPill from '../shared/StatusPill';
import useDrawerMode from '../shared/useDrawerMode';
import type { ObligationDraft, Person, Obligation, TrainingState, TrainingPageArgs } from './TrainingPage.types';
import { OBLIGATION_KINDS, TrainingPageSection2 } from './TrainingPageSection2';
import TrainingRecordExport from '@/components/admin/learning/TrainingRecordExport';
export { OBLIGATION_KINDS } from './TrainingPageSection2';

/**
 * TrainingPage — personnel training (ISO 27001 cl. 7.2/7.3, AI Act Art. 4) and
 * the ISMS obligation clock, on the shared table pattern.
 *
 * `data.training = { personnel|null, obligations|null, busyId, refresh,
 * attest(userId, note), createObligation(fields), completeObligation(id) }` —
 * the legacy page's onAttest/onCreateObligation/onCompleteObligation.
 *
 * The legacy `DueBadge` is gone: every due date is a shared `DeadlineClock`
 * (`variant="inline"`), so a deadline reads the same here as on the overview.
 * The AI-literacy training record (Learning Center completions, CSV/PDF) is
 * exported from the bottom of the page (components/admin/learning).
 * A training attestation is valid for twelve months — that window IS the
 * personnel clock (trainingAttestation). It stays grey until 30 days are
 * left, and a row carries the attest button only when it needs one
 * (needsAttestation); any row opens the attest drawer. "Add obligation" sits
 * in the section header.
 */

const EMPTY_DRAFT: Readonly<ObligationDraft> = Object.freeze({ kind: 'policy_review', subject: '', title: '', due_at: '', recur_months: '', owner_user_id: '' });

const PERSON_COLUMNS = Object.freeze([
    Object.freeze({ id: 'member', label: 'compliance.training_col_member', width: '1fr' }),
    Object.freeze({ id: 'acks', label: 'compliance.training_col_acks', width: '120px' }),
    Object.freeze({ id: 'learning', label: 'compliance.training_col_learning', width: '120px', foldBelow: 1180 }),
    Object.freeze({ id: 'attested', label: 'compliance.training_valid_col', width: '170px' }),
    Object.freeze({ id: 'action', label: '', width: '150px' }),
]);
const PERSON_FALLBACKS: Readonly<Record<string, string>> = Object.freeze({ member: 'Member', acks: 'Policies', learning: 'Learning', attested: 'Training valid' });

const OBL_COLUMNS = Object.freeze([
    Object.freeze({ id: 'kind', label: 'compliance.obl_col_kind', width: '150px' }),
    Object.freeze({ id: 'title', label: 'compliance.obl_col_title', width: '1fr' }),
    Object.freeze({ id: 'due', label: 'compliance.obl_col_due', width: '170px' }),
    Object.freeze({ id: 'owner', label: 'compliance.obl_col_owner', width: '150px', foldBelow: 1180 }),
    Object.freeze({ id: 'action', label: '', width: '130px' }),
]);
const OBL_FALLBACKS: Readonly<Record<string, string>> = Object.freeze({ kind: 'Kind', title: 'Obligation', due: 'Due', owner: 'Owner' });

export default function TrainingPage({ data = {}, isMobile = false, setHeaderActions = undefined }: TrainingPageArgs) {
    const { t, resolvedLocale } = useTranslation();
    const state = data.training || {};
    const orgUsers = data.orgUsers ?? null;
    const personnel = state.personnel;
    const obligations = state.obligations;
    const personnelLoading = personnel === null || personnel === undefined;
    const personnelFailed = !personnelLoading && !Array.isArray(personnel);
    const oblLoading = obligations === null || obligations === undefined;
    const oblFailed = !oblLoading && !Array.isArray(obligations);
    const [attestFor, setAttestFor] = useState<string | null>(null);
    const [note, setNote] = useState('');
    const [creating, setCreating] = useState(false);
    const [draft, setDraft] = useState<ObligationDraft>(EMPTY_DRAFT);
    const [frameRef, drawerMode] = useDrawerMode({ isMobile });
    const openAttest = (userId: string) => { setCreating(false); setNote(''); setAttestFor(userId); };
    const addLabel = t('compliance.obl_add', 'Add obligation');
    const headerHasCreate = useHeaderPrimary(setHeaderActions, { label: addLabel, icon: Plus, onClick: () => { setAttestFor(null); setCreating(true); } });
    const doneOn = (o: Obligation) => t('compliance.obl_completed_at', 'Done {date}', { date: fmtDate(o.completed_at, resolvedLocale) });

    const personRows = useMemo(() => (Array.isArray(personnel) ? personnel : []), [personnel]);
    const oblRows = Array.isArray(obligations) ? obligations : [];
    const attestPerson = useMemo(() => personRows.find(p => p.user_id === attestFor) || null, [personRows, attestFor]);

    // An action column carries no header label — nothing to translate, no empty key.
    const personColumns = PERSON_COLUMNS.map(c => ({ ...c, label: c.label ? t(c.label, PERSON_FALLBACKS[c.id]) : '' }));
    const oblColumns = OBL_COLUMNS.map(c => ({ ...c, label: c.label ? t(c.label, OBL_FALLBACKS[c.id]) : '' }));

    const submitAttest = async () => {
        if (!attestPerson) return;
        await state.attest?.(attestPerson.user_id, note.trim() || undefined);
        setAttestFor(null);
        setNote('');
    };

    const submitCreate = async () => {
        if (!draft.title.trim() || !draft.due_at) return;
        await state.createObligation?.({
            kind: draft.kind,
            subject: draft.subject.trim() || undefined,
            title: draft.title.trim(),
            due_at: draft.due_at,
            recur_months: draft.recur_months ? Number(draft.recur_months) : undefined,
            owner_user_id: draft.owner_user_id || undefined,
        });
        setDraft(EMPTY_DRAFT);
        setCreating(false);
    };

    const drawer = creating ? (
        <SideDrawer
            open
            onClose={() => setCreating(false)}
            mode={drawerMode}
            width={380}
            ariaLabel={addLabel}
            testId="obligation-drawer"
            header={<span className="text-[length:var(--ui-text-md)] leading-[var(--ui-leading-md)] font-semibold text-[var(--ui-text)]">{addLabel}</span>}
            footer={(
                <div className="flex items-center gap-2">
                    <ActionButton variant="primary" disabled={!draft.title.trim() || !draft.due_at} onClick={submitCreate} data-testid="obligation-create-submit">
                        {t('compliance.obl_create', 'Add to the clock')}
                    </ActionButton>
                    <ActionButton onClick={() => setCreating(false)} data-testid="obligation-create-cancel">
                        {t('common.cancel', 'Cancel')}
                    </ActionButton>
                </div>
            )}
        >
            <DrawerSection label={t('compliance.obl_f_kind', 'Kind')}>
                <Select
                    value={draft.kind}
                    onChange={v => setDraft(d => ({ ...d, kind: v }))}
                    options={Object.entries(OBLIGATION_KINDS).map(([k, v]) => ({ value: k, label: t(v.key, v.en) }))}
                    data-testid="obligation-f-kind"
                />
            </DrawerSection>
            <DrawerSection label={t('compliance.obl_f_title', 'Title')}>
                <TextInput value={draft.title} autoFocus onChange={v => setDraft(d => ({ ...d, title: v }))} data-testid="obligation-f-title" />
            </DrawerSection>
            <DrawerSection label={t('compliance.obl_f_subject', 'Subject')}>
                <TextInput value={draft.subject} onChange={v => setDraft(d => ({ ...d, subject: v }))} data-testid="obligation-f-subject" />
            </DrawerSection>
            <div className="grid grid-cols-2 gap-3">
                <Field label={t('compliance.obl_f_due', 'Due date')}>
                    <DateInput value={draft.due_at} onChange={v => setDraft(d => ({ ...d, due_at: v }))} data-testid="obligation-f-due" />
                </Field>
                <Field label={t('compliance.obl_f_recur', 'Repeat (months)')} hint={t('compliance.obl_recur_hint', 'Leave empty for a one-off')}>
                    <TextInput type="number" min={0} max={120} value={draft.recur_months} onChange={v => setDraft(d => ({ ...d, recur_months: v }))} data-testid="obligation-f-recur" />
                </Field>
            </div>
            <DrawerSection label={t('compliance.obl_f_owner', 'Owner')}>
                <UserSelect
                    value={draft.owner_user_id}
                    orgUsers={orgUsers}
                    noneLabel={t('compliance.obl_owner_none', 'No owner')}
                    onChange={v => setDraft(d => ({ ...d, owner_user_id: v }))}
                    data-testid="obligation-f-owner"
                />
            </DrawerSection>
        </SideDrawer>
    ) : (attestPerson && (
        <SideDrawer
            open
            onClose={() => { setAttestFor(null); setNote(''); }}
            mode={drawerMode}
            width={380}
            ariaLabel={t('compliance.training_attest', 'Attest training')}
            testId="attest-drawer"
            header={(
                <div className="flex flex-col gap-0.5 min-w-0">
                    <span className="text-[length:var(--ui-text-md)] leading-[var(--ui-leading-md)] font-semibold text-[var(--ui-text)] truncate">{attestPerson.displayName || maskEmail(attestPerson.email)}</span>
                    <span className="text-[length:var(--ui-text-sm)] leading-[var(--ui-leading-sm)] text-[var(--ui-text-subtle)] truncate">{maskEmail(attestPerson.email)}</span>
                </div>
            )}
            footer={(
                <div className="flex items-center gap-2">
                    <ActionButton variant="primary" icon={CheckCircle2} disabled={state.busyId === attestPerson.user_id} onClick={submitAttest} data-testid="attest-submit">
                        {t('compliance.training_attest_confirm', 'Record attestation')}
                    </ActionButton>
                    <ActionButton onClick={() => { setAttestFor(null); setNote(''); }} data-testid="attest-cancel">
                        {t('common.cancel', 'Cancel')}
                    </ActionButton>
                </div>
            )}
        >
            <DrawerSection label={t('compliance.training_attest_note', 'Note')} hint={t('compliance.training_attest_hint', 'Which training, given when and by whom — this is your record, not ours.')}>
                <TextInput value={note} autoFocus onChange={setNote} placeholder={t('compliance.training_attest_note_ph', 'Security awareness, 12 Sep, external trainer')} data-testid="attest-note" />
            </DrawerSection>
            {attestPerson.attested_at && (
                <div className="text-[length:var(--ui-text-sm)] leading-[var(--ui-leading-sm)] text-[var(--ui-text-subtle)]" data-testid="attest-previous">
                    {t('compliance.training_attested_at', 'Training attested {date}', { date: fmtDate(attestPerson.attested_at, resolvedLocale) })}
                    {attestPerson.attested_note ? ` · ${attestPerson.attested_note}` : ''}
                </div>
            )}
        </SideDrawer>
    ));

    return (
        <RegisterLayout
            isMobile={isMobile}
            drawerMode={drawerMode}
            frameRef={frameRef}
            testId="training-page"
            drawer={drawer}
            toolbar={(
                <>
                    <Intro testId="training-intro">
                        {t('compliance.training_intro', 'Who acknowledged which policy, who was trained, and what the ISMS owes itself next.')}
                    </Intro>
                    {!headerHasCreate && (
                        <ActionButton variant="primary" icon={Plus} onClick={() => { setAttestFor(null); setCreating(true); }} data-testid="obligation-add">{addLabel}</ActionButton>
                    )}
                </>
            )}
        >
            <TrainingPageSection t={t} personnelFailed={personnelFailed} personColumns={personColumns} personRows={personRows} personnelLoading={personnelLoading} isMobile={isMobile} openAttest={openAttest} state={state} creating={creating} attestFor={attestFor} resolvedLocale={resolvedLocale} />

            <TrainingPageSection2 t={t} oblFailed={oblFailed} oblColumns={oblColumns} oblRows={oblRows} oblLoading={oblLoading} isMobile={isMobile} orgUsers={orgUsers} doneOn={doneOn} state={state} />

            {/* AI literacy (AI Act art. 4): the Learning Center's training record, the same file the Academy admin view exports. */}
            <TrainingRecordExport source="compliance" />
        </RegisterLayout>
    );
}

function TrainingPageSection({ t, personnelFailed, personColumns, personRows, personnelLoading, isMobile, openAttest, state, creating, attestFor, resolvedLocale }: { t: (key: string | undefined, fallbackOrParams?: string | TranslateParams, params?: TranslateParams | null) => string; personnelFailed: boolean; personColumns: ({ label: string; id: "member"; width: "1fr"; } | { label: string; id: "acks"; width: "120px"; } | { label: string; id: "learning"; width: "120px"; foldBelow: 1180; } | { label: string; id: "attested"; width: "170px"; } | { label: string; id: "action"; width: "150px"; })[]; personRows: Person[]; personnelLoading: boolean; isMobile: boolean; openAttest: (userId: string) => void; state: TrainingState; creating: boolean; attestFor: string | null; resolvedLocale: string; }) {
    return <section className="flex flex-col gap-3" data-testid="training-personnel">
        <h2 className="m-0 font-semibold text-[length:var(--ui-text-lg)] leading-[var(--ui-leading-lg)] text-[var(--ui-text)] flex items-center gap-1.5">
            <GraduationCap className="size-4" aria-hidden="true" />
            {t('compliance.training_personnel_title', 'People')}
        </h2>
        {personnelFailed ? (
            <ReadFailed testId="training-personnel-failed">
                {t('compliance.training_personnel_failed', 'The personnel list could not be read.')}
            </ReadFailed>
        ) : (
            <DataTable
                columns={personColumns}
                rows={personRows}
                rowKey={(p) => p.user_id}
                loading={personnelLoading}
                isMobile={isMobile}
                ariaLabel={t('compliance.training_personnel_title', 'People')}
                testId="training-personnel-table"
                empty={<EmptyState icon={Users} message={t('compliance.training_no_personnel', 'No members in this organisation yet')} />}
                renderCard={(p) => {
                    // Counts the server did not state render nothing (never "0 / 0").
                    const known = p.policy_acks != null && p.policy_total != null;
                    const acked = p.policy_acks;
                    const total = p.policy_total;
                    const full = known && total != null && total > 0 && acked != null && acked >= total;
                    const dueAt = attestationDueAt(p);
                    return (
                        <div className="w-full min-w-0 flex items-center gap-2" data-testid={`training-person-card-${p.user_id}`}>
                            <button type="button" onClick={() => openAttest(p.user_id)} className="flex-1 min-w-0 text-left min-h-[44px] flex flex-col justify-center gap-1 rounded-[var(--ui-radius-md)] focus-visible:outline-[length:var(--ui-focus-width)] focus-visible:outline-solid focus-visible:outline-offset-2 focus-visible:outline-[color:var(--ui-focus)]" data-testid={`training-person-open-card-${p.user_id}`}>
                                <span className="text-[length:var(--ui-text-md)] leading-[var(--ui-leading-md)] font-medium text-[var(--ui-text)] truncate">{p.displayName || maskEmail(p.email)}</span>
                                <span className="text-[length:var(--ui-text-sm)] leading-[var(--ui-leading-sm)] text-[var(--ui-text-subtle)] truncate">{maskEmail(p.email)}</span>
                                <span className="flex items-center gap-2 min-w-0 text-[length:var(--ui-text-sm)] leading-[var(--ui-leading-sm)]">
                                    {known && (
                                        <StatusPill tone={full ? 'success' : (total != null && total > 0 ? 'warning' : 'neutral')} testId={`training-acks-card-${p.user_id}`}>
                                            {`${acked} / ${total}`}
                                        </StatusPill>
                                    )}
                                    {dueAt
                                        ? <DeadlineClock dueAt={dueAt} startedAt={p.attested_at} variant="inline" quietUntilMs={QUIET_UNTIL_MS} className="[&[data-quiet]]:font-normal" testId={`training-clock-card-${p.user_id}`} />
                                        : <span className="text-[var(--ui-text-subtle)] truncate" data-testid={`training-never-card-${p.user_id}`}>{t('compliance.training_never_attested', 'Never attested')}</span>}
                                </span>
                            </button>
                            {needsAttestation(p) && (
                                <ActionButton icon={GraduationCap} disabled={state.busyId === p.user_id} onClick={() => openAttest(p.user_id)} className="flex-shrink-0 min-h-[44px]" data-testid={`training-attest-card-${p.user_id}`}>
                                    {p.attested_at ? t('compliance.training_reattest', 'Re-attest') : t('compliance.training_attest', 'Attest training')}
                                </ActionButton>
                            )}
                        </div>
                    );
                } }
                renderRow={(p, ctx) => {
                    // Both counts or neither: `?? 0` used to print "0 / 0" for a
                    // person the server said nothing about, which reads as "this
                    // person has acknowledged nothing" rather than "we don't know".
                    // The phone card (renderCard, above) already does it this way.
                    const known = typeof p.policy_acks === 'number' && typeof p.policy_total === 'number';
                    const acked = known ? p.policy_acks : null;
                    const total = known ? p.policy_total : null;
                    const full = known && total != null && total > 0 && acked != null && acked >= total;
                    const dueAt = attestationDueAt(p);
                    return (
                        <TableRow columns={ctx.columns} accent={full ? 'success' : (known && total != null && total > 0 ? 'warning' : 'neutral')} selected={!creating && attestFor === p.user_id}
                            onClick={() => openAttest(p.user_id)} testId={`training-person-${p.user_id}`}>
                            <TableCell column={ctx.columns[0]}>
                                <span className="flex flex-col min-w-0">
                                    <span className="font-medium text-[var(--ui-text)] truncate">{p.displayName || maskEmail(p.email)}</span>
                                    <span className="text-[length:var(--ui-text-sm)] leading-[var(--ui-leading-sm)] text-[var(--ui-text-subtle)] truncate" data-testid={`training-email-${p.user_id}`}>{maskEmail(p.email)}</span>
                                </span>
                            </TableCell>
                            <TableCell column={ctx.columns[1]}>
                                {known ? (
                                    <StatusPill tone={full ? 'success' : (total != null && total > 0 ? 'warning' : 'neutral')} testId={`training-acks-${p.user_id}`}>
                                        {`${acked} / ${total}`}
                                    </StatusPill>
                                ) : <span className="text-[var(--ui-text-subtle)]">—</span>}
                            </TableCell>
                            <TableCell column={ctx.columns[2]}>
                                {p.learning_done != null
                                    ? <span className="text-[var(--ui-text-muted)] tabular-nums" data-testid={`training-learning-${p.user_id}`}>{p.learning_done}</span>
                                    : <span className="text-[var(--ui-text-subtle)]">—</span>}
                            </TableCell>
                            <TableCell column={ctx.columns[3]}>
                                {dueAt
                                    ? <span title={fmtDate(dueAt, resolvedLocale)}><DeadlineClock dueAt={dueAt} startedAt={p.attested_at} variant="inline" quietUntilMs={QUIET_UNTIL_MS} className="[&[data-quiet]]:font-normal" testId={`training-clock-${p.user_id}`} /></span>
                                    : <span className="text-[var(--ui-text-subtle)]" data-testid={`training-never-${p.user_id}`}>{t('compliance.training_never_attested', 'Never attested')}</span>}
                            </TableCell>
                            <TableCell column={ctx.columns[4]}>
                                {needsAttestation(p) && (
                                    <ActionButton size="sm" icon={GraduationCap} disabled={state.busyId === p.user_id}
                                        onClick={(e) => { e.stopPropagation(); openAttest(p.user_id); } } data-testid={`training-attest-${p.user_id}`}>
                                        {p.attested_at ? t('compliance.training_reattest', 'Re-attest') : t('compliance.training_attest', 'Attest training')}
                                    </ActionButton>
                                )}
                            </TableCell>
                        </TableRow>
                    );
                } } />
        )}
    </section>;
}
