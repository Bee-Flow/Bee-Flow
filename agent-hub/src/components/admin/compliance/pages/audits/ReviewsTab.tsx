import { CalendarCheck, Plus } from 'lucide-react';
import { useMemo, useState } from 'react';
import {
    userName, fmtDate, Field, DateInput, TextArea, UserChecklist, ActionButton, Intro, RegisterLayout,
} from './auditForms';
import { mrInputLabel, mrInputValue } from './isoProcessHelpers';
import useHeaderPrimary from './useHeaderPrimary';
import type { SetHeaderActions } from './useHeaderPrimary';
import { useTranslation } from '@/hooks/useTranslation';
import DataTable, { TableRow, TableCell, TABLE_FOLDED_ONLY } from '@/components/shared/DataTable';
import { EmptyState } from '@/ui/EmptyState';
import SideDrawer, { DrawerSection } from '@/components/shared/SideDrawer';
import useDrawerMode from '../../shared/useDrawerMode';
import type { OrgUser } from '../accessAuditLabels';
import { cx, FOCUS_RING, TEXT_MD, TEXT_SM } from '@/ui/cx';

/**
 * ReviewsTab — management reviews (clause 9.3). The 9.3.2 inputs are
 * auto-collected (`mrInputs`) and shown as the agenda card; recording a
 * review snapshots them with HUMAN minutes. Nothing here generates minutes.
 *
 * Inputs read as labelled figures (isoProcessHelpers' MR_INPUT_LABELS; a key
 * it does not know keeps its own words), a date as a date, and attendees by
 * name.
 */

/** The inputs as a compact grid of labelled figures: three across the page, two in a drawer. */
interface MrInputRowsProps {
    inputs: Record<string, unknown>;
    testId: string;
    narrow?: boolean;
}

function MrInputRows({ inputs, testId, narrow = false }: MrInputRowsProps) {
    const { t, resolvedLocale } = useTranslation();
    return (
        <dl className={`m-0 grid gap-x-4 gap-y-2.5 ${narrow ? 'grid-cols-2' : 'grid-cols-2 sm:grid-cols-3'}`} data-testid={testId}>
            {Object.entries(inputs).map(([k, v]) => (
                <div key={k} className="flex flex-col gap-0.5 min-w-0" data-testid={testId ? `${testId}-${k}` : undefined}>
                    <dt className={cx('text-[var(--ui-text-subtle)]', TEXT_SM)}>{mrInputLabel(t, k)}</dt>
                    <dd className={cx('m-0 font-semibold tabular-nums text-[var(--ui-text)] [overflow-wrap:anywhere]', TEXT_MD)}>{mrInputValue(k, v, resolvedLocale)}</dd>
                </div>
            ))}
        </dl>
    );
}

/** The first line of the minutes, for a row that has no room for more. */
const firstLine = (text: string) => String(text || '').split(/\r?\n/).find(l => l.trim()) || '';

const EMPTY_DRAFT: Readonly<ReviewDraft> = Object.freeze({ held_at: '', attendees: [], decisions: '' });

interface ReviewDraft {
    held_at: string;
    attendees: (string | number)[];
    decisions: string;
}

interface Review {
    id: number;
    held_at: string;
    attendees: (string | { id: string; name?: string })[];
    decisions: string;
    inputs?: Record<string, unknown> | null;
}

interface ReviewsTabArgs {
    audit: {
        reviews?: Review[] | null;
        mrInputs?: Record<string, unknown> | null;
        busy?: boolean;
        createReview: (body: { held_at: string; attendees: { id: string | number; name: string | number | null }[]; decisions: string | undefined; inputs: Record<string, unknown> }) => unknown;
    };
    orgUsers: OrgUser[] | null;
    isMobile?: boolean | undefined;
    focusId?: string | number | null;
    setHeaderActions?: SetHeaderActions;
}

