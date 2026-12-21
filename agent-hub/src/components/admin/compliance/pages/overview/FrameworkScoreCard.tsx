import { ArrowUpRight, CalendarClock, PenLine, ScanSearch } from 'lucide-react';
import React, { useId } from 'react';
import { useTranslation, type TranslateParams } from '@/hooks/useTranslation';
import { toneOfScore, headlineKeyOfScore, HEADLINE_FALLBACK } from '@/components/shared/statusTone';
import { cx, FOCUS_RING, TEXT_MD, TEXT_SM, TEXT_XS } from '@/ui/cx';
import { formatCalDate } from '../../shared/calendarMath';
import { toneInkClass } from '../../shared/toneClasses';
import MiniBars from '../../shared/MiniBars';
import ScoreRing from '../../shared/ScoreRing';

/**
 * FrameworkScoreCard — one framework's score on the Overview (artboard 1a,
 * PLAN-FRONTEND C6). The whole card is a button → `onOpen()` (the hub's
 * `navigate(section)`).
 *
 * Props
 *   frameworkId   'gdpr' | 'aia' | 'iso27001' — selects the MiniBars series
 *   name          display name (already translated)
 *   icon          lucide component (16px)
 *   score         { score, total, pass, warn, fail, na } | null  (null → placeholder ring)
 *   verification  { automated:{total,pass}, attestation:{total,pass}, hybrid:{total,pass} } | null
 *   soa           { approved, total } | null  — ISO shows this instead of the attested chip
 *   history       GET /score-history rows (MiniBars)
 *   inForceSince  'YYYY-MM-DD' | null, law: 'UAVG' | 'ISO/IEC 27001:2022' | null
 *                 → the card's title and accessible description (also in the
 *                 framework header chip and Timeline › Sources): background,
 *                 not something to act on
 *   nextMilestone { date, label } | null  — the one footer line, it is actionable
 *   placeholder   true on the not-set-up path: dashed border, no numbers, `placeholderNote`
 *   unit          'checks' | 'controls' — the breakdown noun (aria-label/title of the breakdown)
 *
 * Four layers, not six: the head (ring, name, headline, one breakdown line
 * with only the non-zero buckets, problems first), one plain verification
 * line, the trend and — only when there is one — the next milestone.
 */
type NextMilestone = { date?: string | null; label?: string | null };

interface FrameworkScoreCardProps {
    frameworkId: string;
    name: string;
    icon?: React.ComponentType<{ size?: number; className?: string; strokeWidth?: number; 'aria-hidden'?: boolean }> | null;
    nextMilestone?: NextMilestone | null;
    score?: { score: number; total: number; pass: number; warn: number; fail?: number; na?: number } | null;
    verification?: { automated: { total: number; pass: number }; attestation: { total: number; pass: number }; hybrid: { total: number; pass: number } } | null;
    soa?: { approved: number; total: number; todo?: number } | null;
    history?: { captured_at: string; overall_score: number; gdpr_score: number; aia_score: number; iso_score: number }[];
    inForceSince?: string | null;
    law?: string | null;
    placeholder?: boolean;
    placeholderNote?: string | null;
    unit?: string;
    onOpen?: () => void;
    className?: string;
    testId?: string;
}

