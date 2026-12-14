import { ArrowDownRight, ArrowUpRight, Minus } from 'lucide-react';
import type { CSSProperties } from 'react';
import { Line, LineChart } from 'recharts';
import useTranslation from '@/hooks/useTranslation';
import AppIcon from '@/components/icons/AppIcon';
import { chartColorAt } from '../chartPalette';
import { hoverable } from '../hoverable';
import { resolveBinding } from '../resolveBinding';
import type { BindingInput } from '../resolveBinding.types';
import { useRuntime } from '../RuntimeContext';
import { useDrillOpen } from '../reportNavigation';
import { roleTextColor, spaceSteps } from '../styleResolver';
import { PRIMARY_TEXT, ROLE_COLORS } from '../styleResolver.constants';
import { ErrorText, Skeleton, useStickyBinding } from '../uiBits';
import { formatContext, useAppFormat, type FormatContext } from '../appFormat';
import { measureStatOf, MeasureStatPeriod } from './measureStat';
import { statDeltaText, statValueText } from './statFormat';
import MeasureAsOf from './MeasureAsOf';
import type { NodeProps } from './appNode.types';

/**
 * App Studio runtime — 'stat'. Spec: server/appStudio/componentSpecs.js.
 *
 * v1 tiles (label + value + caption + icon) render EXACTLY as before. v2 adds
 * an optional delta chip (up/down, coloured via ROLE_COLORS honouring
 * positiveIsGood) and a tiny recharts sparkline drawn from chartPalette — both
 * appear only when their bindings resolve to data, so v1 stats are untouched.
 *
 * Look pass — `props.look` (spec: componentSpecs.js): 'plain' (default) stamps
 * no class and no style, so stored stats render byte-identically; the other
 * looks give the tile its own surface, all derived from the theme tokens
 * (--app-primary family, --app-shadow-*, --app-radius) — no literal colors.
 */

const VALUE_SIZES: Record<string, string> = { sm: 'text-xl', md: 'text-2xl', lg: 'text-4xl' };

// Root surface per look. 'plain' is deliberately absent: the default path must
// emit no new class and no style attribute at all (identity discipline).
const STAT_LOOKS: Record<string, CSSProperties> = {
    tile: {
        background: 'var(--bg-card)',
        border: '1px solid var(--app-hairline, var(--border-default))',
        borderRadius: 'var(--app-radius, 8px)',
        padding: spaceSteps(4),
        boxShadow: 'var(--app-shadow-1)',
    },
    tinted: {
        background: 'var(--app-primary-soft)',
        borderRadius: 'var(--app-radius, 8px)',
        padding: spaceSteps(4),
    },
    accent: {
        background: 'var(--bg-card)',
        border: '1px solid var(--app-hairline, var(--border-default))',
        // After the shorthand on purpose: the left edge becomes the primary bar.
        borderLeft: '3px solid var(--app-primary)',
        borderRadius: 'var(--app-radius, 8px)',
        padding: spaceSteps(4),
        boxShadow: 'var(--app-shadow-1)',
    },
    gradient: {
        background: 'linear-gradient(135deg, color-mix(in srgb, var(--app-primary) 16%, transparent), color-mix(in srgb, var(--app-primary) 3%, transparent))',
        borderRadius: 'var(--app-radius, 8px)',
        padding: spaceSteps(4),
    },
};

/** Normalize a trend binding value to an array of finite {i, v} points. */
function toSparkData(value: unknown) {
    if (!Array.isArray(value)) return [];
    return value
        .map((entry, i) => {
            const v = entry && typeof entry === 'object' ? Number(entry.value ?? entry.y ?? entry.count) : Number(entry);
            return { i, v };
        })
        .filter((d) => Number.isFinite(d.v));
}

interface DeltaChipProps {
    delta: unknown;
    deltaFormat: string;
    positiveIsGood: boolean;
    fmt: FormatContext | null;
}