export default function ReviewsTab({ audit, orgUsers, isMobile = false, focusId = null, setHeaderActions = undefined }: ReviewsTabArgs) {
    const { t, resolvedLocale } = useTranslation();
    const { reviews, mrInputs, busy, createReview } = audit;
    const loading = reviews === null || reviews === undefined;
    const list = useMemo(() => (Array.isArray(reviews) ? reviews : []), [reviews]);
    const hasInputs = mrInputs && typeof mrInputs === 'object' && Object.keys(mrInputs).length > 0;

    const [selectedId, setSelectedId] = useState<string | number | null>(focusId || null);
    const [creating, setCreating] = useState(false);
    const [draft, setDraft] = useState<ReviewDraft>(EMPTY_DRAFT);
    const [frameRef, drawerMode] = useDrawerMode({ isMobile });
    const [prevFocusId, setPrevFocusId] = useState(focusId);
    if (prevFocusId !== focusId) {
        setPrevFocusId(focusId);
        if (focusId) setSelectedId(String(focusId));
    }
    const selected = useMemo(() => list.find(r => String(r.id) === String(selectedId)) || null, [list, selectedId]);
    const recordLabel = t('compliance.mr_record', 'Record review');
    const headerHasCreate = useHeaderPrimary(setHeaderActions, {
        label: recordLabel, icon: Plus, onClick: () => { setSelectedId(null); setCreating(true); },
    });

    // Older reviews stored bare user ids, newer ones { id, name }: a name either way.
    const attendeeNames = (r: Review) => (Array.isArray(r.attendees) ? r.attendees : [])
        .map(a => ((a && typeof a === 'object') ? (a.name || userName(orgUsers, a.id)) : userName(orgUsers, String(a))))
        .filter(Boolean);

    const submit = () => {
        if (!draft.held_at) return;
        createReview({
            held_at: draft.held_at,
            attendees: draft.attendees.map(id => ({ id, name: userName(orgUsers, id) })),
            decisions: draft.decisions.trim() || undefined,
            inputs: mrInputs || {},
        });
        setDraft(EMPTY_DRAFT);
        setCreating(false);
    };

    const columns = [
        { id: 'held', width: '120px', label: t('compliance.mr_f_held', 'Held on') },
        { id: 'attendees', width: '1fr', label: t('compliance.mr_attendees', 'Attendees') },
        { id: 'decisions', width: '1.4fr', label: t('compliance.mr_decisions', 'Decisions'), foldBelow: 900 },
    ];

    let drawer = null;
    if (creating) {
        drawer = (
            <SideDrawer open onClose={() => setCreating(false)} mode={drawerMode} ariaLabel={recordLabel} testId="review-create-drawer"
                header={<div className={cx('font-semibold text-[var(--ui-text)]', TEXT_MD)}>{recordLabel}</div>}
                footer={(
                    <div className="flex flex-col gap-2">
                        <div className={cx('text-[var(--ui-text-subtle)]', TEXT_SM)}>{t('compliance.mr_minutes_note', 'Minutes are written by a person, never generated — the review is only worth what leadership actually decided.')}</div>
                        <div className="flex gap-2">
                            <ActionButton variant="primary" disabled={busy || !draft.held_at} onClick={submit} data-testid="review-create-submit">{t('compliance.mr_create', 'Record minutes')}</ActionButton>
                            <ActionButton onClick={() => setCreating(false)}>{t('compliance.audit_cancel', 'Cancel')}</ActionButton>
                        </div>
                    </div>
                )}>
                <Field label={t('compliance.mr_f_held', 'Held on')}>
                    <DateInput value={draft.held_at} autoFocus onChange={v => setDraft(d => ({ ...d, held_at: v }))} data-testid="review-f-held" />
                </Field>
                <Field label={t('compliance.mr_f_attendees', 'Attendees')}>
                    <UserChecklist value={draft.attendees} orgUsers={orgUsers} onChange={v => setDraft(d => ({ ...d, attendees: v }))} testId="review-f-attendees" />
                </Field>
                <Field label={t('compliance.mr_f_decisions', 'Decisions & actions (minutes)')}>
                    <TextArea rows={5} value={draft.decisions} placeholder={t('compliance.mr_f_decisions_ph', 'What did management decide? Resource changes, risk acceptances, improvement actions…')} onChange={v => setDraft(d => ({ ...d, decisions: v }))} data-testid="review-f-decisions" />
                </Field>
            </SideDrawer>
        );
    } else if (selected) {
        const r = selected;
        const snapshot = r.inputs && typeof r.inputs === 'object' && Object.keys(r.inputs).length > 0;
        drawer = (
            <SideDrawer open onClose={() => setSelectedId(null)} mode={drawerMode} ariaLabel={`${t('compliance.mr_held_on', 'Held')} ${fmtDate(r.held_at, resolvedLocale)}`} testId="review-drawer"
                header={<div className={cx('font-semibold text-[var(--ui-text)]', TEXT_MD)}>{t('compliance.mr_held_on', 'Held')} {fmtDate(r.held_at, resolvedLocale)}</div>}>
                <DrawerSection label={t('compliance.mr_attendees', 'Attendees')}>
                    <div className={cx('text-[var(--ui-text-muted)]', TEXT_MD)}>{attendeeNames(r).join(', ') || '—'}</div>
                </DrawerSection>
                <DrawerSection label={t('compliance.mr_decisions', 'Decisions')}>
                    <div className={cx('text-[var(--ui-text-muted)] whitespace-pre-wrap', TEXT_MD)} data-testid="review-decisions">{r.decisions || '—'}</div>
                </DrawerSection>
                {snapshot && (
                    <DrawerSection label={t('compliance.mr_show_inputs', 'Inputs snapshot')}>
                        <MrInputRows inputs={r.inputs as Record<string, unknown>} testId="review-snapshot" narrow />
                    </DrawerSection>
                )}
            </SideDrawer>
        );
    }

    return (
        <RegisterLayout isMobile={isMobile} drawerMode={drawerMode} frameRef={frameRef} testId="reviews-tab" drawer={drawer}
            toolbar={(
                <>
                    <Intro>{t('compliance.mr_subtitle', 'Management reviews (clause 9.3): leadership looks at the ISMS inputs and decides. The agenda below is collected automatically — the minutes and decisions are yours.')}</Intro>
                    {!headerHasCreate && <ActionButton variant="primary" icon={Plus} onClick={() => { setSelectedId(null); setCreating(true); }} data-testid="review-record">{recordLabel}</ActionButton>}
                </>
            )}>
            <section className="rounded-[var(--ui-radius-lg)] border border-[var(--ui-border)] bg-[var(--ui-bg-surface)] p-4 flex flex-col gap-3" data-testid="mr-inputs">
                <h2 className="m-0 text-[length:var(--ui-text-lg)] leading-[var(--ui-leading-lg)] font-semibold text-[var(--ui-text)]">{t('compliance.mr_inputs_title', 'Review inputs (clause 9.3.2)')}</h2>
                <div className={cx('-mt-2 text-[var(--ui-text-muted)]', TEXT_SM)}>{t('compliance.mr_inputs_hint', 'Auto-collected from live compliance data — bring this agenda to the meeting. Recording a review snapshots these inputs with the minutes.')}</div>
                {hasInputs
                    ? <MrInputRows inputs={mrInputs} testId="mr-inputs-grid" />
                    : <div className={cx('text-[var(--ui-text-muted)]', TEXT_MD)}>{t('compliance.mr_no_inputs', 'No inputs collected yet — run the compliance checks first so the review has something to look at.')}</div>}
            </section>
            <DataTable
                columns={columns}
                rows={list}
                loading={loading}
                isMobile={isMobile}
                rowKey={(r) => r.id}
                ariaLabel={t('compliance.mr_tab', 'Management reviews')}
                testId="reviews-table"
                empty={<EmptyState icon={CalendarCheck} title={t('compliance.mr_empty_title', 'No management reviews yet')} message={t('compliance.mr_empty', 'No management reviews recorded yet. Clause 9.3 expects them at planned intervals — most organisations hold at least one per year.')} />}
                renderCard={(r) => (
                    <button
                        type="button"
                        onClick={() => { setCreating(false); setSelectedId(prev => (String(prev) === String(r.id) ? null : r.id)); }}
                        aria-selected={(!creating && String(selectedId) === String(r.id)) || undefined}
                        className={cx('w-full text-left min-h-[44px] flex flex-col justify-center gap-1 min-w-0 rounded-[var(--ui-radius-md)]', FOCUS_RING)}
                        data-testid={`review-card-${r.id}`}
                    >
                        <span className={cx('font-medium text-[var(--ui-text)] tabular-nums', TEXT_MD)}>{fmtDate(r.held_at, resolvedLocale)}</span>
                        <span className={cx('text-[var(--ui-text-muted)] truncate', TEXT_SM)}>{attendeeNames(r).join(', ') || '—'}</span>
                        <span className={cx('text-[var(--ui-text-subtle)] truncate', TEXT_SM)}>{r.decisions || '—'}</span>
                    </button>
                )}
                renderRow={(r, ctx) => (
                    <TableRow key={r.id} columns={ctx.columns} selected={!creating && String(selectedId) === String(r.id)}
                        onClick={() => { setCreating(false); setSelectedId(prev => (String(prev) === String(r.id) ? null : r.id)); }} testId={`review-row-${r.id}`}>
                        <TableCell column={ctx.columns[0]} className="font-medium text-[var(--ui-text)] tabular-nums">{fmtDate(r.held_at, resolvedLocale)}</TableCell>
                        <TableCell column={ctx.columns[1]} className="min-w-0 text-[var(--text-secondary)]">
                            <div className="truncate" data-testid={`review-attendees-${r.id}`}>{attendeeNames(r).join(', ') || '—'}</div>
                            {/* The decisions' first line while their own column is folded. */}
                            {r.decisions && <div className={cx('text-[var(--ui-text-subtle)] truncate', TEXT_SM)}><span className={TABLE_FOLDED_ONLY[900]}>{firstLine(r.decisions)}</span></div>}
                        </TableCell>
                        <TableCell column={ctx.columns[2]} className="truncate text-[var(--text-secondary)]">{r.decisions || '—'}</TableCell>
                    </TableRow>
                )}
            />
        </RegisterLayout>
    );
}
