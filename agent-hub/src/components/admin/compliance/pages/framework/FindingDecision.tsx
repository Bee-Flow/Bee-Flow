// An admin's decision about ONE open finding, in the check table: acknowledge,
// accept the risk (with a reason and an optional review date), snooze for 7 or
// 30 days (one "Snooze" menu button), or re-open. The decision only takes the finding off "Needs
// attention" while it stays exactly the same (the server holds its
// fingerprint); the check keeps running and the row keeps its status.
//
// `FindingStateChip` is the small label the row shows while a decision exists.

import { BellOff, CheckCheck, ChevronDown, RotateCcw, ShieldQuestion } from 'lucide-react';
import { useId, useRef, useState } from 'react';
import useTranslation from '@/hooks/useTranslation';
import AnchoredMenuJs from '@/components/shared/AnchoredMenu';
import { Button } from '@/ui/Button';
import { cx, FOCUS_RING_INSET, TEXT_MD, TEXT_SM, TEXT_XS } from '@/ui/cx';
import { FIELD, TextField } from '@/ui/fields';

const AnchoredMenu = AnchoredMenuJs;

type FindingStateName = 'acknowledged' | 'accepted_risk' | 'snoozed';

export interface FindingStateView {
    state: FindingStateName;
    reason?: string | null;
    until?: string | null;
    active?: boolean;
}

export interface DecidableCheck {
    check_id: string;
    scope_id?: string | null;
    status?: string;
    finding_state?: FindingStateView | null;
}

export type FindingDecisionBody =
    | { state: 'acknowledged' | 'open' }
    | { state: 'snoozed'; days: 7 | 30 }
    | { state: 'accepted_risk'; reason: string; until?: string };

export type DecideFinding = (checkId: string, scopeId: string | null, body: FindingDecisionBody) => Promise<unknown>;

const DAY_MS = 86_400_000;
/** The server's ceiling for a review date (routes/compliance/findingStates.js). */
const MAX_REVIEW_DAYS = 365;

