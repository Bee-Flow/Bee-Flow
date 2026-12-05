import { ArrowUpRight, CircleCheck, CircleDashed, CircleX, Info, TriangleAlert, X, type LucideIcon } from 'lucide-react';
import { useMemo, useState } from 'react';
import RadioCards from './RadioCards';
import { INK, ownerName, type SoaControl } from './SoaTable';
import { approvedBlocked, draftOf, justificationMissing, liveCheckOf, patchOf, DECISIONS } from './soaThemes';
import { useTranslation, type TranslateParams } from '@/hooks/useTranslation';
import SideDrawer, { DrawerSection, DrawerFooter } from '@/components/shared/SideDrawer';
import type { SideDrawerMode } from '@/components/shared/SideDrawer';
import { toneOfCheckStatus } from '@/components/shared/statusTone';
import Tooltip from '@/components/shared/Tooltip';
import { sectionForRegulation } from '../../sections';
import ArticleRef, { formatArticleRef } from '../../shared/ArticleRef';
import { useDateFormat, type DateLike } from '../../shared/formatDates';
import UserPicker from '../../shared/UserPicker';
import type { OrgUser } from '../../shared/UserPicker';
import { IconButton } from '@/ui/IconButton';
import { cx, FOCUS_RING, TEXT_MD, TEXT_SM } from '@/ui/cx';
import { INPUT_CLASS } from '../audits/auditForms';

/**
 * SoaDrawer — one Annex A row, editable (artboard 1d right pane).
 *
 * Two rules live here and nowhere else in the UI:
 *   1. `approved` is disabled while the linked live check is warn/fail — a
 *      human may not sign off a control the product can see is open.
 *   2. `excluded` needs a written justification before Save enables.
 * Both are pure predicates in soaThemes.js (`approvedBlocked`,
 * `justificationMissing`) so the tests pin them without a DOM.
 *
 * The footer: the who/when stamp on one line (why it is stamped is its
 * tooltip, reachable by keyboard), then the DrawerFooter with Save.
 *
 * props:
 *   control        the SoA row ({ ref, titleKey, objectiveKey, checks, entry })
 *   checksById     Map from soaThemes.indexChecks(core.checks)
 *   orgUsers       [{ id, displayName, email }] | null — the picker renders nothing without them
 *   busy           true while this ref is being saved
 *   onSave(ref, patch), onClose(), navigate(sectionId, subId?)
 *   mode           SideDrawer mode ('inline' | 'overlay')
 */
interface SoaEntry {
    updated_at?: string | null;
    updated_by?: string | null;
}

interface SoaDrawerControl extends SoaControl {
    objectiveKey?: string | null;
    entry?: (NonNullable<SoaControl['entry']> & SoaEntry) | null;
}

type LiveCheck = ReturnType<typeof liveCheckOf>;

interface SoaDrawerProps {
    control: SoaDrawerControl | null;
    checksById?: Map<string, unknown> | null;
    orgUsers: OrgUser[] | null;
    onSave?: (ref: string, patch: ReturnType<typeof patchOf>) => unknown;
    navigate?: (sectionId: string, subId?: string) => void;
    busy?: boolean;
    onClose: () => void;
    mode?: SideDrawerMode;
    testId?: string;
}

