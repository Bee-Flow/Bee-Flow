/**
 * The Bee Flow catalogue's quiet figures: Stat (a label over a big number), KeyValue (label and value rows on
 * hairlines), Badge, Callout, Progress and Avatar. None of them fills a background with a colour: a tone is the text's
 * colour and a thin outline in it (./tone.ts), and an avatar without a picture is initials in a ring.
 */
import { CircleAlert, CircleCheck, Info, Minus, TrendingDown, TrendingUp, TriangleAlert, type LucideIcon } from 'lucide-react';
import { createElement, useState } from 'react';
import useTranslation from '@/hooks/useTranslation';
import MarkdownRenderer from '@/components/renderers/MarkdownRenderer';
import { cx, TEXT_MD, TEXT_SM, TEXT_XS } from '@/ui/cx';
import { toNumber } from './format';
import { a2uiIcon } from './icons';
import { useStoredFileUrl } from '@/components/chat/storedFileScope';
import { imageFrame } from '@shared/a2ui/index.mjs';
import { a2uiMedia } from './media';
import type { NodeProps } from './nodeProps';
import { evalProp, evalText, propString, useA2uiEnv, type A2uiEnv, type NodeAt } from './renderEnv';
import { TONE_OUTLINE, toneOf, toneText, type A2uiTone } from './tone';

/** The most rows a KeyValue draws. */
const MAX_PAIRS = 100;

const TREND_ICON: Readonly<Record<string, LucideIcon>> = Object.freeze({ up: TrendingUp, down: TrendingDown, flat: Minus });

/** A figure that has no value (a calculator outcome that gives no number) reads as a dash, without its unit. */
const NO_FIGURE = '—';

// A unit of one or two signs (°, %, €) sits against its number; a word (km, users) keeps a space.
const TIGHT_UNIT = /^[^\p{L}\p{N}\s]{1,2}$/u;

function TrendWord({ trend }: { trend: string }) {
    const { t } = useTranslation();
    if (trend === 'up') return <span className="sr-only">{t('chat_a2ui.trend_up', 'Up')} </span>;
    if (trend === 'down') return <span className="sr-only">{t('chat_a2ui.trend_down', 'Down')} </span>;
    if (trend === 'flat') return <span className="sr-only">{t('chat_a2ui.trend_flat', 'Unchanged')} </span>;
    return null;
}

/**
 * A label over a big figure, with an optional unit and change. The change is muted, its direction an arrow: whether
 * up is good depends on the figure (revenue or costs), which the surface does not say.
 */
export function A2uiStat({ c, at, shell }: NodeProps) {
    const env = useA2uiEnv();
    const label = evalText(env, at, c.label);
    const value = evalText(env, at, c.value);
    if (!label && !value) return null;
    const unit = evalText(env, at, c.unit);
    const delta = evalText(env, at, c.delta);
    const trend = propString(c, 'trend', '');
    const TrendIcon = Object.hasOwn(TREND_ICON, trend) ? TREND_ICON[trend] : null;
    const icon = a2uiIcon(evalProp(env, at, c.icon));
    return (
        <div {...shell.aria} data-a2ui="Stat" className={cx('flex min-w-0 flex-col gap-1', shell.className)}>
            <div className={cx(TEXT_SM, 'flex min-w-0 items-center gap-1.5 text-[var(--ui-text-muted)]')}>
                {icon && createElement(icon, { 'aria-hidden': true, className: 'size-4 shrink-0' })}
                <span className="min-w-0 break-words">{label}</span>
            </div>
            <div className={cx('flex min-w-0 flex-wrap items-baseline', TIGHT_UNIT.test(unit) ? 'gap-0' : 'gap-1')}>
                <span className="a2ui-figure min-w-0 break-words text-[1.75rem] font-semibold leading-[1.15] tracking-[-0.02em]">{value || NO_FIGURE}</span>
                {unit && value && <span className={cx(TEXT_MD, 'text-[var(--ui-text-muted)]')}>{unit}</span>}
            </div>
            {(delta || TrendIcon) && (
                <div className={cx(TEXT_SM, 'flex min-w-0 items-center gap-1 text-[var(--ui-text-muted)]')}>
                    {TrendIcon && <TrendIcon aria-hidden="true" className="size-3.5 shrink-0" />}
                    <TrendWord trend={trend} />
                    {delta && <span className="min-w-0 break-words">{delta}</span>}
                </div>
            )}
        </div>
    );
}

interface Pair { label: string; value: string }

/** KeyValue items: a literal list or a bound one, each {label, value} with dynamic parts. */
function pairsOf(env: A2uiEnv, at: NodeAt, value: unknown): Pair[] {
    const items = evalProp(env, at, value);
    if (!Array.isArray(items)) return [];
    const out: Pair[] = [];
    for (const item of items.slice(0, MAX_PAIRS)) {
        if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
        const { label, value: v } = item as Record<string, unknown>;
        const pair = { label: evalText(env, at, label), value: evalText(env, at, v) };
        if (pair.label || pair.value) out.push(pair);
    }
    return out;
}

export function A2uiKeyValue({ c, at, shell }: NodeProps) {
    const env = useA2uiEnv();
    const pairs = pairsOf(env, at, c.items);
    if (pairs.length === 0) return null;
    return (
        <dl {...shell.aria} data-a2ui="KeyValue" className={cx('m-0 flex min-w-0 flex-col divide-y divide-[var(--ui-border)]', shell.className)}>
            {pairs.map((pair, i) => (
                <div key={i} className="flex min-w-0 items-baseline justify-between gap-6 py-2 first:pt-0 last:pb-0">
                    <dt className="min-w-0 shrink-0 text-[var(--ui-text-muted)]">{pair.label}</dt>
                    <dd className="m-0 min-w-0 break-words text-right font-medium">{pair.value}</dd>
                </div>
            ))}
        </dl>
    );
}

