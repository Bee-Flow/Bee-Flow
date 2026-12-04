// Shared "monitoring UI kit" of the Usage & Monitoring page: the pieces the
// Adoption drill-down and the Spend sub-tabs still share (Sparkline, TrendChip,
// Card, MetricCard, MetricGrid, AlertBanner, SectionTitle, FilterChipBar,
// ShowMore, EmptyInline). New layout goes in `./shell` (Tailwind primitives:
// SubTabs, KpiTile, DeltaPill, SegmentBar, MoreLink, Swatch).
//
// Drawn in the member GUI's dialect (ui/tokens.css, ui/cx.ts): text on the
// 12/13/14/16 scale, sentence-case labels, cards with a border and no shadow,
// kit buttons. A colour that is data (a chart slot, a status) is set through
// the element's ref or an SVG attribute, never a style object.

import { AlertTriangle, ChevronRight } from 'lucide-react';
import { Button } from '@/ui/Button';
import { cx, FOCUS_RING, FOCUS_RING_INSET, TEXT_MD, TEXT_SM, TEXT_XS } from '@/ui/cx';
import { CARD, CARD_TITLE, HEADING } from './kitClasses';
import { paint } from './shell/paint';
import { Swatch } from './shell/Swatch';
import type {
    AlertBannerProps, CardProps, EmptyInlineProps, FilterChipBarProps, MetricCardProps, MetricGridProps,
    SectionTitleProps, ShowMoreProps, SparklineProps, TrendChipProps,
} from './kit.types';

// ── Sparkline ────────────────────────────────────────────────────────────────
export const Sparkline = ({ values, color = 'var(--chart-1)', width = 60, height = 16 }: SparklineProps) => {
    if (!Array.isArray(values) || values.length < 2) return null;
    const max = Math.max(...values, 1);
    const points = values.map((v: number, i: number) => {
        const x = (i / (values.length - 1)) * (width - 2) + 1;
        const y = height - 1 - ((v / max) * (height - 2));
        return `${x.toFixed(1)},${y.toFixed(1)}`;
    }).join(' ');
    return (
        <svg width={width} height={height} className="mt-0.5 block">
            <polyline points={points} fill="none" stroke={color} strokeWidth="1.5" strokeLinejoin="round" strokeLinecap="round" />
        </svg>
    );
};

// ── TrendChip ────────────────────────────────────────────────────────────────
// Half-period delta arrow. `goodWhenDown` for higher-is-bad metrics (cost, PII);
// false for higher-is-good (sovereignty score). `display` is the formatted
// magnitude (e.g. "$3.20" or "5").
const TREND_TONE = {
    same: 'bg-[var(--ui-bg-subtle)] text-[var(--ui-text-muted)]',
    good: 'bg-[var(--ui-success-soft)] text-[var(--ui-success)]',
    bad: 'bg-[var(--ui-danger-soft)] text-[var(--ui-danger)]',
};

export const TrendChip = ({ delta, display, title, goodWhenDown = false }: TrendChipProps) => {
    if (delta == null) return null;
    const isGood = goodWhenDown ? delta < 0 : delta > 0;
    const tone = delta === 0 ? TREND_TONE.same : isGood ? TREND_TONE.good : TREND_TONE.bad;
    const arrow = delta > 0 ? '↑' : delta < 0 ? '↓' : '·';
    return (
        <span title={title} className={cx('inline-flex items-center gap-1 rounded-[var(--ui-radius-sm)] px-2 py-0.5 font-medium tabular-nums', TEXT_XS, tone)}>
            <span aria-hidden="true">{arrow}</span>{display}
        </span>
    );
};