export default function SoaDrawer({ control, checksById, orgUsers, busy = false, onSave, onClose, navigate, mode = 'inline', testId = 'soa-drawer' }: SoaDrawerProps) {
    const { t } = useTranslation();
    const dates = useDateFormat();
    const [draft, setDraft] = useState(() => draftOf(control));
    // A fresh draft when another control opens or this one changed on the
    // server — during render, so typing is never reset by a parent re-render.
    const controlKey = `${control?.ref}:${control?.entry?.updated_at}`;
    const [seenControl, setSeenControl] = useState(controlKey);
    if (seenControl !== controlKey) {
        setSeenControl(controlKey);
        setDraft(draftOf(control));
    }

    const live = useMemo(() => liveCheckOf(control, checksById), [control, checksById]);
    const blocked = approvedBlocked(live);
    const missingJustification = justificationMissing(draft);
    const saveDisabled = busy || missingJustification;

    if (!control) return null;

    const patch = (p: Partial<ReturnType<typeof draftOf>>) => setDraft(d => ({ ...d, ...p }));
    const decisionOptions = DECISIONS.map(value => ({
        value,
        label: t(`compliance.soa_decision_${value}`, DECISION_FALLBACK[value]),
        disabled: value === 'approved' && blocked,
        title: value === 'approved' && blocked ? t('compliance.soa_approved_blocked', APPROVED_BLOCKED_EN) : undefined,
    }));

    const owner = ownerName(orgUsers, draft.owner_user_id);
    const entry = control.entry;

    const header = (
        <div className="flex items-center gap-2 min-w-0">
            <ArticleRef>{control.ref}</ArticleRef>
            <div className={cx('min-w-0 truncate font-semibold text-[var(--ui-text)]', TEXT_MD)} title={control.titleKey ? t(control.titleKey, control.ref) : control.ref}>
                {control.titleKey ? t(control.titleKey, control.ref) : control.ref}
            </div>
        </div>
    );

    const footer = (
        <>
            <StampNote entry={entry} orgUsers={orgUsers} t={t} formatDay={dates.formatDay} testId={`${testId}-stamp`} />
            <DrawerFooter
                onPrimary={() => onSave?.(control.ref, patchOf(draft))}
                primaryDisabled={saveDisabled}
                testId={`${testId}-actions`}
            />
        </>
    );

    return (
        <SideDrawer open onClose={onClose} header={header} footer={footer} mode={mode} ariaLabel={t('compliance.soa_drawer_aria', 'SoA control')} testId={testId}>
            {control.objectiveKey && (
                <p className={cx('text-[var(--ui-text-muted)] m-0', TEXT_SM)}>{t(control.objectiveKey, '')}</p>
            )}

            <LinkedCheckBox live={live} navigate={navigate} t={t} formatDayTime={dates.formatDayTime} testId={`${testId}-check`} />

            <DrawerSection label={t('compliance.soa_col_status', 'Decision')}>
                <RadioCards
                    value={draft.status}
                    onChange={(status) => patch({ status })}
                    options={decisionOptions}
                    ariaLabel={t('compliance.soa_col_status', 'Decision')}
                    testId={`${testId}-decision`}
                />
                {blocked && (
                    <p className={cx('m-0 text-[var(--warning-ink)]', TEXT_SM)} data-testid={`${testId}-approved-hint`}>
                        {t('compliance.soa_approved_blocked', APPROVED_BLOCKED_EN)}
                    </p>
                )}
            </DrawerSection>

            <DrawerSection label={t('compliance.soa_how_met', 'How met')}>
                <textarea
                    value={draft.how_met}
                    rows={3}
                    onChange={e => patch({ how_met: e.target.value })}
                    placeholder={t('compliance.soa_how_met_ph', 'How this control is satisfied — the sentence an auditor reads…')}
                    className={TEXTAREA}
                    aria-label={t('compliance.soa_how_met', 'How met')}
                    data-testid={`${testId}-how-met`}
                />
            </DrawerSection>

            <DrawerSection label={t('compliance.soa_col_owner', 'Owner')}>
                <div className={cx('flex items-center gap-2', TEXT_MD)}>
                    <span className={owner ? 'text-[var(--ui-text)] font-medium' : 'text-[var(--ui-text-subtle)]'} data-testid={`${testId}-owner`}>
                        {owner || t('compliance.soa_owner_none', 'No owner assigned')}
                    </span>
                    {draft.owner_user_id && (
                        <IconButton icon={X} size="sm" onClick={() => patch({ owner_user_id: '' })} label={t('compliance.soa_owner_clear', 'Remove owner')} />
                    )}
                </div>
                <UserPicker
                    users={orgUsers}
                    mode="single"
                    label=""
                    placeholder={t('compliance.soa_owner_pick', 'Choose an owner…')}
                    onSelect={(u) => patch({ owner_user_id: u.id })}
                    disabled={busy}
                />
            </DrawerSection>

            <DrawerSection
                label={t('compliance.soa_justification', 'Justification')}
                hint={t('compliance.soa_justification_required_excluded', 'required when excluded')}
            >
                <textarea
                    value={draft.justification}
                    rows={3}
                    onChange={e => patch({ justification: e.target.value })}
                    placeholder={t('compliance.soa_justification_ph2', 'Why this control does or does not apply to you…')}
                    className={cx(TEXTAREA, 'border-dashed')}
                    aria-label={t('compliance.soa_justification', 'Justification')}
                    aria-invalid={missingJustification || undefined}
                    data-testid={`${testId}-justification`}
                />
                {missingJustification && (
                    <p className={cx('m-0 text-[var(--warning-ink)]', TEXT_SM)} data-testid={`${testId}-justification-hint`}>
                        {t('compliance.soa_justification_missing', 'Write down why this control is excluded before saving.')}
                    </p>
                )}
            </DrawerSection>
        </SideDrawer>
    );
}

