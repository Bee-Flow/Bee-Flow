import { ANNEX_III_CATEGORIES, ANNEX_III_ARTICLES, ANNEX_III_FROM, type DomainAnswers } from '../ladderOutcome';
import { type TranslateParams } from '@/hooks/useTranslation';
import { cx, FOCUS_RING, TEXT_MD, TEXT_SM, TEXT_XS } from '@/ui/cx';
import { formatCalDate } from '../../shared/calendarMath';
import type { AnnexQuestionsProps } from '../AiActLadderModal.types';
import { Step } from './LadderModalViewStep2';

/** A Yes/No answer pill: the kit's FilterChip shape, the chosen one tinted in its status tone. */
const ANSWER = cx('inline-flex h-7 items-center rounded-full border px-3 transition-colors', TEXT_SM, FOCUS_RING);
const ANSWER_ON: Readonly<Record<string, string>> = Object.freeze({
    yes: 'border-[var(--ui-danger)] bg-[var(--ui-danger-soft)] text-[var(--error-ink)]',
    no: 'border-[var(--ui-success)] bg-[var(--ui-success-soft)] text-[var(--success-ink)]',
});
const ANSWER_OFF = 'border-[var(--ui-border)] text-[var(--ui-text-muted)] hover:bg-[var(--ui-bg-hover)] hover:text-[var(--ui-text)]';

export function LadderModalViewStep({ verdict, t, locale, annexAnswered, legacyYes, annexOrder, annexAnswers, annexHints, answerAnnex, annexArticles }: { verdict: { applies: boolean; articles: string[]; prohibited: boolean; highRisk: boolean; step1: { answered: boolean; ok: boolean; }; step2: { ok: boolean; failures: ("disclosure" | "marking")[]; checks: number; passed: number; }; step3: { answered: boolean; ok: boolean; }; outcomeCode: string; }; t: (key: string | undefined, fallbackOrParams?: string | TranslateParams, params?: TranslateParams | null) => string; locale: string; annexAnswered: number; legacyYes: boolean; annexOrder: { id: string; key: string; en: string; }[]; annexAnswers: DomainAnswers; annexHints: Set<string>; answerAnnex: (id: string, value: string) => void; annexArticles: string[]; }) {
    return <Step
        n={3}
        state={verdict.step3.ok ? 'done' : 'open'}
        title={t('compliance.ladder_step3_title', 'Annex III — high-risk?')}
        meta={t('compliance.ladder_step3_meta', 'from {date} — but what you build now falls under it then', { date: formatCalDate(ANNEX_III_FROM, { locale }) })}
        verdict={verdict.step3.answered
            ? (verdict.step3.ok ? t('compliance.ladder_no', 'No') : t('compliance.ladder_yes', 'Yes'))
            // An unanswered step says how far along it is rather
            // than nothing: "4 of 10" is the difference between
            // "not high risk" and "not asked yet", and conflating
            // those two is the bug this step was rebuilt for.
            : t('compliance.ladder_annex_progress', '{answered} of {total} answered', {
                answered: annexAnswered, total: ANNEX_III_CATEGORIES.length,
            })}
        testId="ladder-step-3"
    >
        {legacyYes && (
            <p data-testid="ladder-legacy-yes-note" className={cx('mb-2 font-medium text-[var(--warning-ink)]', TEXT_SM)}>
                {t('compliance.ladder_legacy_yes_note', 'Declared high-risk earlier — pick the area(s) to confirm')}
            </p>
        )}
        <AnnexQuestions
            questions={annexOrder}
            answers={annexAnswers}
            hints={annexHints}
            onAnswer={answerAnnex}
            t={t} />
        {annexArticles.length > 0 && (
            <p data-testid="ladder-annex-articles" className={cx('mt-2 font-medium text-[var(--error-ink)]', TEXT_SM)}>
                {t('compliance.ladder_annex_high_risk_points', 'High risk under {points}.', { points: annexArticles.join(', ') })}
            </p>
        )}
        <p className={cx('mt-2 text-[var(--ui-text-subtle)]', TEXT_SM)}>
            {t('compliance.ladder_step3_note', 'If this does become high-risk later: risk management, technical documentation and human oversight are 12–18 months of work, not a quarter.')}
        </p>
    </Step>;
}

function AnnexQuestions({ questions, answers, hints, onAnswer, t }: AnnexQuestionsProps) {
    return (
        <div className="flex flex-col gap-1" role="group">
            {questions.map((q) => {
                const value = answers[q.id] === 'yes' || answers[q.id] === 'no' ? answers[q.id] : null;
                return (
                    <div
                        key={q.id}
                        data-testid="ladder-annex-question"
                        data-domain={q.id}
                        data-answer={value || 'open'}
                        className="flex items-center justify-between gap-3 py-1"
                    >
                        <div className="min-w-0">
                            <div className={cx('text-[var(--ui-text)]', TEXT_MD)}>{t(q.key, q.en)}</div>
                            <div className={cx('text-[var(--ui-text-subtle)]', TEXT_XS)}>
                                {ANNEX_III_ARTICLES[q.id]}
                                {hints.has(q.id) && (
                                    <span data-testid="ladder-annex-hint" className="ml-1.5 text-[var(--ui-text-muted)]">
                                        · {t('compliance.ladder_annex_mentioned', 'this automation’s wording mentions it')}
                                    </span>
                                )}
                            </div>
                        </div>
                        <div className="flex shrink-0 gap-1">
                            {['no', 'yes'].map((v) => {
                                const on = value === v;
                                return (
                                    <button
                                        key={v}
                                        type="button"
                                        data-testid={`ladder-annex-${v}`}
                                        data-domain={q.id}
                                        aria-pressed={on}
                                        onClick={() => onAnswer(q.id, v)}
                                        className={cx(ANSWER, on ? ANSWER_ON[v] : ANSWER_OFF)}
                                    >
                                        {v === 'yes' ? t('compliance.ladder_yes', 'Yes') : t('compliance.ladder_no', 'No')}
                                    </button>
                                );
                            })}
                        </div>
                    </div>
                );
            })}
        </div>
    );
}