export function A2uiBadge({ c, at, shell }: NodeProps) {
    const env = useA2uiEnv();
    const text = evalText(env, at, c.text);
    if (!text) return null;
    return (
        <span
            {...shell.aria}
            data-a2ui="Badge"
            data-tone={toneOf(c.tone)}
            className={cx(
                'inline-flex h-fit w-fit max-w-full items-center whitespace-nowrap rounded-full px-2 py-px font-medium',
                TEXT_XS, toneText(toneOf(c.tone)), TONE_OUTLINE, shell.className,
            )}
        >
            <span className="min-w-0 truncate">{text}</span>
        </span>
    );
}

const CALLOUT_ICON: Readonly<Record<A2uiTone, LucideIcon>> = Object.freeze({
    neutral: Info,
    info: Info,
    positive: CircleCheck,
    warning: TriangleAlert,
    negative: CircleAlert,
});

/** A note set apart by a thin outline in its tone; its text stays in the text colours. */
export function A2uiCallout({ c, at, shell }: NodeProps) {
    const env = useA2uiEnv();
    const text = evalText(env, at, c.text);
    const title = evalText(env, at, c.title);
    if (!text && !title) return null;
    const tone = toneOf(c.tone);
    const Icon = CALLOUT_ICON[tone];
    return (
        <div
            {...shell.aria}
            role="note"
            data-a2ui="Callout"
            data-tone={tone}
            className={cx('flex min-w-0 gap-3 rounded-[var(--ui-radius-md)] px-3.5 py-3', toneText(tone), TONE_OUTLINE, shell.className)}
        >
            <Icon aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
            <div className="flex min-w-0 flex-col gap-0.5">
                {title && <p className="m-0 font-semibold text-[var(--ui-text)]">{title}</p>}
                {text && (
                    <div className="min-w-0 break-words text-[var(--ui-text-muted)]">
                        <MarkdownRenderer content={text} />
                    </div>
                )}
            </div>
        </div>
    );
}

/** A thin bar for a share between 0 and 1, with its label and percentage above it. */
export function A2uiProgress({ c, at, shell }: NodeProps) {
    const env = useA2uiEnv();
    const { t } = useTranslation();
    const n = toNumber(evalProp(env, at, c.value));
    if (n === null) return null;
    const pct = Math.round(Math.min(1, Math.max(0, n)) * 100);
    const label = evalText(env, at, c.label);
    return (
        <div {...shell.aria} data-a2ui="Progress" className={cx('flex min-w-0 flex-col gap-1.5', shell.className)}>
            <div className={cx(TEXT_SM, 'flex min-w-0 items-baseline justify-between gap-4')}>
                <span className="min-w-0 break-words">{label}</span>
                <span aria-hidden="true" className="shrink-0 text-[var(--ui-text-muted)]">{pct}%</span>
            </div>
            <div
                role="progressbar"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={pct}
                aria-label={label || shell.aria['aria-label'] || t('chat_a2ui.progress', 'Progress')}
            >
                <svg aria-hidden="true" className="block h-1.5 w-full">
                    <rect width="100%" height="100%" rx="3" className="fill-[var(--ui-bg-selected)]" />
                    {pct > 0 && <rect data-mark="progress" width={`${pct}%`} height="100%" rx="3" className="fill-[var(--ui-text)]" />}
                </svg>
            </div>
        </div>
    );
}

/** The first letters of the first and last word of a name: 'Ada Lovelace' is 'AL'. */
function initialsOf(name: string): string {
    const words = name.trim().split(/\s+/).filter(Boolean);
    if (words.length === 0) return '';
    const first = Array.from(words[0])[0] ?? '';
    const last = words.length > 1 ? Array.from(words[words.length - 1])[0] ?? '' : '';
    return (first + last).toLocaleUpperCase();
}

/**
 * A person or organisation: their picture when it comes from this server, else their initials in a ring. A picture
 * on another host is not fetched for something this small, and a picture that fails to load gives way to the initials.
 */
export function A2uiAvatar({ c, at, shell }: NodeProps) {
    const env = useA2uiEnv();
    const scoped = useStoredFileUrl();
    const [failed, setFailed] = useState<string | null>(null);
    const name = evalText(env, at, c.name);
    const url = evalText(env, at, c.url);
    const media = a2uiMedia(scoped(url));
    const label = shell.aria['aria-label'] || name;
    if (media?.trusted && failed !== media.src) {
        const src = media.src;
        // The focal point a stored picture's address carries keeps the face inside the circle.
        const { objectPosition } = imageFrame({ url });
        const cut = objectPosition ? { objectPosition } : undefined;
        return (
            <img
                {...shell.aria} data-a2ui="Avatar" src={src} alt={label} onError={() => setFailed(src)}
                className={cx('size-10 shrink-0 rounded-full object-cover', shell.className)} style={cut}
            />
        );
    }
    if (!name) return null;
    return (
        <span
            {...shell.aria}
            role="img"
            aria-label={label}
            data-a2ui="Avatar"
            className={cx(
                'inline-flex size-10 shrink-0 select-none items-center justify-center rounded-full border border-[var(--ui-border-strong)]',
                'font-medium text-[var(--ui-text-muted)]', TEXT_SM, shell.className,
            )}
        >
            <span aria-hidden="true">{initialsOf(name)}</span>
        </span>
    );
}
