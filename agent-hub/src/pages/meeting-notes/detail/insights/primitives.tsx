import React from 'react';
import { formatDuration, formatSpeakerLabel } from '../../lib/format';
import useTranslation from '@/hooks/useTranslation';
import { Tooltip } from '@/ui/Tooltip';
import { cx, FOCUS_RING, TEXT_MD, TEXT_SM } from '@/ui/cx';
import type { AirtimeWindow } from './insights.types';

interface StatChipProps { label: React.ReactNode; value: React.ReactNode; hint?: string }
interface TabHeadingProps { children?: React.ReactNode; hint?: string }
interface EmptyStateProps { children?: React.ReactNode }
interface MetricRowProps {
    label: React.ReactNode;
    value: React.ReactNode;
    detail?: React.ReactNode;
    onClick?: () => void;
    title?: string;
    flagged?: boolean;
}
interface SpeakerNameProps { speakerId: string; color: string; className?: string }
interface BarRowProps {
    label: React.ReactNode;
    fraction: number;
    value: React.ReactNode;
    color?: string;
    onClick?: () => void;
    title?: string;
}
interface SparkPoint { start: number; value: number }
interface SparklineProps {
    points: SparkPoint[];
    ariaLabel: string;
    onSeek?: (seconds: number) => void;
    formatTitle?: (point: SparkPoint) => string;
}
interface StackedAirtimeProps {
    windows: AirtimeWindow[];
    colorFor: (speakerId: string) => string;
    ariaLabel: string;
    onSeek?: (seconds: number) => void;
    formatTitle?: (window: AirtimeWindow) => string;
}

/**
 * Shared building blocks for the Insights tabs, so five tabs read as one
 * system instead of five ad-hoc layouts.
 *
 * Colour rules: speaker-coded marks use the shared palette
 * (buildSpeakerColorMap/speakerColor) passed in as `color`; everything else
 * uses CSS vars. The one literal is the amber flag already used for a
 * long monologue.
 */

export const FLAG_AMBER = '#f59e0b';

/**
 * One of the three meeting-level headline numbers, as a quiet label and value with no box around it. The tooltip
 * explains the number (on hover and on keyboard focus).
 */
export function StatChip({ label, value, hint }: StatChipProps) {
    const body = (
        <button type="button" className={cx('inline-flex cursor-default items-baseline gap-2 rounded-[var(--ui-radius-sm)]', FOCUS_RING)}>
            <span className={cx('text-[var(--ui-text-muted)]', TEXT_SM)}>{label}</span>
            <span className={cx('font-semibold tabular-nums text-[var(--ui-text)]', TEXT_MD)}>{value}</span>
        </button>
    );
    return hint ? <Tooltip content={hint} side="bottom">{body}</Tooltip> : body;
}

/** Section title inside a tab. */
export function TabHeading({ children, hint }: TabHeadingProps) {
    return (
        <h3
            className="text-xs font-semibold text-[var(--text-primary)]"
            title={hint}
        >
            {children}
        </h3>
    );
}

/** What a tab shows when it has nothing to show — never a bare heading. */
export function EmptyState({ children }: EmptyStateProps) {
    return (
        <p className="text-xs italic text-[var(--text-muted)]">{children}</p>
    );
}

/** label → value line. `onClick` turns the value into a seek button. */
export function MetricRow({ label, value, detail, onClick, title, flagged = false }: MetricRowProps) {
    const valueNode = (
        <span
            className="tabular-nums font-medium"
            style={{ color: flagged ? FLAG_AMBER : 'var(--text-primary)' }}
        >
            {value}
        </span>
    );
    return (
        <div className="flex items-baseline gap-2 text-xs">
            <span className="flex-1 min-w-0 truncate text-[var(--text-secondary)]">{label}</span>
            {detail && (
                <span className="truncate max-w-[45%] text-[var(--text-muted)]">{detail}</span>
            )}
            {onClick ? (
                <button type="button" onClick={onClick} title={title} className="hover:underline shrink-0">
                    {valueNode}
                </button>
            ) : (
                <span className="shrink-0" title={title}>{valueNode}</span>
            )}
        </div>
    );
}