export default function FrameworkScoreCard({
    frameworkId, name, icon: Icon, score = null, verification = null, soa = null, history = [],
    inForceSince = null, law = null, nextMilestone = null, placeholder = false, placeholderNote = null,
    unit = 'checks', onOpen, className = '', testId = 'fw-score-card',
}: FrameworkScoreCardProps) {
    const { t, resolvedLocale, locale } = useTranslation();
    const descId = useId();
    const lang = resolvedLocale || locale || 'en';
    const value = placeholder ? null : (score?.score ?? null);
    const issues = (score?.fail ?? 0) + (score?.warn ?? 0);
    const tone = toneOfScore(value, issues);
    const headlineKey = headlineKeyOfScore(value, issues);

    const open = () => { if (!placeholder) onOpen?.(); };
    const onKey = (e: React.KeyboardEvent<HTMLDivElement>) => {
        if (e.target !== e.currentTarget) return;
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(); }
    };

    const auto = verification ? {
        total: (verification.automated?.total || 0) + (verification.hybrid?.total || 0),
        pass: (verification.automated?.pass || 0) + (verification.hybrid?.pass || 0),
    } : null;
    const attested = verification?.attestation ? { total: verification.attestation.total || 0, pass: verification.attestation.pass || 0 } : null;

    const inForce = inForceSince ? formatCalDate(inForceSince, { locale: lang, year: 'always' }) : null;
    const inForceText = inForce
        ? (law ? t('compliance.fw_card_in_force', 'In force since {date} · {law}', { date: inForce, law })
            : t('compliance.ovw_in_force_nolaw', 'In force since {date}', { date: inForce }))
        : (law || null);
    const nextDate = nextMilestone?.date ? formatCalDate(nextMilestone.date, { locale: lang, year: 'auto' }) : null;
    const described = !placeholder && !!inForceText;
    const breakdown = breakdownVars(score);
    const breakdownFull = breakdown
        ? (unit === 'controls'
            ? t('compliance.ovw_breakdown_controls', '{total} controls · {pass} passing · {warn} attention · {fail} failing · {na} n/a', breakdown)
            : t('compliance.ovw_breakdown', '{total} checks · {pass} passing · {warn} attention · {fail} failing · {na} n/a', breakdown))
        : null;

    return (
        <div
            role={placeholder ? undefined : 'button'}
            tabIndex={placeholder ? undefined : 0}
            onClick={open}
            onKeyDown={placeholder ? undefined : onKey}
            aria-label={placeholder ? undefined : name}
            aria-describedby={described ? descId : undefined}
            title={described ? inForceText : undefined}
            data-testid={testId}
            data-framework={frameworkId}
            data-tone={tone}
            data-placeholder={placeholder ? 'true' : undefined}
            className={cx(
                'group relative flex flex-col gap-3 rounded-[var(--ui-radius-lg)] border bg-[var(--ui-bg-surface)] p-4 text-left',
                placeholder ? 'border-dashed border-[var(--ui-border-strong)]' : cx('cursor-pointer border-[var(--ui-border)] transition-colors hover:bg-[var(--ui-bg-hover)]', FOCUS_RING),
                className,
            )}
        >
            {/* head */}
            <div className="flex items-start gap-3">
                <ScoreRing score={value} size={52} placeholder={placeholder} label={name} testId={`${testId}-ring`} />
                <div className="min-w-0 flex-1">
                    <div className={cx('flex items-center gap-1.5 font-semibold text-[var(--ui-text)]', TEXT_MD)}>
                        {Icon ? <Icon className="size-4 shrink-0 text-[var(--ui-text-muted)]" strokeWidth={1.75} aria-hidden /> : null}
                        <span className="truncate">{name}</span>
                    </div>
                    {placeholder ? (
                        <div className={cx('mt-0.5 text-[var(--ui-text-muted)]', TEXT_SM)} data-testid={`${testId}-note`}>{placeholderNote}</div>
                    ) : (
                        <>
                            <div className={cx('mt-0.5 font-medium', TEXT_SM, toneInkClass(tone))} data-testid={`${testId}-headline`}>
                                {t(headlineKey, HEADLINE_FALLBACK[headlineKey])}
                            </div>
                            {breakdown ? (
                                <div
                                    className={cx('mt-0.5 tabular-nums text-[var(--ui-text-muted)]', TEXT_XS)}
                                    data-testid={`${testId}-breakdown`}
                                    title={breakdownFull as string}
                                >
                                    <span aria-hidden="true">{shortBreakdown(breakdown, t)}</span>
                                    <span className="sr-only">{breakdownFull}</span>
                                </div>
                            ) : null}
                        </>
                    )}
                </div>
                {!placeholder && (
                    <ArrowUpRight className="size-4 shrink-0 text-[var(--ui-text-subtle)] group-hover:text-[var(--ui-text)]" aria-hidden />
                )}
            </div>

            {/* verification: one plain line, the glyphs say which is which */}
            {!placeholder && (
                <VerificationLine auto={auto} attested={attested} soa={soa} t={t} testId={testId} />
            )}
            {!placeholder && (
                <MiniBars history={history} frameworkId={frameworkId} tone={tone} testId={`${testId}-bars`} />
            )}

            {/* footer: only what you can act on */}
            {!placeholder && nextDate ? (
                <div className={cx('flex min-w-0 items-center gap-1.5 border-t border-[var(--ui-border)] pt-3 font-medium', TEXT_XS, toneInkClass('warning'))} data-testid={`${testId}-next`} title={(nextMilestone as NextMilestone).label || undefined}>
                    <CalendarClock aria-hidden className="size-3.5 shrink-0" />
                    <span className="truncate">{t('compliance.ovw_next_milestone', 'next: {date} · {title}', { date: nextDate, title: (nextMilestone as NextMilestone).label || '' })}</span>
                </div>
            ) : null}
            {described ? <span id={descId} className="sr-only" data-testid={`${testId}-in-force`}>{inForceText}</span> : null}
        </div>
    );
}

