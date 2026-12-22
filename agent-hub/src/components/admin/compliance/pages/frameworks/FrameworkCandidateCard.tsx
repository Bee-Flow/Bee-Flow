import { ArrowUpRight, Lock, Plus, Sparkles } from 'lucide-react';
import React, { useLayoutEffect, useRef, useState } from 'react';
import type { TranslateFn } from '@/hooks/useTranslation';
import { frameworkIcon } from './frameworkIcons';
import { useTranslation } from '@/hooks/useTranslation';
import type { Tone } from '@/components/shared/statusTone';
import { Button } from '@/ui/Button';
import { cx, FOCUS_RING, TEXT_MD, TEXT_SM, TEXT_XS } from '@/ui/cx';
import { daysUntil, formatCalDate, parseDay, SOON_DAYS } from '../../shared/calendarMath';

/**
 * FrameworkCandidateCard — one growing-set framework on the Frameworks page
 * (artboard frame 1e). Every framework carries its own "in force since /
 * from" chip; a locked framework is shown, not hidden (lock + upgrade hint).
 *
 * `framework` = one `GET /frameworks` row:
 *   { id, name_key, description_key, affects_key, in_force_since, in_force_from,
 *     checks_count, registers[], calendar_count, enabled, core, locked: null|'ceiling'|'not_granted',
 *     lock, relevance: 'relevant'|'not_relevant'|'unknown', relevance_gate, recently_in_force, affects? }
 */

/** One `GET /frameworks` row, as far as the card reads it. */
export interface CandidateFramework {
    id: string;
    name?: string;
    name_key?: string;
    description_key?: string;
    affects_key?: string;
    in_force_since?: string | null;
    in_force_from?: string | null;
    checks_count?: number | null;
    registers?: unknown[] | null;
    registers_count?: number | null;
    calendar_count?: number | null;
    enabled?: boolean;
    locked?: 'ceiling' | 'not_granted' | null;
    relevance?: 'relevant' | 'not_relevant' | 'unknown' | null;
    relevance_gate?: boolean;
    recently_in_force?: boolean;
    affects?: Record<string, unknown> | null;
}

/** The "in force since / from" chip a framework wears. */
export interface StatusChipData {
    tone: Tone;
    tint: number;
    key: string;
    fallback: string;
    date: string;
    days: number | null;
}

/** Pure: which status chip a framework wears today. `null` when it has no date at all. */
export function statusChipOf(framework: CandidateFramework | null | undefined, now = Date.now()): StatusChipData | null {
    if (!framework) return null;
    if (framework.in_force_since) {
        return { tone: 'success', tint: 14, key: 'compliance.fw_in_force_since', fallback: 'in force since {date}', date: framework.in_force_since, days: null };
    }
    if (framework.in_force_from) {
        const days = daysUntil(parseDay(framework.in_force_from), now);
        if (typeof days === 'number' && days >= 0 && days <= SOON_DAYS) {
            return { tone: 'warning', tint: 16, key: 'compliance.fw_from_in_days', fallback: 'from {date} · in {days} days', date: framework.in_force_from, days };
        }
        return { tone: 'neutral', tint: 0, key: 'compliance.fw_from', fallback: 'from {date}', date: framework.in_force_from, days };
    }
    return null;
}

/** Pure: does the Enable button wear the primary recipe? (recently in force, or marked relevant) */
export function enableIsPrimary(framework: CandidateFramework | null | undefined): boolean {
    return !!framework && (framework.recently_in_force === true || framework.relevance === 'relevant');
}

/** Pure: why a framework is recommended — the "Recommended" chip's tooltip. Null when it is not. */
export function recommendedReason(framework: CandidateFramework, t: TranslateFn): string | null {
    if (!enableIsPrimary(framework)) return null;
    return framework.recently_in_force === true
        ? t('compliance.fw_recommended_recent', 'Recently entered into force')
        : t('compliance.fw_recommended_relevant', 'You marked this framework as relevant');
}

/**
 * Pure: a count in words, singular when n is 1: `<key>_one` ('1 check'), else
 * `<key>` ('{n} checks'). The plural fallback's own {n} is filled in for the
 * singular's fallback when no `one` text is given.
 */
export function countLabel(t: TranslateFn, key: string, n: number, fallback: string, one?: string): string {
    return n === 1
        ? t(`${key}_one`, one ?? fallback.replace('{n}', '1'), { n })
        : t(key, fallback, { n });
}