function DeltaChip({ delta, deltaFormat, positiveIsGood, fmt }: DeltaChipProps) {
    const n = Number(delta);
    const numeric = Number.isFinite(n);
    const dir = numeric ? Math.sign(n) : 0;
    const good = (dir > 0 && positiveIsGood) || (dir < 0 && !positiveIsGood);
    const color = dir === 0 ? 'var(--text-muted)' : (good ? roleTextColor('success') : roleTextColor('danger'));
    const Icon = dir > 0 ? ArrowUpRight : dir < 0 ? ArrowDownRight : Minus;
    const magnitude = numeric ? statDeltaText(Math.abs(n), fmt) : statValueText(delta, null);
    const text = deltaFormat === 'percent' && numeric ? `${magnitude}%` : magnitude;
    return (
        <span className="inline-flex items-center gap-0.5 text-xs font-medium bfa-stat__delta" style={{ color }} data-app-stat-delta="true">
            <Icon className="w-3.5 h-3.5" aria-hidden="true" />
            {text}
        </span>
    );
}

interface StatProps {
    label?: string;
    caption?: string | null;
    icon?: string | null;
    deltaFormat?: string;
    positiveIsGood?: boolean;
    captionSegments?: { text: string; tone?: string; }[];
    value?: BindingInput;
    delta?: BindingInput;
    trend?: BindingInput;
    look?: string;
    formatOptions?: unknown;
    drillTarget?: string | null;
}

