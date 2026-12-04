// The colour theme over Light or Dark (bring the themes back, modern, with real contrast): a member's own
// (Settings > Appearance) and the server's default (Admin > Appearance > Look) are chosen with this one control.
// Each card is a small picture of the app drawn in that theme: the preview carries the same
// data-theme and data-palette attributes as <html>, so src/ui/palettes.css paints it with the theme's
// real tokens, in the mode the person uses now. Standard is the plain, calm look.

import { Check } from 'lucide-react';
import useTranslation from '@/hooks/useTranslation';
import { cx, FOCUS_RING, TEXT_SM, TEXT_XS } from '@/ui/cx';
import { onRovingKeyDown } from '@/ui/rovingFocus';
import { PALETTES } from '@/components/theme/applyTheme';

type Palette = (typeof PALETTES)[number];
type Translate = ReturnType<typeof useTranslation>['t'];

function paletteText(t: Translate, id: Palette): { label: string; hint: string } {
    switch (id) {
        case 'honey': return { label: t('ui_kit.palette.honey', 'Honey'), hint: t('ui_kit.palette.honey_hint', 'Warm cream, dark espresso text, honey yellow.') };
        case 'fjord': return { label: t('ui_kit.palette.fjord', 'Fjord'), hint: t('ui_kit.palette.fjord_hint', 'Crisp white and a clear blue.') };
        case 'sage': return { label: t('ui_kit.palette.sage', 'Sage'), hint: t('ui_kit.palette.sage_hint', 'Soft green, easy on the eyes.') };
        case 'plum': return { label: t('ui_kit.palette.plum', 'Plum'), hint: t('ui_kit.palette.plum_hint', 'Deep violet with a bright pink accent.') };
        default: return { label: t('ui_kit.palette.standard', 'Standard'), hint: t('ui_kit.palette.standard_hint', 'Plain white, as Bee Flow comes.') };
    }
}

/** A tiny app in the theme: a rail with the accent, a card with text, a primary button. */
function Preview({ id, mode }: { id: Palette; mode: 'light' | 'dark' }) {
    return (
        <span aria-hidden="true" data-theme={mode} data-palette={id}
            className="flex h-20 w-full overflow-hidden rounded-[var(--ui-radius-md)] border border-[var(--ui-border)] bg-[var(--ui-bg-app)]">
            <span className="flex w-6 shrink-0 flex-col items-center gap-1.5 border-r border-[var(--ui-border)] bg-[var(--ui-bg-subtle)] pt-2">
                <span className="h-2.5 w-1 self-start rounded-r-full bg-[var(--ui-accent)]" />
                <span className="size-2 rounded-sm bg-[var(--ui-text-subtle)]" />
                <span className="size-2 rounded-sm bg-[var(--ui-text-subtle)]" />
            </span>
            <span className="flex min-w-0 flex-1 flex-col gap-1.5 p-2">
                <span className="flex flex-col gap-1 rounded-[3px] border border-[var(--ui-border)] bg-[var(--ui-bg-surface)] p-1.5">
                    <span className="h-1.5 w-3/4 rounded-full bg-[var(--ui-text)]" />
                    <span className="h-1 w-full rounded-full bg-[var(--ui-text-subtle)]" />
                    <span className="h-1 w-2/3 rounded-full bg-[var(--ui-text-subtle)]" />
                </span>
                <span className="mt-auto flex items-center gap-1.5">
                    <span className="h-3 w-9 rounded-full bg-[var(--ui-primary)]" />
                    <span className="size-3 rounded-full bg-[var(--ui-accent-soft)] ring-1 ring-[var(--ui-accent)]" />
                </span>
            </span>
        </span>
    );
}

export interface PaletteChoiceProps {
    value: string;
    /** The mode the person sees now, so the previews show it. */
    mode: 'light' | 'dark';
    /** Why the colour theme does not show now (High contrast, an organisation theme), or null. */
    unavailable: string | null;
    disabled: boolean;
    onChange: (palette: Palette) => void;
    /** The heading: a section of Settings (h3, the default) or of a page whose sections are h2 (the admin's Look). */
    headingLevel?: 'h2' | 'h3';
}

export default function PaletteChoice({ value, mode, unavailable, disabled, onChange, headingLevel = 'h3' }: PaletteChoiceProps) {
    const { t } = useTranslation();
    const current = ((PALETTES as readonly string[]).includes(value) ? value : 'standard') as Palette;
    const Heading = headingLevel;
    return (
        <section className="space-y-3">
            <Heading id="palette-choice-label"
                className={headingLevel === 'h2' ? 'm-0 text-[length:var(--ui-text-lg)] font-semibold leading-[var(--ui-leading-lg)] text-[var(--ui-text)]' : 'text-sm font-semibold text-[var(--text-primary)]'}>
                {t('ui_kit.palette.title', 'Colour theme')}
            </Heading>
            <div role="radiogroup" aria-labelledby="palette-choice-label" aria-disabled={disabled || undefined}
                className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5" data-testid="palette-choice">
                {PALETTES.map((id) => {
                    const { label, hint } = paletteText(t, id);
                    const checked = id === current;
                    return (
                        <button key={id} type="button" role="radio" aria-checked={checked} aria-label={label} title={hint} data-roving=""
                            tabIndex={checked ? 0 : -1} disabled={disabled}
                            onKeyDown={(e) => onRovingKeyDown(e, PALETTES, current, onChange)}
                            onClick={() => { if (!checked) onChange(id); }}
                            className={cx('flex min-w-0 flex-col gap-2 rounded-[var(--ui-radius-lg)] border p-2 text-left transition-colors disabled:cursor-not-allowed disabled:opacity-60', FOCUS_RING,
                                'bg-[var(--ui-bg-surface)]',
                                // The chosen one is told by its line and its check, on the same white as the others: a grey fill made it read as switched off.
                                checked ? 'border-[var(--ui-text)] ring-1 ring-[var(--ui-text)]' : 'border-[var(--ui-border)] hover:border-[var(--ui-border-strong)]')}>
                            <Preview id={id} mode={mode} />
                            <span className={cx('flex items-center gap-1 font-medium text-[var(--ui-text)]', TEXT_SM)}>
                                {checked && <Check aria-hidden="true" className="size-3.5" />}
                                {label}
                            </span>
                            <span className={cx('text-[var(--ui-text-muted)]', TEXT_XS)}>{hint}</span>
                        </button>
                    );
                })}
            </div>
            {unavailable && <p className="text-sm text-[var(--text-muted)]" data-testid="palette-unavailable">{unavailable}</p>}
        </section>
    );
}
