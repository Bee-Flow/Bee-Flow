import { Wrench, MessageSquare, FileText } from 'lucide-react';
import { daysUntilMarkingDeadline, MARKING_DEADLINE, ART50_IN_FORCE } from '../ladderOutcome';
import { type TranslateParams } from '@/hooks/useTranslation';
import { Button } from '@/ui/Button';
import { cx, TEXT_MD, TEXT_SM } from '@/ui/cx';
import { formatCalDate } from '../../shared/calendarMath';
import type { LadderAssessment, LadderSignals } from '../useAiActAssessment';
import type { StepProps, SubCardProps, DisclosureCardProps, MarkingCardProps } from '../AiActLadderModal.types';

export function LadderModalViewStep2({ verdict, t, locale, signals, now, busy, data, enableMarking }: { verdict: { applies: boolean; articles: string[]; prohibited: boolean; highRisk: boolean; step1: { answered: boolean; ok: boolean; }; step2: { ok: boolean; failures: ("disclosure" | "marking")[]; checks: number; passed: number; }; step3: { answered: boolean; ok: boolean; }; outcomeCode: string; }; t: (key: string | undefined, fallbackOrParams?: string | TranslateParams, params?: TranslateParams | null) => string; locale: string; signals: LadderSignals | null; now: string | number | Date | undefined; busy: string | null; data: Partial<{ loading: boolean; error: Error | null; absent: boolean; assessment: LadderAssessment | null; signals: LadderSignals | null; signalsSource: string | null; reload: () => Promise<void>; refetchSignals: () => Promise<LadderSignals | null>; save: (answers: { art5: { answer: string | null; practices: string[]; }; art50: { interacts: boolean | null; disclosure: boolean | null; generates: boolean | null; marking: boolean | null; }; annex_iii: { answer: string | null; category: string | null; domains: { [x: string]: string | null | undefined; }; }; }) => Promise<LadderAssessment | null>; enableMarking: () => Promise<void>; }> | null | undefined; enableMarking: () => Promise<void>; }) {
    return <Step
        n={2}
        state={step2State(verdict.step2)}
        title={t('compliance.ladder_step2_title', 'Art. 50 — transparency')}
        meta={t('compliance.ladder_step2_meta', 'in force since {date} — this is what is missed most', { date: formatCalDate(ART50_IN_FORCE, { locale }) })}
        verdict={verdict.step2.checks > 0 && verdict.step2.passed + verdict.step2.failures.length === verdict.step2.checks
            // Only when every applicable sub-card is KNOWN — an unknown count renders nothing, never "0 of 2".
            ? t('compliance.ladder_step2_score', '{passed} of {checks} in order', { passed: verdict.step2.passed, checks: verdict.step2.checks })
            : null}
        testId="ladder-step-2"
    >
        <div className="grid gap-2 sm:grid-cols-2">
            <DisclosureCard signals={signals} t={t} />
            <MarkingCard signals={signals} t={t} locale={locale} now={now} busy={busy === 'marking'} onEnable={data?.enableMarking ? enableMarking : null} />
        </div>
    </Step>;
}

function step2State(step2: { ok: boolean; failures: string[]; checks: number; passed: number; }) {
    if (step2.failures.length) return 'failing';
    if (step2.checks > 0 && step2.passed === step2.checks) return 'done';
    return 'open';
}

/** The step number's disc per state: a status tint from the theme tokens, literal classes only. */
const DISC: Readonly<Record<string, string>> = Object.freeze({
    done: 'border-[var(--ui-success)] bg-[var(--ui-success-soft)] text-[var(--success-ink)]',
    failing: 'border-[var(--ui-danger)] bg-[var(--ui-danger-soft)] text-[var(--error-ink)]',
    open: 'border-[var(--ui-border)] bg-[var(--ui-bg-subtle)] text-[var(--ui-text-muted)]',
});

const VERDICT_INK: Readonly<Record<string, string>> = Object.freeze({
    done: 'text-[var(--success-ink)]',
    failing: 'text-[var(--error-ink)]',
    open: 'text-[var(--ui-text-muted)]',
});

export function Step({ n, state, title, meta, verdict, children, testId }: StepProps) {
    return (
        <section data-testid={testId} data-state={state} className="flex gap-3">
            <span
                data-testid={`${testId}-disc`}
                className={cx('inline-flex size-[26px] shrink-0 items-center justify-center rounded-full border font-semibold', TEXT_SM, DISC[state] ?? DISC.open)}
                aria-hidden="true"
            >
                {n}
            </span>
            <div className="flex-1 min-w-0">
                <div className="flex items-baseline justify-between gap-3 flex-wrap">
                    <div className="min-w-0">
                        <div className={cx('font-semibold text-[var(--ui-text)]', TEXT_MD)}>{title}</div>
                        {meta && <div className={cx('text-[var(--ui-text-subtle)]', TEXT_SM)}>{meta}</div>}
                    </div>
                    {verdict && (
                        <span
                            data-testid={`${testId}-verdict`}
                            className={cx('font-semibold', TEXT_SM, VERDICT_INK[state] ?? VERDICT_INK.open)}
                        >
                            {verdict}
                        </span>
                    )}
                </div>
                <div className="mt-2">{children}</div>
            </div>
        </section>
    );
}