/** Speaker chip: the palette dot plus a humanised name. */
function SpeakerName({ speakerId, color, className = '' }: SpeakerNameProps) {
    const { t } = useTranslation();
    return (
        <span className={`inline-flex items-center gap-1.5 min-w-0 ${className}`}>
            <span className="w-2 h-2 rounded-full shrink-0" style={{ background: color }} />
            <span className="truncate text-[var(--text-primary)]">{formatSpeakerLabel(speakerId, t)}</span>
        </span>
    );
}

/** Horizontal proportion bar — one row of a ranked list. */
export function BarRow({ label, fraction, value, color = 'var(--accent-primary)', onClick, title }: BarRowProps) {
    const pct = Math.max(1, Math.round((Number(fraction) || 0) * 100));
    const body = (
        <>
            <span className="w-28 shrink-0 truncate text-left">{label}</span>
            <span className="flex-1 h-2 rounded-full overflow-hidden bg-[var(--bg-tertiary)]">
                <span className="block h-full rounded-full" style={{ width: `${pct}%`, background: color }} />
            </span>
            <span className="shrink-0 tabular-nums text-right text-[var(--text-muted)]">{value}</span>
        </>
    );
    const className = 'w-full flex items-center gap-2 text-xs';
    return onClick ? (
        <button type="button" onClick={onClick} title={title} className={`${className} hover:opacity-80 transition-opacity text-[var(--text-secondary)]`}>
            {body}
        </button>
    ) : (
        <div className={className} style={{ color: 'var(--text-secondary)' }} title={title}>{body}</div>
    );
}

/**
 * Tiny bar chart over time — used for the turn-taking rhythm. Values are
 * counts; the tallest bar defines full height. Decorative by itself, so the
 * caller supplies the accessible summary via `ariaLabel`.
 */
export function Sparkline({ points, ariaLabel, onSeek, formatTitle }: SparklineProps) {
    const max = points.reduce((m: number, p: SparkPoint) => Math.max(m, p.value), 0);
    return (
        <div className="flex items-end gap-px h-8" role="img" aria-label={ariaLabel}>
            {points.map((p: SparkPoint) => {
                const h = max > 0 ? Math.max(2, Math.round((p.value / max) * 100)) : 2;
                const style = { height: `${h}%`, background: 'var(--accent-primary)', opacity: max > 0 && p.value > 0 ? 0.85 : 0.25 };
                return onSeek ? (
                    <button
                        key={p.start}
                        type="button"
                        onClick={() => onSeek(p.start)}
                        title={formatTitle ? formatTitle(p) : undefined}
                        className="flex-1 min-w-0 rounded-sm hover:opacity-100"
                        style={style}
                    />
                ) : (
                    <span key={p.start} className="flex-1 min-w-0 rounded-sm" style={style} title={formatTitle ? formatTitle(p) : undefined} />
                );
            })}
        </div>
    );
}

/**
 * Stacked share-per-window column chart: who held the floor when. Each column
 * is one time window; the stack is that window's speech split by speaker.
 */
export function StackedAirtime({ windows, colorFor, ariaLabel, onSeek, formatTitle }: StackedAirtimeProps) {
    return (
        <div className="flex items-end gap-px h-14" role="img" aria-label={ariaLabel}>
            {windows.map((w: AirtimeWindow) => (
                <button
                    key={w.start}
                    type="button"
                    onClick={onSeek ? () => onSeek(w.start) : undefined}
                    title={formatTitle ? formatTitle(w) : undefined}
                    className="flex-1 min-w-0 h-full flex flex-col justify-end rounded-sm overflow-hidden bg-[var(--bg-tertiary)]"
                >
                    {w.shares.map((s: AirtimeWindow['shares'][number]) => (
                        <span
                            key={s.speakerId}
                            className="block w-full"
                            style={{ height: `${Math.max(2, Math.round(s.share * 100))}%`, background: colorFor(s.speakerId) }}
                        />
                    ))}
                </button>
            ))}
        </div>
    );
}

/** "4:47" for a seconds value, with a dash for nothing. */
export function duration(seconds: number) {
    return Number.isFinite(seconds) && seconds > 0 ? formatDuration(seconds) : '—';
}
