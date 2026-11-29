import React, { useState } from 'react';
import { Sun, Moon, Monitor, Lock } from 'lucide-react';
import { useTheme, THEME_PRESETS } from '../../components/appearance/ThemeContext';
import Toggle from '../../components/shared/Toggle';
import { toast } from '../../components/shared/Toast';
import { useTranslation } from '../../hooks/useTranslation';
import type { UserThemePatch } from '../../components/appearance/ThemeContext.types';
import { themeMovedMessage } from '../../components/appearance/themeMovedMessage';
import { SegmentedControl } from '@/ui/SegmentedControl';
import { Banner } from '@/ui/Banner';
import IconPackChoice from './IconPackChoice';
import PaletteChoice from './PaletteChoice';
import { prefersDarkScheme } from '@/components/theme/applyTheme';

/**
 * AppearanceSection: a member's own look. Light, Dark and System, a colour
 * theme over them (PaletteChoice, src/ui/palettes.css; 2026-11-29), and a High
 * contrast switch (FRONTEND-REDESIGN 4.4, REDESIGN-DECISIONS).
 * The organisation's branding (accent, font, roundness, its own theme for
 * whoever picks nothing) is applied on top and stays an administrator's.
 *
 *   - Hidden when the administrator switched personal themes off.
 *   - Saved per control, at once; only a failure says something.
 *   - A member who was moved off a theme that is no longer offered sees why
 *     here too, until they dismiss it (ThemeMovedNotice says it once, anywhere).
 *   - The icon pack a person uses is chosen here as well (IconPackChoice):
 *     the theme lock does not cover icons.
 */

type Mode = 'light' | 'dark' | 'system';
const MODES: readonly Mode[] = ['light', 'dark', 'system'];

export default function AppearanceSection() {
    const { t } = useTranslation();
    const theme = useTheme();
    const [busy, setBusy] = useState(false);

    if (theme.allowUserOverride === false) return <LockedAppearance preset={theme.preset} />;

    const apply = async (patch: UserThemePatch) => {
        setBusy(true);
        try {
            await theme.setUserOverride(patch);
        } catch {
            toast.error(t('ui_kit.appearance.save_failed', 'Your choice could not be saved. Try again.'));
        } finally {
            setBusy(false);
        }
    };

    const mode = (MODES as readonly string[]).includes(theme.preset) ? theme.preset as Mode : null;
    const options = [
        { id: 'light' as const, label: t('ui_kit.appearance.light', 'Light'), icon: Sun },
        { id: 'dark' as const, label: t('ui_kit.appearance.dark', 'Dark'), icon: Moon },
        { id: 'system' as const, label: t('ui_kit.appearance.system', 'System'), icon: Monitor },
    ];

    return (
        <div className="space-y-8">
            <header>
                <h2 className="text-lg font-semibold text-[var(--text-primary)]">
                    {t('settings.appearance.title', 'Appearance')}
                </h2>
                <p className="mt-1 text-sm text-[var(--text-muted)]">
                    {t('ui_kit.appearance.subtitle', 'Choose how Bee Flow looks for you. Your organisation\'s colours and logo stay as they are.')}
                </p>
            </header>

            {theme.themeMovedFrom && (
                <Banner
                    message={themeMovedMessage(t, theme.themeMovedFrom, theme.preset)}
                    onDismiss={() => { void apply({ themeNoticeSeen: true }); }}
                />
            )}

            <section className="space-y-3">
                <SectionLabel>{t('ui_kit.appearance.theme', 'Theme')}</SectionLabel>
                <SegmentedControl
                    label={t('ui_kit.appearance.theme', 'Theme')}
                    options={options}
                    value={mode ?? ('' as Mode)}
                    disabled={busy}
                    onChange={(next) => { if (next !== mode) void apply({ preset: next }); }}
                />
                <p className="text-sm text-[var(--text-muted)]">
                    {mode === 'system'
                        ? t('ui_kit.appearance.system_hint', 'Follows the light or dark setting of your device.')
                        : mode === null
                            ? t('ui_kit.appearance.organisation_hint', 'You use your organisation\'s theme. Pick one to use your own.')
                            : t('ui_kit.appearance.choice_hint', 'Saved to your account, on every device.')}
                </p>
            </section>

            <PaletteChoice value={theme.palette} mode={previewMode(theme.preset)} disabled={busy}
                unavailable={paletteUnavailable(t, mode, theme.highContrast === true)}
                onChange={(palette) => { void apply({ palette }); }} />

            <section>
                <Toggle
                    checked={theme.highContrast === true}
                    disabled={busy}
                    onChange={(on) => { void apply({ highContrast: on }); }}
                    label={t('ui_kit.appearance.high_contrast', 'High contrast')}
                    description={t('ui_kit.appearance.high_contrast_hint', 'Stronger text and borders. Easier to read in bright light or with low vision.')}
                />
            </section>

            <IconPackChoice />
        </div>
    );
}

/** The organisation locked the theme: say to what, and still offer the icon pack (the lock does not cover icons). */
function LockedAppearance({ preset }: { preset: string }) {
    const { t } = useTranslation();
    return (
        <div className="space-y-6">
            <header>
                <h2 className="text-lg font-semibold text-[var(--text-primary)]">
                    {t('settings.appearance.title', 'Appearance')}
                </h2>
            </header>
            <div className="px-4 py-3 rounded-xl flex items-start gap-3 bg-[var(--bg-secondary)] text-[var(--text-secondary)]">
                <Lock className="w-4 h-4 mt-0.5 shrink-0" />
                <p className="text-sm">
                    {t('settings.appearance.locked_prefix', 'Your organisation has locked the appearance to')} <strong>{labelForPreset(preset)}</strong>{t('settings.appearance.locked_suffix', '. Contact an administrator if you need to change it.')}
                </p>
            </div>
            <IconPackChoice />
        </div>
    );
}

/** The mode the colour previews are drawn in: the one on screen. */
function previewMode(preset: string): 'light' | 'dark' {
    if (preset === 'dark') return 'dark';
    return preset === 'system' && prefersDarkScheme() ? 'dark' : 'light';
}

/** Why a colour theme does not show right now, or null when it does. */
function paletteUnavailable(t: ReturnType<typeof useTranslation>['t'], mode: Mode | null, highContrast: boolean): string | null {
    if (highContrast) return t('ui_kit.palette.off_contrast', 'High contrast has colours of its own: the colour theme shows again once it is off.');
    if (mode === null) return t('ui_kit.palette.off_organisation', 'A colour theme shows over Light or Dark: pick one of them above.');
    return null;
}

function labelForPreset(id: string) {
    return THEME_PRESETS.find((p) => p.id === id)?.label || id;
}

function SectionLabel({ children }: { children?: React.ReactNode }) {
    return <h3 className="text-sm font-semibold text-[var(--text-primary)]">{children}</h3>;
}