const DECISION_FALLBACK: Readonly<Record<string, string>> = Object.freeze({ todo: 'To review', reviewed: 'Reviewed', approved: 'Approved', excluded: 'Excluded' });
const APPROVED_BLOCKED_EN = '"Approved" is not possible while the linked check needs attention — resolve the finding first, or justify why it does not count.';

const TEXTAREA = cx(INPUT_CLASS, 'py-2 resize-y');

const QUIET_BOX = cx('rounded-[var(--ui-radius-md)] bg-[var(--ui-bg-subtle)] px-3 py-2 text-[var(--ui-text-muted)]', TEXT_SM);

const CHECK_GLYPH: Record<string, LucideIcon> = { pass: CircleCheck, warn: TriangleAlert, fail: CircleX };

/** Check status → the platform's existing label key (`not_applicable` is `status_na`, not `status_not_applicable`). */
const CHECK_STATUS_LABEL: Readonly<Record<string, readonly [string, string]>> = Object.freeze({
    pass: ['compliance.status_pass', 'Passing'],
    warn: ['compliance.status_warn', 'Needs attention'],
    fail: ['compliance.status_fail', 'Failing'],
    not_applicable: ['compliance.status_na', 'Not applicable'],
    pending: ['compliance.status_pending', 'Not yet run'],
});

/** The linked-check box under the header: glyph in tone, status word, title · run time · also {other refs}, "Check ↗". */
interface LinkedCheckBoxProps {
    live: LiveCheck;
    navigate?: (sectionId: string, subId?: string) => void;
    t: (key: string | undefined, fallbackOrParams?: string | TranslateParams, params?: TranslateParams) => string;
    formatDayTime: (value: DateLike) => string;
    testId: string;
}

