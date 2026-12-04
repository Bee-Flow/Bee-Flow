import { Gauge } from 'lucide-react';
import { useId, useState } from 'react';

import type { TranslateFn } from '@/hooks/useTranslation';
import { Button } from '@/ui/Button';
import { cx, TEXT_MD, TEXT_SM, TEXT_XS } from '@/ui/cx';
import {
    AdvancedThresholdSlider, PII_SENSITIVITY_PRESETS, presetFor,
} from '@/components/privacy/PiiSensitivityPicker';
import ThresholdWarning from './ThresholdWarning';

/**
 * "How strict": the three sensitivity levels as one segmented control.
 *
 * The same presets, values and copy as the shared PiiSensitivityPicker (which
 * the personal privacy page keeps using); only the chrome is the shield's:
 * short segment names with the trade-off written once under the scale, and
 * each level's full description as its tooltip.
 *
 * The segments are native radio inputs, visually hidden inside their labels,
 * so the browser gives the group its arrow keys and one tab stop. A stored
 * value that matches no level checks no segment; the "Custom · N%" badge and
 * the open slider are then the only honest read-out.
 */

interface StrictnessCardProps {
    value: number | undefined;
    onChange: (v: number) => void;
    readOnly: boolean;
    t: TranslateFn;
}

/** Short segment names; the full ones stay the radios' accessible names. */
const SHORT: Record<string, [string, string]> = {
    strict: ['shield_look.strict_low', 'Low'],
    balanced: ['privacy.sensitivity_balanced', 'Balanced'],
    high: ['shield_look.strict_high', 'High'],
};

function Segments({ activeId, readOnly, onPick, t }: {
    activeId: string | null;
    readOnly: boolean;
    onPick: (value: number) => void;
    t: TranslateFn;
}) {
    const name = useId();
    return (
        <div
            role="radiogroup"
            aria-label={t('privacy.sensitivity_title', 'How strict should we be?')}
            className="grid grid-cols-3 gap-1 p-[3px] rounded-[var(--ui-radius-md)] bg-[var(--ui-bg-subtle)]"
        >
            {PII_SENSITIVITY_PRESETS.map((p) => {
                const on = p.id === activeId;
                const desc = t(`privacy.sensitivity_${p.id}_desc`, p.desc);
                return (
                    <label
                        key={p.id}
                        title={desc}
                        className={cx(
                            'relative flex flex-wrap items-center justify-center gap-x-1.5 gap-y-0 min-w-0 px-2.5 py-1.5 rounded-[var(--ui-radius-sm)] text-center transition-colors',
                            'has-[:focus-visible]:outline-[length:var(--ui-focus-width)] has-[:focus-visible]:outline-solid has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-[color:var(--ui-focus)]',
                            TEXT_SM,
                            on
                                ? 'bg-[var(--ui-bg-surface)] border border-[var(--ui-border)] font-semibold text-[var(--ui-text)]'
                                : 'border border-transparent font-medium text-[var(--ui-text-muted)] hover:text-[var(--ui-text)]',
                            readOnly ? 'cursor-default opacity-60' : 'cursor-pointer',
                        )}
                    >
                        <input
                            type="radio"
                            className="sr-only"
                            name={name}
                            value={p.id}
                            checked={on}
                            disabled={readOnly}
                            onChange={() => onPick(p.value)}
                            aria-label={t(`privacy.sensitivity_${p.id}`, p.label)}
                            title={desc}
                        />
                        {/* Never cut a level's name: "recommended" drops under it instead. */}
                        <span className="whitespace-nowrap">{t(...SHORT[p.id])}</span>
                        {p.badge && (
                            <span className={cx('font-medium text-[var(--success-ink)] whitespace-nowrap', TEXT_XS)}>
                                {t('privacy.sensitivity_recommended', p.badge)}
                            </span>
                        )}
                    </label>
                );
            })}
        </div>
    );
}

export default function StrictnessCard({ value, onChange, readOnly, t }: StrictnessCardProps) {
    const v = typeof value === 'number' ? value : 0.7;
    const active = presetFor(v);
    // Open from the start when the stored value is custom: hiding the only
    // control that explains the state would be worse than the raw slider.
    const [advanced, setAdvanced] = useState(active === null);

    const pick = (next: number) => {
        onChange(next);
        // A level answers the question the slider exists for, so it folds away.
        setAdvanced(false);
    };

    return (
        <div className="rounded-[var(--ui-radius-lg)] border border-[var(--ui-border)] bg-[var(--ui-bg-surface)] px-4 py-4 flex flex-col gap-3 min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
                <Gauge className="size-4 shrink-0 text-[var(--ui-text-muted)]" aria-hidden="true" />
                <h4 className={cx('m-0 font-semibold text-[var(--ui-text)]', TEXT_MD)}>
                    {t('shield_look.strict_title', 'How strict')}
                </h4>
                {active === null && (
                    <span className={cx('font-medium tabular-nums px-1.5 py-0.5 rounded-[var(--ui-radius-sm)] border border-[var(--ui-border)] bg-[var(--ui-bg-subtle)] text-[var(--ui-text-muted)]', TEXT_XS)}>
                        {t('privacy.sensitivity_custom', 'Custom')} · {Math.round(v * 100)}%
                    </span>
                )}
                <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => setAdvanced(s => !s)}
                    aria-expanded={advanced}
                    className="ml-auto"
                >
                    {advanced
                        ? t('privacy.sensitivity_advanced_hide', 'Hide the advanced setting')
                        : t('shield_look.strict_advanced_show', 'Advanced: exact percentage')}
                </Button>
            </div>

            <Segments activeId={active?.id ?? null} readOnly={readOnly} onPick={pick} t={t} />

            <div className={cx('flex justify-between gap-3 text-[var(--ui-text-subtle)]', TEXT_SM)}>
                <span>{t('shield_look.strict_scale_low', '← misses more, fewer interruptions')}</span>
                <span className="text-right">{t('shield_look.strict_scale_high', 'hides more, also ordinary words →')}</span>
            </div>

            {advanced && <AdvancedThresholdSlider value={v} onChange={onChange} disabled={readOnly} tr={t} inline />}
            <ThresholdWarning value={v} t={t} />
        </div>
    );
}