/** A sub-card per tone: a border, plus a tint when something is missing. */
const CARD: Readonly<Record<string, string>> = Object.freeze({
    success: 'border-[var(--ui-success)]',
    error: 'border-[var(--ui-danger)] bg-[var(--ui-danger-soft)]',
    neutral: 'border-[var(--ui-border)]',
});

const CARD_INK: Readonly<Record<string, string>> = Object.freeze({
    success: 'text-[var(--success-ink)]',
    error: 'text-[var(--error-ink)]',
    neutral: 'text-[var(--ui-text)]',
});

function SubCard({ icon: Icon, tone, title, detail, children, testId }: SubCardProps) {
    return (
        <div data-testid={testId} data-tone={tone} className={cx('flex flex-col gap-1.5 rounded-[var(--ui-radius-md)] border px-3 py-2.5', CARD[tone] ?? CARD.neutral)}>
            <div className={cx('flex items-center gap-2 font-semibold', TEXT_MD, CARD_INK[tone] ?? CARD_INK.neutral)}>
                <Icon className="size-4 shrink-0" aria-hidden="true" />
                <span>{title}</span>
            </div>
            {detail && <div className={cx('text-[var(--ui-text-muted)]', TEXT_SM)}>{detail}</div>}
            {children}
        </div>
    );
}

function DisclosureCard({ signals, t }: DisclosureCardProps) {
    const talks = signals?.customer_facing;
    const disclosed = signals?.disclosure_present;
    if (talks !== true) {
        return (
            <SubCard icon={MessageSquare} tone="neutral" testId="ladder-card-disclosure"
                title={t('compliance.ladder_talks_no', 'Talks to people: no')}
                detail={t('compliance.ladder_talks_no_detail', 'No form page, form trigger or published surface — no AI notice needed.')} />
        );
    }
    if (disclosed === true) {
        return (
            <SubCard icon={MessageSquare} tone="success" testId="ladder-card-disclosure"
                title={t('compliance.ladder_talks_yes_ok', 'Talks to people: yes → AI notice shown')}
                detail={t('compliance.ladder_talks_yes_ok_detail', 'The public page says it was made with AI · checked automatically')} />
        );
    }
    if (disclosed === false) {
        return (
            <SubCard icon={MessageSquare} tone="error" testId="ladder-card-disclosure"
                title={t('compliance.ladder_talks_yes_missing', 'Talks to people: yes → AI notice missing')}
                detail={t('compliance.ladder_talks_yes_missing_detail', 'Add a line such as "calculated with AI" to the ending page or the greeting; the check picks it up automatically.')} />
        );
    }
    return (
        <SubCard icon={MessageSquare} tone="neutral" testId="ladder-card-disclosure"
            title={t('compliance.ladder_talks_yes_unknown', 'Talks to people: yes → AI notice')}
            detail={t('compliance.ladder_talks_yes_unknown_detail', 'Whether the notice is shown is checked automatically once the assessment is recorded.')} />
    );
}

function MarkingCard({ signals, t, locale, now, busy, onEnable }: MarkingCardProps) {
    const generates = signals?.generates_content;
    const marking = signals?.marking_enabled;
    const days = daysUntilMarkingDeadline(now ? new Date(now) : new Date());
    const deadline = formatCalDate(MARKING_DEADLINE, { locale });
    const deadlineLine = days >= 0
        ? t('compliance.ladder_marking_deadline', 'mandatory for existing systems from {date} (in {days} days)', { date: deadline, days })
        : t('compliance.ladder_marking_deadline_passed', 'mandatory for existing systems since {date}', { date: deadline });

    if (generates !== true) {
        return (
            <SubCard icon={FileText} tone="neutral" testId="ladder-card-marking"
                title={t('compliance.ladder_generates_no', 'Generates content: no')}
                detail={t('compliance.ladder_generates_no_detail', 'No document step writes model output to a file — no marking needed.')} />
        );
    }
    if (marking === true) {
        return (
            <SubCard icon={FileText} tone="success" testId="ladder-card-marking"
                title={t('compliance.ladder_generates_yes_ok', 'Generates content: yes → marking on')}
                detail={t('compliance.ladder_generates_yes_ok_detail', 'Generated documents carry the AI marking footer · checked automatically')} />
        );
    }
    const tone = marking === false ? 'error' : 'neutral';
    return (
        <SubCard icon={FileText} tone={tone} testId="ladder-card-marking"
            title={marking === false
                ? t('compliance.ladder_generates_yes_missing', 'Generates content: yes → marking missing')
                : t('compliance.ladder_generates_yes_unknown', 'Generates content: yes → marking')}
            detail={`${t('compliance.ladder_marking_detail', 'AI text in a generated document without a marking')} · ${deadlineLine}`}
        >
            {onEnable && (
                <Button
                    variant="secondary"
                    size="sm"
                    icon={Wrench}
                    data-testid="ladder-enable-marking"
                    onClick={onEnable}
                    disabled={busy}
                    className="self-start"
                >
                    {t('compliance.ladder_enable_marking', 'Enable marking')}
                </Button>
            )}
        </SubCard>
    );
}