/** What an `affects` count counts, plural and singular (the count is printed before the noun). */
const AFFECTS_NOUN: Readonly<Record<string, readonly string[]>> = Object.freeze({
    automations: ['automations', 'automation'],
    agents: ['agents', 'agent'],
    webpages: ['web pages', 'web page'],
    forms: ['public forms', 'public form'],
    detections: ['machine integrations', 'machine integration'],
});

/** Above this length a description is assumed to need more than three lines when the browser cannot measure (no layout). */
const CLAMP_CHARS = 160;

/** The chip's colours per tone: the soft status tone with its ink, or a hairline when there is no tone. */
const CHIP_TONE: Readonly<Record<string, string>> = Object.freeze({
    success: 'bg-[var(--ui-success-soft)] text-[var(--success-ink)]',
    warning: 'bg-[var(--ui-warning-soft)] text-[var(--warning-ink)]',
    error: 'bg-[var(--ui-danger-soft)] text-[var(--error-ink)]',
    neutral: 'border border-[var(--ui-border)] text-[var(--ui-text-muted)]',
});

function StatusChip({ chip, t, locale }: { chip: StatusChipData | null; t: TranslateFn; locale: string }) {
    if (!chip) return null;
    const date = formatCalDate(chip.date, { locale, year: 'always' });
    const label = t(chip.key, chip.fallback, { date, days: chip.days ?? '' });
    return (
        <span className={cx('ml-auto px-2 py-0.5 rounded-full font-medium whitespace-nowrap', TEXT_XS, CHIP_TONE[chip.tone] ?? CHIP_TONE.neutral)} data-testid="fw-status-chip" data-tone={chip.tone}>
            {label}
        </span>
    );
}

interface FrameworkCandidateCardProps {
    framework?: CandidateFramework | null;
    now?: number;
    busy?: boolean;
    canChangeChecks?: boolean;
    onEnable?: (id: string) => void;
    onDisable?: (id: string) => void;
    onRelevance?: (id: string, relevance: 'relevant' | 'not_relevant') => void;
    onViewPlan?: (framework: CandidateFramework) => void;
    onManage?: () => void;
    manageRef?: React.Ref<HTMLButtonElement>;
    className?: string;
    testId?: string;
}