// ── Card ─────────────────────────────────────────────────────────────────────
// Default: an edge-to-edge container (rows and tables fill it). When `title`/`right`
// is given it pads itself and renders a header row.
export const Card = ({ children, title, icon: Icon, right, pad }: CardProps) => {
    const padded = pad ?? (!!title || !!right);
    return (
        <div className={cx(CARD, 'overflow-hidden', padded && 'p-4')}>
            {(title || right) && (
                <div className="mb-3 flex items-center justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-2">
                        {Icon && <Icon aria-hidden="true" strokeWidth={1.75} className="size-4 shrink-0 text-[var(--ui-text-muted)]" />}
                        {title && <h4 className={CARD_TITLE}>{title}</h4>}
                    </div>
                    {right}
                </div>
            )}
            {children}
        </div>
    );
};

// ── MetricCard ───────────────────────────────────────────────────────────────
// One number with its name.
//   size 'sm' → horizontal, on the subtle tint, optional sparkline
//   size 'md' → vertical card, optional subtitle
//   size 'lg' → vertical card, a larger figure
export const MetricCard = ({ icon: Icon, label, value, color = 'var(--chart-1)', subtitle, spark, size = 'md', onClick }: MetricCardProps) => {
    const icon = Icon ? <Icon aria-hidden="true" strokeWidth={1.75} color={color} className="size-4 shrink-0" /> : null;
    if (size === 'sm') {
        return (
            <div onClick={onClick} className={cx('flex items-center gap-3 rounded-[var(--ui-radius-md)] bg-[var(--ui-bg-subtle)] px-3 py-2.5', onClick && 'cursor-pointer')}>
                {icon}
                <div className="min-w-0 flex-1">
                    <div className={cx('font-medium text-[var(--ui-text-muted)]', TEXT_XS)}>{label}</div>
                    <div className="text-[length:var(--ui-text-xl)] font-semibold leading-[var(--ui-leading-xl)] tabular-nums text-[var(--ui-text)]">{value}</div>
                    {Array.isArray(spark) && spark.length > 1 && <Sparkline values={spark} color={color} />}
                </div>
            </div>
        );
    }
    return (
        <div onClick={onClick} className={cx(CARD, 'flex min-w-0 flex-col gap-1.5 p-4', onClick && 'cursor-pointer')}>
            <div className="flex min-w-0 items-center gap-2">
                {icon}
                <span className={cx('truncate font-medium text-[var(--ui-text-muted)]', TEXT_SM)}>{label}</span>
            </div>
            <span className={cx('font-semibold leading-none tabular-nums text-[var(--ui-text)]', size === 'lg' ? 'text-[28px]' : 'text-[24px]')}>{value}</span>
            {subtitle && <span className={cx('text-[var(--ui-text-muted)]', TEXT_XS)}>{subtitle}</span>}
        </div>
    );
};

// ── MetricGrid ───────────────────────────────────────────────────────────────
// `cols` for a fixed N-column grid; `min` for an auto-fit minmax grid.
export const MetricGrid = ({ children, cols = 2, min, gap = 12 }: MetricGridProps) => (
    <div
        className="grid"
        ref={el => paint(el, {
            'grid-template-columns': min ? `repeat(auto-fit, minmax(${min}px, 1fr))` : `repeat(${cols}, minmax(0, 1fr))`,
            gap: `${gap}px`,
        })}
    >
        {children}
    </div>
);

// ── AlertBanner ──────────────────────────────────────────────────────────────
// One action-required notice for all tabs: the soft tone of the kit's Banner,
// no border, a title and a sentence, at most one action.
export const AlertBanner = ({ severity = 'amber', title = 'Action required', message, ctaLabel, onCta, icon: Icon = AlertTriangle }: AlertBannerProps) => {
    const red = severity === 'red';
    return (
        <div className={cx('flex flex-wrap items-center gap-3 rounded-[var(--ui-radius-lg)] px-4 py-3 sm:flex-nowrap', red ? 'bg-[var(--ui-danger-soft)]' : 'bg-[var(--ui-warning-soft)]')}>
            <Icon aria-hidden="true" strokeWidth={1.75} className={cx('size-4 shrink-0', red ? 'text-[var(--ui-danger)]' : 'text-[var(--ui-warning)]')} />
            <div className="min-w-0 flex-1">
                <div className={cx('font-semibold text-[var(--ui-text)]', TEXT_MD)}>{title}</div>
                <div className={cx('text-[var(--ui-text)]', TEXT_SM)}>{message}</div>
            </div>
            {ctaLabel && onCta && (
                <Button variant="secondary" size="sm" onClick={onCta}>
                    {ctaLabel} <ChevronRight aria-hidden="true" className="size-4" />
                </Button>
            )}
        </div>
    );
};