/** A local calendar day as the date input writes it (YYYY-MM-DD). */
function localDay(d: Date): string {
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/**
 * The days a review date may be: from tomorrow to a year from today, in the
 * reader's own calendar. The server refuses a date that is not in the future
 * or more than a year away; today is always refused, since its noon may
 * already be past.
 */
export function reviewDateBounds(now: Date = new Date()): { min: string; max: string } {
    const at = (days: number) => new Date(now.getFullYear(), now.getMonth(), now.getDate() + days, 12);
    return { min: localDay(at(1)), max: localDay(at(MAX_REVIEW_DAYS)) };
}

/**
 * The instant sent for a review day: that day's noon where the reader is. A
 * day between the bounds is then always in the future and within a year
 * wherever the reader is — midnight UTC was already past for half the world
 * on the day before, and in the past for the day itself.
 */
export function reviewDateToIso(day: string): string {
    return new Date(`${day}T12:00:00`).toISOString();
}

/** What a refused decision says, from the server's status and code. */
export function decisionErrorText(err: unknown, t: (key: string, fallback: string) => string): string {
    const e = (err && typeof err === 'object' ? err : {}) as { status?: number; code?: string | null };
    if (e.code === 'finding_not_open') return t('compliance.finding_state.error_not_open', 'This finding is no longer open, so there is nothing to decide. The list shows its current state.');
    if (e.code === 'framework_disabled') return t('compliance.finding_state.error_framework_off', 'This check belongs to a framework that is not active for your organisation.');
    if (e.code === 'unknown_check' || e.status === 404) return t('compliance.finding_state.error_unknown_check', 'This check no longer exists.');
    if (e.status === 400) return t('compliance.finding_state.error_invalid', 'The decision was refused. Check the reason, and pick a review date between tomorrow and a year from today.');
    if (e.status === 403) return t('compliance.finding_state.error_forbidden', 'Only a compliance administrator can decide about findings.');
    return t('compliance.finding_state.failed', 'The decision could not be saved.');
}

function formatDay(value: string | null | undefined, locale: string): string {
    if (!value) return '';
    const d = new Date(value);
    if (Number.isNaN(d.getTime())) return '';
    try { return new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short', year: 'numeric' }).format(d); }
    catch { return d.toISOString().slice(0, 10); }
}

/** The label of a decision, in the reader's language. */
function useFindingStateLabel() {
    const { t, locale } = useTranslation();
    return (s: FindingStateView): string => {
        if (s.state === 'snoozed') return t('compliance.finding_state.snoozed', 'Snoozed until {date}', { date: formatDay(s.until, locale) });
        if (s.state === 'accepted_risk') return t('compliance.finding_state.accepted_risk', 'Risk accepted');
        return t('compliance.finding_state.acknowledged', 'Acknowledged');
    };
}

export function FindingStateChip({ state, testId }: { state: FindingStateView | null | undefined; testId?: string }) {
    const label = useFindingStateLabel();
    if (!state || state.active === false) return null;
    return (
        <span
            className={cx('inline-flex items-center gap-1 h-5 px-2 rounded-full border border-[var(--ui-border)] font-medium text-[var(--ui-text-muted)] whitespace-nowrap', TEXT_XS)}
            data-testid={testId}
            data-state={state.state}
        >
            <CheckCheck size={12} aria-hidden="true" />
            {label(state)}
        </span>
    );
}

function CurrentDecision({ current, testId }: { current: FindingStateView | null; testId: string }) {
    const { t } = useTranslation();
    const label = useFindingStateLabel();
    if (!current) {
        return (
            <p className={cx('m-0 text-[var(--ui-text-muted)]', TEXT_SM)}>
                {t('compliance.finding_state.explain', 'Takes this finding off Needs attention while it stays exactly the same. It comes back when it changes.')}
            </p>
        );
    }
    return (
        <div className={cx('flex flex-col gap-0.5', TEXT_SM)} data-testid={`${testId}-current`}>
            <span className={cx('text-[var(--ui-text)] font-medium', TEXT_MD)}>{label(current)}</span>
            {current.reason ? (
                <span className="text-[var(--ui-text-muted)]">{t('compliance.finding_state.reason', 'Reason: {reason}', { reason: current.reason })}</span>
            ) : null}
            {current.active === false ? (
                <span className="text-[var(--ui-text-subtle)]" data-testid={`${testId}-lapsed`}>
                    {t('compliance.finding_state.lapsed', 'Your decision no longer applies — the finding changed')}
                </span>
            ) : null}
        </div>
    );
}

function ReviewDateField({ id, value, onChange, invalid, testId }: {
    id: string; value: string; onChange: (v: string) => void; invalid: boolean; testId: string;
}) {
    const { t } = useTranslation();
    const { min, max } = reviewDateBounds();
    const hintId = `${id}-hint`;
    return (
        <>
            <label htmlFor={id} className={cx('font-medium text-[var(--ui-text)]', TEXT_MD)}>
                {t('compliance.finding_state.review_by', 'Review by (optional)')}
            </label>
            <TextField
                id={id}
                type="date"
                value={value}
                min={min}
                max={max}
                onChange={(e) => onChange(e.target.value)}
                aria-invalid={invalid || undefined}
                aria-describedby={invalid ? hintId : undefined}
                className="w-48"
                data-testid={`${testId}-until`}
            />
            {invalid ? (
                <span id={hintId} className={cx('text-[var(--ui-text-muted)]', TEXT_SM)} role="alert" data-testid={`${testId}-until-invalid`}>
                    {t('compliance.finding_state.review_by_range', 'Pick a day between tomorrow and a year from today.')}
                </span>
            ) : null}
        </>
    );
}

function AcceptRiskForm({ busy, onSave, onCancel, testId }: {
    busy: boolean;
    onSave: (body: FindingDecisionBody) => void;
    onCancel: () => void;
    testId: string;
}) {
    const { t } = useTranslation();
    const reasonId = useId();
    const untilId = useId();
    const [reason, setReason] = useState('');
    const [until, setUntil] = useState('');
    const [reasonShort, setReasonShort] = useState(false);
    const [untilInvalid, setUntilInvalid] = useState(false);

    const save = () => {
        const r = reason.trim();
        const { min, max } = reviewDateBounds();
        // A typed date is not held to min/max by every browser.
        const badDay = !!until && (until < min || until > max);
        setReasonShort(r.length < 3);
        setUntilInvalid(badDay);
        if (r.length < 3 || badDay) return;
        onSave(until
            ? { state: 'accepted_risk', reason: r, until: reviewDateToIso(until) }
            : { state: 'accepted_risk', reason: r });
    };

    return (
        <div className="flex flex-col gap-2" data-testid={`${testId}-accept-form`}>
            <label htmlFor={reasonId} className={cx('font-medium text-[var(--ui-text)]', TEXT_MD)}>
                {t('compliance.finding_state.reason_label', 'Why is this risk accepted?')}
            </label>
            <textarea
                id={reasonId}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                maxLength={500}
                rows={2}
                placeholder={t('compliance.finding_state.reason_placeholder', 'For example: legal hold until the case closes')}
                aria-invalid={reasonShort || undefined}
                className={cx(FIELD, 'h-auto w-full py-2')}
                data-testid={`${testId}-reason`}
            />
            {reasonShort ? (
                <span className={cx('text-[var(--ui-text-muted)]', TEXT_SM)} role="alert">
                    {t('compliance.finding_state.reason_short', 'Write a reason of at least 3 characters.')}
                </span>
            ) : null}
            <ReviewDateField id={untilId} value={until} onChange={(v) => { setUntil(v); setUntilInvalid(false); }} invalid={untilInvalid} testId={testId} />
            <div className="flex items-center gap-2">
                <Button variant="primary" size="sm" disabled={busy} onClick={save} data-testid={`${testId}-accept-save`}>
                    {busy ? t('compliance.finding_state.saving', 'Saving…') : t('compliance.finding_state.save', 'Accept risk')}
                </Button>
                <Button variant="ghost" size="sm" disabled={busy} onClick={onCancel}>
                    {t('compliance.finding_state.cancel', 'Cancel')}
                </Button>
            </div>
        </div>
    );
}

const MENU_ITEM = cx('w-full flex items-center px-3 h-8 rounded-[var(--ui-radius-sm)] text-left text-[var(--ui-text)] hover:bg-[var(--ui-bg-hover)] focus-visible:bg-[var(--ui-bg-hover)]', TEXT_MD, FOCUS_RING_INSET);

/** One "Snooze" button with a small menu: 7 days or 30 days. */
function SnoozeMenu({ busy, onSnooze, testId }: {
    busy: boolean;
    onSnooze: (days: 7 | 30) => void;
    testId: string;
}) {
    const { t } = useTranslation();
    const anchorRef = useRef<HTMLButtonElement | null>(null);
    const [open, setOpen] = useState(false);
    const pick = (days: 7 | 30) => { setOpen(false); onSnooze(days); };
    return (
        <>
            <Button
                ref={anchorRef}
                variant="secondary"
                size="sm"
                icon={BellOff}
                disabled={busy}
                aria-haspopup="menu"
                aria-expanded={open}
                onClick={() => setOpen((v) => !v)}
                onKeyDown={(e) => { if (e.key === 'ArrowDown') { e.preventDefault(); setOpen(true); } }}
                data-testid={`${testId}-snooze`}
            >
                {t('compliance.finding_state.snooze', 'Snooze')}
                <ChevronDown aria-hidden="true" className="size-4 -ml-1" />
            </Button>
            <AnchoredMenu
                open={open}
                onClose={() => setOpen(false)}
                anchorRef={anchorRef}
                align="left"
                minWidth={140}
                role="menu"
                aria-label={t('compliance.finding_state.snooze', 'Snooze')}
                className="p-1"
                data-testid={`${testId}-snooze-menu`}
            >
                <button type="button" role="menuitem" className={MENU_ITEM} onClick={() => pick(7)} data-testid={`${testId}-snooze-7`}>
                    {t('compliance.finding_state.snooze_7_short', '7 days')}
                </button>
                <button type="button" role="menuitem" className={MENU_ITEM} onClick={() => pick(30)} data-testid={`${testId}-snooze-30`}>
                    {t('compliance.finding_state.snooze_30_short', '30 days')}
                </button>
            </AnchoredMenu>
        </>
    );
}

function DecisionButtons({ open, hasDecision, busy, onSend, onAccept, testId }: {
    open: boolean;
    hasDecision: boolean;
    busy: boolean;
    onSend: (body: FindingDecisionBody) => void;
    onAccept: () => void;
    testId: string;
}) {
    const { t } = useTranslation();
    return (
        <div className="flex flex-wrap items-center gap-2">
            {open ? (
                <>
                    <Button variant="secondary" size="sm" icon={CheckCheck} disabled={busy} onClick={() => onSend({ state: 'acknowledged' })} data-testid={`${testId}-ack`}>
                        {t('compliance.finding_state.acknowledge', 'Acknowledge')}
                    </Button>
                    <Button variant="secondary" size="sm" icon={ShieldQuestion} disabled={busy} onClick={onAccept} data-testid={`${testId}-accept`}>
                        {t('compliance.finding_state.accept_risk', 'Accept risk…')}
                    </Button>
                    <SnoozeMenu busy={busy} onSnooze={(days) => onSend({ state: 'snoozed', days })} testId={testId} />
                </>
            ) : null}
            {hasDecision ? (
                <Button variant="secondary" size="sm" icon={RotateCcw} disabled={busy} onClick={() => onSend({ state: 'open' })} data-testid={`${testId}-reopen`}>
                    {t('compliance.finding_state.reopen', 'Re-open')}
                </Button>
            ) : null}
        </div>
    );
}

export default function FindingDecision({ check, onDecide, testId = 'finding-decision' }: {
    check: DecidableCheck;
    onDecide?: DecideFinding;
    testId?: string;
}) {
    const { t } = useTranslation();
    const [busy, setBusy] = useState(false);
    const [failed, setFailed] = useState<string | null>(null);
    const [accepting, setAccepting] = useState(false);

    const open = check.status === 'warn' || check.status === 'fail';
    const current = check.finding_state || null;
    if (typeof onDecide !== 'function' || (!open && !current)) return null;

    const send = async (body: FindingDecisionBody) => {
        setBusy(true);
        setFailed(null);
        try {
            await onDecide(check.check_id, check.scope_id ?? null, body);
            setAccepting(false);
        } catch (err) {
            setFailed(decisionErrorText(err, t));
        } finally {
            setBusy(false);
        }
    };

    return (
        <div className="flex flex-col gap-2 pt-3 mt-1 border-t border-[var(--ui-border)]" data-testid={testId} role="group"
            aria-label={t('compliance.finding_state.group_aria', 'Decide about this finding')}>
            <div className={cx('font-medium text-[var(--ui-text-subtle)]', TEXT_SM)}>
                {t('compliance.finding_state.heading', 'Your decision')}
            </div>
            <CurrentDecision current={current} testId={testId} />
            {accepting ? (
                <AcceptRiskForm busy={busy} onSave={(b) => { void send(b); }} onCancel={() => setAccepting(false)} testId={testId} />
            ) : (
                <DecisionButtons open={open} hasDecision={!!current} busy={busy} onSend={(b) => { void send(b); }} onAccept={() => setAccepting(true)} testId={testId} />
            )}
            {failed ? (
                <span className={cx('text-[var(--ui-text-muted)]', TEXT_SM)} role="alert" data-testid={`${testId}-failed`}>
                    {failed}
                </span>
            ) : null}
        </div>
    );
}