export default function FrameworkCandidateCard({ framework, now, busy = false, canChangeChecks = true, onEnable, onDisable, onRelevance, onViewPlan, onManage, manageRef, className = '', testId }: FrameworkCandidateCardProps) {
    const { t, resolvedLocale } = useTranslation();
    if (!framework) return null;
    const Icon = frameworkIcon(framework.id);
    const chip = statusChipOf(framework, now);
    const locked = framework.locked === 'ceiling' || framework.locked === 'not_granted';
    const gated = framework.relevance_gate === true || framework.id === 'dora' || framework.id === 'machinery';
    const notRelevant = framework.relevance === 'not_relevant';
    const checks = typeof framework.checks_count === 'number' ? framework.checks_count : null;
    const registers = Array.isArray(framework.registers) ? framework.registers.length : (typeof framework.registers_count === 'number' ? framework.registers_count : null);
    const dates = typeof framework.calendar_count === 'number' ? framework.calendar_count : null;
    const recommended = !locked && !framework.enabled ? recommendedReason(framework, t) : null;
    const affects = framework.affects && typeof framework.affects === 'object'
        ? Object.entries(framework.affects).filter(([, v]) => typeof v === 'number' && v > 0)
        : [];

    const meta = [
        checks !== null ? countLabel(t, 'compliance.fw_meta_checks', checks, '{n} checks', '1 check') : null,
        registers !== null && registers > 0 ? countLabel(t, 'compliance.fw_meta_registers', registers, '{n} registers', '1 register') : null,
        dates !== null && dates > 0 ? countLabel(t, 'compliance.fw_meta_dates', dates, '{n} calendar dates', '1 calendar date') : null,
    ].filter(Boolean).join(' · ');
    const affectsNoun = (k: string, v: unknown) => {
        const [many, one] = AFFECTS_NOUN[k] || [k, k];
        return v === 1 ? t(`compliance.fw_affects_${k}_one`, one) : t(`compliance.fw_affects_${k}`, many);
    };

    let footer;
    if (locked) {
        footer = (
            <>
                <span className={cx('inline-flex items-center gap-1.5 text-[var(--ui-text-muted)]', TEXT_SM)} data-testid="fw-locked">
                    <Lock size={14} aria-hidden="true" />
                    {framework.locked === 'ceiling'
                        ? t('studio.locked_upgrade', 'Available on a higher plan')
                        : t('studio.locked_not_granted', 'Not switched on for your organisation — ask an admin')}
                </span>
                <Button variant="secondary" size="sm" className="ml-auto gap-1" onClick={() => onViewPlan?.(framework)} data-testid="fw-view-plan">
                    {t('compliance.fw_view_plan', 'View plan')}<ArrowUpRight aria-hidden="true" className="size-4" />
                </Button>
            </>
        );
    } else if (framework.enabled) {
        footer = (
            <>
                <span className={cx('text-[var(--ui-text-muted)]', TEXT_SM)} data-testid="fw-enabled-meta">
                    {checks !== null
                        ? countLabel(t, 'compliance.fw_enabled_checks', checks, 'Enabled · {n} checks', 'Enabled · 1 check')
                        : t('compliance.fw_enabled', 'Enabled')}
                </span>
                {canChangeChecks && <Button variant="secondary" size="sm" className="ml-auto" disabled={busy} onClick={() => onDisable?.(framework.id)} data-testid="fw-disable">
                    {t('compliance.fw_disable', 'Disable')}
                </Button>}
            </>
        );
    } else {
        const primary = enableIsPrimary(framework);
        footer = (
            <>
                {gated ? (
                    <Button
                        variant="secondary"
                        size="sm"
                        className="text-[var(--ui-text-muted)] aria-pressed:bg-[var(--ui-bg-selected)]"
                        aria-pressed={notRelevant}
                        disabled={busy || !onRelevance}
                        onClick={() => onRelevance?.(framework.id, notRelevant ? 'relevant' : 'not_relevant')}
                        data-testid="fw-relevance"
                    >
                        {t('compliance.fw_not_relevant', 'Not relevant')}
                    </Button>
                ) : (
                    meta && <span className={cx('text-[var(--ui-text-muted)]', TEXT_SM)} data-testid="fw-meta">{meta}</span>
                )}
                {canChangeChecks && <Button
                    variant={primary ? 'primary' : 'secondary'}
                    size="sm"
                    icon={Plus}
                    className="ml-auto"
                    disabled={busy}
                    onClick={() => onEnable?.(framework.id)}
                    data-testid="fw-enable"
                    data-primary={primary ? 'true' : 'false'}
                >
                    {t('compliance.fw_enable', 'Enable')}
                </Button>}
            </>
        );
    }

    return (
        <article
            className={cx('rounded-[var(--ui-radius-lg)] bg-[var(--ui-bg-surface)] border border-[var(--ui-border)] p-4 flex flex-col gap-2 text-[var(--ui-text)]', TEXT_MD, className)}
            data-testid={testId || `fw-card-${framework.id}`}
            data-framework={framework.id}
            data-locked={framework.locked || undefined}
            aria-busy={busy || undefined}
        >
            {/* The name wraps (never "NIS2 · Cybersecuri…"); when it needs the room the status chip moves under it. */}
            <div className="flex items-center gap-x-2 gap-y-1 flex-wrap min-w-0">
                <span className="flex items-center gap-2 min-w-0">
                    {React.createElement(Icon, { size: 16, strokeWidth: 1.75, className: "text-[var(--ui-text-muted)] shrink-0", "aria-hidden": true })}
                    <span className="font-semibold" data-testid="fw-name">{t(framework.name_key, framework.name || framework.id)}</span>
                </span>
                {recommended && (
                    <span
                        className={cx('inline-flex items-center gap-1 font-medium px-2 py-0.5 rounded-full bg-[var(--ui-bg-subtle)] text-[var(--ui-text-muted)]', TEXT_XS)}
                        title={recommended}
                        data-testid="fw-recommended"
                    >
                        <Sparkles size={12} aria-hidden="true" />
                        {t('compliance.fw_recommended', 'Recommended')}
                        <span className="sr-only">{`: ${recommended}`}</span>
                    </span>
                )}
                <StatusChip chip={chip} t={t} locale={resolvedLocale} />
            </div>
            {framework.description_key && (
                <ClampedText text={t(framework.description_key, '')} t={t} testId="fw-desc" />
            )}
            {framework.affects_key && (
                <div className={cx('text-[var(--ui-text-muted)]', TEXT_SM)}>
                    <b className="text-[var(--ui-text)] font-medium">{t('compliance.fw_affects_label', 'Affects you:')}</b>{' '}
                    {t(framework.affects_key, '')}
                    {affects.length > 0 && (
                        <span data-testid="fw-affects-counts">{' · '}{affects.map(([k, v]) => `${v} ${affectsNoun(k, v)}`).join(' · ')}</span>
                    )}
                </div>
            )}
            <div className="flex items-center gap-2 mt-auto pt-2">
                {footer}
                {!locked && onManage && <Button variant="secondary" size="sm" className="ml-auto" onClick={onManage} ref={manageRef} data-testid="fw-manage">
                    {t('compliance.fw_manage_checks', 'Manage checks')}
                </Button>}
            </div>
        </article>
    );
}