export default function AppStat({ node }: NodeProps<StatProps>) {
    const { t, locale } = useTranslation();
    const { actionState, dataState, scope } = useRuntime();
    const {
        label = t('studio_apps_runtime.stat.metric', 'Metric'), caption = null, icon = null,
        deltaFormat = 'number', positiveIsGood = true,
    } = node.props || {};
    const bag = { actionState, dataState, scope };
    // Non-empty replaces `caption`; entries without usable text are skipped so
    // a half-filled inspector row cannot blank the whole line.
    const captionSegments = (Array.isArray(node.props?.captionSegments) ? node.props.captionSegments : [])
        .filter((s: { text: string; }) => s && typeof s.text === 'string' && s.text !== '');
    const resolved = resolveBinding(node.props?.value, bag);
    const { value, isLoading, error, errorCode } = useStickyBinding(resolved);
    const deltaResolved = resolveBinding(node.props?.delta, bag);
    // A measure's change against the previous period in % is a fraction (measureBinding.ts gives it a
    // percent format): the chip shows -0.125 as 12.5% down.
    const deltaIsFraction = deltaResolved.measureFormat?.style === 'percent' && Number.isFinite(Number(deltaResolved.value));
    const deltaVal = deltaIsFraction ? Number(deltaResolved.value) * 100 : deltaResolved.value;
    const { value: trendVal } = resolveBinding(node.props?.trend, bag);
    const look = node.props?.look;
    const lookStyle = STAT_LOOKS[look as string] || null; // 'plain' / unknown → identity
    // The tile's own formatOptions win; else a measure's own format (measureBinding.ts). A measure is
    // one number, or the latest period of a split by date (measureStat.tsx), in the person's language.
    const appFormat = useAppFormat();
    const measure = measureStatOf(value, resolved.measureColumns, resolved.measureFormat, appFormat?.currency);
    const options = node.props?.formatOptions ?? measure?.options;
    const fmt = formatContext(measure ? { ...(appFormat ?? {}), language: locale } : appFormat, options); // null = the legacy text (statFormat.ts)
    const shown = measure?.needsOne
        ? t('studio_measures.stat_needs_one', 'This tile shows one number: split the measure by a date, or by nothing.')
        : statValueText(measure ? measure.value : value, fmt);

    const hasDelta = deltaVal != null && deltaVal !== '';
    const sparkData = toSparkData(trendVal);
    const deltaN = Number(deltaVal);
    const deltaGood = (Math.sign(deltaN) > 0 && positiveIsGood) || (Math.sign(deltaN) < 0 && !positiveIsGood);
    const sparkColor = hasDelta && Number.isFinite(deltaN) && deltaN !== 0
        ? (deltaGood ? ROLE_COLORS.success : ROLE_COLORS.danger)
        : chartColorAt(0);

    // A tile of a report can open another screen with this screen's filters (spec: drillTarget).
    const { open, target } = useDrillOpen(node.props?.drillTarget, !!resolved.asOf);

    return (
        <div
            className={`app-stat flex items-start gap-2.5${lookStyle ? ` app-stat--${look}` : ''}${open ? ' cursor-pointer' : ''} bfa-stat__root`}
            style={lookStyle || undefined}
            {...(open ? { role: 'link', tabIndex: 0, 'data-app-drill-target': target, onClick: open, onKeyDown: (event: { key: string }) => { if (event.key === 'Enter') open(); } } : {})}
        >
            {icon ? (
                <span
                    className="inline-flex h-8 w-8 items-center justify-center rounded-md shrink-0 mt-0.5 [background:var(--app-primary-soft)] [color:var(--app-primary)] bfa-stat__icon"
                >
                    <AppIcon name={icon} className="w-4 h-4" />
                </span>
            ) : null}
            <div className="min-w-0 flex-1">
                <div className="text-xs font-medium text-[var(--text-secondary)] bfa-stat__label">{label}</div>
                {error
                    ? <ErrorText error={error} errorCode={errorCode} />
                    : isLoading
                    ? <Skeleton className="h-7 mt-1 w-[4rem]!" />
                    : (
                        <div className="flex items-baseline gap-2 min-w-0">
                            <div
                                className={`${VALUE_SIZES[node.style?.size || 'md'] || VALUE_SIZES.md} font-semibold leading-tight truncate bfa-stat__value`}
                                {...hoverable(shown)}
                                // gradient: the value carries the primary — over a
                                // soft (≤16%) wash it stays readable in both themes.
                                style={look === 'gradient' ? { color: PRIMARY_TEXT } : undefined}
                            >{shown}</div>
                            {hasDelta ? (
                                <DeltaChip delta={deltaVal} deltaFormat={deltaIsFraction ? 'percent' : deltaFormat} positiveIsGood={positiveIsGood} fmt={fmt} />
                            ) : null}
                        </div>
                    )}
                {captionSegments.length ? (
                    // Replaces `caption` (spec: captionSegments). The texts are
                    // rendered VERBATIM, back to back — the author owns spaces
                    // and separators — each span in its own tone color.
                    <div className="text-xs bfa-stat__caption" data-app-stat-caption-segments="true">
                        {captionSegments.map((s, i) => (
                            <span
                                key={i}
                                data-app-stat-caption-tone={s.tone && s.tone !== 'muted' && ROLE_COLORS[s.tone] ? s.tone : 'muted'}
                                style={{
                                    color: s.tone && s.tone !== 'muted' && ROLE_COLORS[s.tone]
                                        ? roleTextColor(s.tone)
                                        : 'var(--text-muted)',
                                }}
                            >
                                {s.text}
                            </span>
                        ))}
                    </div>
                ) : caption ? <div className="text-xs text-[var(--text-muted)] bfa-stat__caption">{caption}</div> : null}
                <MeasureStatPeriod period={measure?.period ?? null} />
                <MeasureAsOf asOf={resolved.asOf} skipped={resolved.contextSkipped} filteredBy={resolved.filteredBy} />
                {sparkData.length >= 2 ? (
                    <div className="mt-1.5 bfa-stat__trend" data-app-stat-trend="true">
                        <LineChart width={96} height={28} data={sparkData}>
                            <Line
                                type="monotone"
                                dataKey="v"
                                stroke={sparkColor}
                                strokeWidth={1.75}
                                dot={false}
                                isAnimationActive={false}
                            />
                        </LineChart>
                    </div>
                ) : null}
            </div>
        </div>
    );
}