// ── SectionTitle ─────────────────────────────────────────────────────────────
// A section heading inside a report (16 semibold, h3 under the frame's title).
export const SectionTitle = ({ children, icon: Icon, right }: SectionTitleProps) => (
    <div className="mb-3 flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
        <div className="flex min-w-0 items-center gap-2">
            {Icon && <Icon aria-hidden="true" strokeWidth={1.75} className="size-4 shrink-0 text-[var(--ui-text-muted)]" />}
            <h3 className={HEADING}>{children}</h3>
        </div>
        {right}
    </div>
);

// ── FilterChipBar ────────────────────────────────────────────────────────────
// One chip group in the kit's FilterChip shape. Options: { value, label, icon?,
// color?, count? }. A `color` adds a coloured dot (a status); a count follows
// the label. `size` is kept for callers; the kit has one chip size.
export const FilterChipBar = ({ value, onChange, options }: FilterChipBarProps) => (
    <div className="flex flex-wrap items-center gap-1">
        {options.map(o => {
            const active = value === o.value;
            const Icon = o.icon;
            return (
                <button
                    key={String(o.value)}
                    type="button"
                    aria-pressed={active}
                    onClick={() => onChange(o.value)}
                    className={cx(
                        'inline-flex h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-full border-0 px-3 transition-colors duration-[var(--ui-motion-fast)]',
                        active
                            ? 'bg-[var(--ui-bg-selected)] font-medium text-[var(--ui-text)]'
                            : 'bg-transparent text-[var(--ui-text-muted)] hover:bg-[var(--ui-bg-hover)] hover:text-[var(--ui-text)]',
                        TEXT_SM, FOCUS_RING,
                    )}
                >
                    {o.color && <Swatch color={o.color} className="size-2 rounded-full" />}
                    {Icon && <Icon aria-hidden="true" strokeWidth={1.75} className="size-4" />}
                    {o.label}
                    {o.count != null && <span className={cx('tabular-nums text-[var(--ui-text-muted)]', TEXT_XS)}>{o.count}</span>}
                </button>
            );
        })}
    </div>
);

// ── ShowMore ─────────────────────────────────────────────────────────────────
// The footer row of a list card: the whole width is the button.
export const ShowMore = ({ remaining, onMore, label = 'Show more' }: ShowMoreProps) => (
    <button
        type="button"
        onClick={onMore}
        className={cx(
            'w-full cursor-pointer border-0 border-t border-solid border-[var(--ui-border)] bg-transparent py-2.5 font-medium text-[var(--ui-text-muted)] transition-colors',
            'hover:bg-[var(--ui-bg-hover)] hover:text-[var(--ui-text)]',
            TEXT_SM, FOCUS_RING_INSET,
        )}
    >
        {label}{remaining != null ? ` (${remaining} remaining)` : ''}
    </button>
);

// ── EmptyInline ──────────────────────────────────────────────────────────────
// Small "no data" line. `boxed` puts it on the subtle tint (a whole tab with
// nothing to show); default plain (inside an existing Card).
export const EmptyInline = ({ text, icon: Icon, boxed = false }: EmptyInlineProps) => (
    <div className={cx('flex flex-col items-center gap-2 px-4 py-6 text-center text-[var(--ui-text-muted)]', TEXT_SM, boxed && 'rounded-[var(--ui-radius-lg)] bg-[var(--ui-bg-subtle)]')}>
        {Icon && <Icon aria-hidden="true" strokeWidth={1.75} className="size-5" />}
        <span>{text}</span>
    </div>
);