/**
 * A description clamped to three lines, with a More / Less button when it is
 * longer. Whether it is longer is measured once laid out; without layout (a
 * test, a print preview) the length decides.
 */
function ClampedText({ text, t, testId }: { text: string; t: TranslateFn; testId: string }) {
    const ref = useRef<HTMLDivElement>(null);
    const [open, setOpen] = useState(false);
    const [long, setLong] = useState(() => String(text || '').length > CLAMP_CHARS);
    useLayoutEffect(() => {
        const el = ref.current;
        if (!el || open || !el.clientHeight) return;
        setLong(el.scrollHeight > el.clientHeight + 1);
    }, [text, open]);
    if (!text) return null;
    return (
        <div className="flex flex-col items-start gap-0.5">
            <div ref={ref} className={cx('text-[var(--ui-text-muted)]', TEXT_SM, !open && 'line-clamp-3')} data-testid={testId} data-clamped={open ? 'false' : 'true'}>{text}</div>
            {(long || open) && (
                <Button
                    variant="ghost"
                    size="sm"
                    className="-ml-3 text-[var(--ui-text-muted)]"
                    aria-expanded={open}
                    onClick={() => setOpen(v => !v)}
                    data-testid={`${testId}-toggle`}
                >
                    {open ? t('compliance.fw_less', 'Less') : t('compliance.fw_more', 'More')}
                </Button>
            )}
        </div>
    );
}

/** The dashed "Own framework" card that closes the grid — a door to the custom-frameworks page. */
export function OwnFrameworkCard({ onOpen, className = '', frameworks }: { onOpen?: () => void; className?: string; frameworks?: readonly unknown[] | null }) {
    const { t } = useTranslation();
    return (
        <button
            type="button"
            onClick={onOpen}
            className={cx('rounded-[var(--ui-radius-lg)] border border-dashed border-[var(--ui-border-strong)] p-4 flex flex-col gap-2 text-left text-[var(--ui-text-muted)] transition-colors hover:bg-[var(--ui-bg-subtle)]', TEXT_MD, FOCUS_RING, className)}
            data-testid="fw-card-own"
        >
            <span className="flex items-center gap-2 text-[var(--ui-text)]"><Plus size={16} aria-hidden="true" /><span className="font-semibold">{t('compliance.fw_custom_title', 'Own framework')}</span></span>
            <span className={TEXT_SM}>{t('compliance.fw_custom_desc', 'For example a customer\'s NIS2 questionnaire or a sector code: attest checks yourself, with evidence and the same clocks.')}</span>
            <OwnFrameworkStates frameworks={frameworks} />
        </button>
    );
}

function OwnFrameworkStates({ frameworks }: { frameworks?: readonly unknown[] | null }) {
    const { t } = useTranslation();
    if (!frameworks?.length) return null;
    const entries = frameworks.filter((row): row is { id: string; name: string; status: 'active' | 'draft' } => (
        row != null && typeof row === 'object' && 'id' in row && typeof row.id === 'string'
        && 'name' in row && typeof row.name === 'string' && 'status' in row && (row.status === 'active' || row.status === 'draft')
    ));
    return <span className={cx('flex flex-col gap-1 self-stretch', TEXT_SM)} data-testid="fw-own-states">
        {entries.map(row => <span className="flex justify-between gap-2" key={row.id}>
            <span className="min-w-0 break-words">{row.name}</span>
            <span className="shrink-0">{row.status === 'active'
                ? t('compliance.custom_status_fw_active', 'Active') : t('compliance.custom_status_fw_draft', 'Draft')}</span>
        </span>)}
    </span>;
}