const BUCKETS = Object.freeze([
    Object.freeze({ field: 'fail', key: 'compliance.ovw_bucket_fail', en: '{n} failing' }),
    Object.freeze({ field: 'warn', key: 'compliance.ovw_bucket_warn', en: '{n} attention' }),
    Object.freeze({ field: 'pass', key: 'compliance.ovw_bucket_pass', en: '{n} passing' }),
]);

/**
 * "1 failing · 1 attention · 27 passing": only the buckets that hold
 * something, problems first. The total and n/a stay in the title and in what
 * a screen reader hears; a card that only has n/a results says so.
 */
function shortBreakdown(vars: { total: number; pass: number; warn: number; fail: number; na: number }, t: (key: string | undefined, fallbackOrParams?: string | TranslateParams, params?: TranslateParams) => string) {
    const parts = BUCKETS.filter(b => vars[b.field] > 0).map(b => t(b.key, b.en, { n: vars[b.field] }));
    if (parts.length === 0 && vars.na > 0) parts.push(t('compliance.ovw_bucket_na', '{n} n/a', { n: vars.na }));
    return parts.join(' · ');
}

/** "21/22 automated · 6/7 self-attested" (or "SoA 32/93 approved"), glyphs instead of pill borders. */
interface VerificationLineProps {
    auto: { total: number; pass: number } | null;
    attested: { total: number; pass: number } | null;
    soa: { approved: number; total: number; todo?: number } | null;
    t: (key: string | undefined, fallbackOrParams?: string | TranslateParams, params?: TranslateParams) => string;
    testId: string;
}

function VerificationLine({ auto, attested, soa, t, testId }: VerificationLineProps) {
    const parts = [];
    if (auto && auto.total > 0) {
        parts.push({
            id: 'auto', Glyph: ScanSearch,
            text: t('compliance.ovw_verif_auto', '{ok}/{n} automated', { ok: auto.pass, n: auto.total }),
            full: t('compliance.ovw_auto_ok', 'automated: {ok}/{n} passing', { ok: auto.pass, n: auto.total }),
        });
    }
    if (soa) {
        if (soa.total != null && soa.approved != null) {
            const text = t('compliance.ovw_soa_approved', 'SoA {approved}/{total} approved', { approved: soa.approved, total: soa.total });
            parts.push({ id: 'soa', Glyph: PenLine, text, full: text });
        }
    } else if (attested && attested.total > 0) {
        parts.push({
            id: 'attested', Glyph: PenLine,
            text: t('compliance.ovw_verif_attested', '{ok}/{n} self-attested', { ok: attested.pass, n: attested.total }),
            full: t('compliance.ovw_attested_ok', 'self-attested: {ok}/{n} passing', { ok: attested.pass, n: attested.total }),
        });
    }
    if (!parts.length) return null;
    return (
        <div className={cx('flex flex-wrap items-center gap-x-1.5 gap-y-0.5 tabular-nums text-[var(--ui-text-muted)]', TEXT_XS)} data-testid={`${testId}-verification`}>
            {parts.map((part, i) => (
                <React.Fragment key={part.id}>
                    {i > 0 ? <span aria-hidden="true">·</span> : null}
                    <span className="inline-flex items-center gap-1 whitespace-nowrap" title={part.full} data-testid={`${testId}-verif-${part.id}`} data-verification={part.id === 'auto' ? 'automated' : 'attestation'}>
                        <part.Glyph className="size-3.5" aria-hidden="true" />
                        <span aria-hidden="true">{part.text}</span>
                        <span className="sr-only">{part.full}</span>
                    </span>
                </React.Fragment>
            ))}
        </div>
    );
}

/**
 * The four buckets, or null when the response did not carry them.
 *
 * `?? 0` used to fill the gaps, which printed "0 failing · 0 n/a" for a payload
 * that simply never said — the one thing an unknown count may not do. A
 * breakdown we cannot state in full is not stated at all.
 *
 * KNOWN GAP (artboard 1a, ISO card): the design's fifth slot is "not yet
 * checked" — Annex A controls with no live result — and the ISO card has no
 * "failing" slot at all. Neither number exists in the payload: computeScore
 * counts RESULTS, so a control that never ran is simply absent. Filling that
 * slot needs a controls-vs-results count from /overview; until it exists this
 * card says n/a rather than inventing a pending number.
 */
function breakdownVars(score: { score: number; total: number; pass: number; warn: number; fail?: number; na?: number } | null) {
    if (!score) return null;
    const { pass, warn, fail, na } = score;
    if ([pass, warn, fail, na].some(n => typeof n !== 'number')) return null;
    return { total: typeof score.total === 'number' ? score.total : pass + warn + (fail as number) + (na as number), pass, warn, fail: fail as number, na: na as number };
}