function LinkedCheckBox({ live, navigate, t, formatDayTime, testId }: LinkedCheckBoxProps) {
    if (!live || live.kind === 'none') {
        return (
            <div className={QUIET_BOX} data-testid={testId}>
                {t('compliance.soa_no_live_check', 'no live check')}
            </div>
        );
    }
    if (live.kind === 'pending') {
        return (
            <div className={cx(QUIET_BOX, 'inline-flex items-center gap-1.5')} data-testid={testId}>
                <CircleDashed className="size-4" aria-hidden="true" />
                {t('compliance.soa_not_checked', 'not yet checked')}
                <span className="font-mono">· {live.ids.join(', ')}</span>
            </div>
        );
    }
    const { check, status, others } = live;
    const tone = toneOfCheckStatus(status);
    const Glyph = CHECK_GLYPH[status] || CircleDashed;
    const statusWord = t(CHECK_STATUS_LABEL[status]?.[0] || 'compliance.status_pending', CHECK_STATUS_LABEL[status]?.[1] || status);
    const title = check.titleKey ? t(check.titleKey, check.check_id) : (check.title || check.check_id);
    const runAt = check.last_run_at || check.checked_at || null;
    const alsoRefs = (others || []).map((o: { regulation?: string; article?: string }) => formatArticleRef(o.regulation, o.article, t)).filter(Boolean);
    const target = sectionForRegulation(check.regulation);
    return (
        <div className={cx('rounded-[var(--ui-radius-md)] bg-[var(--ui-bg-subtle)] px-3 py-2 flex items-start gap-2', TEXT_SM)} data-testid={testId} data-status={status}>
            <Glyph aria-hidden="true" className={cx('size-4 shrink-0 mt-0.5', INK[tone])} />
            <div className="min-w-0 flex-1">
                <div className={cx('font-medium', INK[tone])}>
                    {t('compliance.soa_linked_check', 'Linked live check · {status}', { status: statusWord })}
                </div>
                <div className="text-[var(--ui-text-muted)] truncate" title={title}>
                    {title}
                    {runAt && formatDayTime(runAt) && <> · {t('compliance.soa_check_run', 'run {time}', { time: formatDayTime(runAt) })}</>}
                    {alsoRefs.length > 0 && <> · {t('compliance.soa_check_also', 'also {refs}', { refs: alsoRefs.join(', ') })}</>}
                </div>
            </div>
            <button
                type="button"
                onClick={() => navigate?.(target, check.check_id)}
                className={cx('shrink-0 inline-flex items-center gap-1 rounded-[var(--ui-radius-sm)] font-medium text-[var(--ui-text-muted)] hover:text-[var(--ui-text)]', FOCUS_RING)}
                data-testid={`${testId}-open`}
            >
                {t('compliance.soa_check_open', 'Check')} <ArrowUpRight className="size-3.5" aria-hidden="true" />
            </button>
        </div>
    );
}

/**
 * "Added 10 Jun (template) · never changed." / "Last changed 3 Sep by T. Smit",
 * on one line. Why every change is stamped is the line's tooltip: a focusable
 * trigger, so a keyboard reaches it too; the tooltip repeats the line, which
 * may be cut short in a narrow drawer.
 */
interface StampNoteProps {
    entry?: SoaEntry | null;
    orgUsers: OrgUser[] | null;
    t: (key: string | undefined, fallbackOrParams?: string | TranslateParams, params?: TranslateParams) => string;
    formatDay: (value: DateLike) => string;
    testId: string;
}

function StampNote({ entry, orgUsers, t, formatDay, testId }: StampNoteProps) {
    let line: string;
    if (!entry) {
        line = t('compliance.soa_stamp_none', 'No row yet — saving creates it.');
    } else if (entry.updated_by) {
        line = t('compliance.soa_stamp_changed', 'Last changed {date} by {by}', {
            date: formatDay(entry.updated_at) || '—',
            by: ownerName(orgUsers, entry.updated_by) || '—',
        });
    } else {
        line = t('compliance.soa_stamp_template', 'Added {date} (template) · never changed.', { date: formatDay(entry.updated_at) || '—' });
    }
    const hint = t('compliance.soa_stamp_hint', 'Every change is stamped with who and when and travels into the SoA PDF; "Fill missing rows" never overwrites a decision.');
    return (
        <Tooltip
            side="top"
            className="w-full min-w-0"
            content={(
                <span className="block w-[260px] whitespace-normal leading-snug font-normal" data-testid={`${testId}-hint`}>
                    <span className="block font-semibold">{line}</span>
                    {hint}
                </span>
            )}
        >
            <button type="button" className={cx('flex w-full min-w-0 items-center gap-1 text-left text-[var(--ui-text-muted)] cursor-default rounded-[var(--ui-radius-sm)]', TEXT_SM, FOCUS_RING)} data-testid={testId}>
                <span className="truncate min-w-0">{line}</span>
                <Info className="size-3.5 shrink-0" aria-hidden="true" />
            </button>
        </Tooltip>
    );
}
