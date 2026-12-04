import { Monitor, Moon, Sun } from 'lucide-react';
import PaletteChoice from '@/components/appearance/PaletteChoice';
import OrgSwitchRow from '@/components/admin/org/OrgSwitchRow';
import useConfirm from '@/components/shared/useConfirm';
import { toast } from '@/components/shared/Toast';
import { previewModeOf } from '@/components/theme/applyTheme';
import { useTranslation } from '@/hooks/useTranslation';
import { Banner } from '@/ui/Banner';
import { Button } from '@/ui/Button';
import { cx, TEXT_SM } from '@/ui/cx';
import { SegmentedControl } from '@/ui/SegmentedControl';
import { Skeleton } from '@/ui/Skeleton';
import { isStandardMode } from './olderLook';
import type { OlderLook, StandardMode } from './olderLook';
import { useServerLook } from './useServerLook';

/**
 * Admin → Appearance → Look: the server's default look, with the controls a member has for their own
 * (Settings → Appearance): Light / Dark / System, the colour theme, and whether people may choose their own.
 * Each control saves at once; only a failure says something, and the controls wait while a save runs.
 *
 * The themes members lost (Paper, Sepia, Glass, Glass Dark, Obsidian, High Contrast, Custom) and the custom
 * accent, font, roundness, wallpaper and glass settings cannot be set here. A server that still has them
 * keeps them (the runtime applies what is stored) and gets one notice with one way out: the standard look,
 * after a confirmation, because it replaces the older look for everyone and cannot be brought back from here.
 */

type Translate = ReturnType<typeof useTranslation>['t'];

const HEADING = 'm-0 text-[length:var(--ui-text-lg)] font-semibold leading-[var(--ui-leading-lg)] text-[var(--ui-text)]';

function modeName(t: Translate, mode: StandardMode): string {
    if (mode === 'dark') return t('ui_kit.appearance.dark', 'Dark');
    if (mode === 'system') return t('ui_kit.appearance.system', 'System');
    return t('ui_kit.appearance.light', 'Light');
}

function olderLookMessage(t: Translate, older: OlderLook): string {
    if (older.theme && older.custom) {
        return t('appearance.look_older_theme_custom', 'This server still uses the older {theme} look, with custom colours, font or wallpaper. It can no longer be edited here.', { theme: older.theme });
    }
    if (older.theme) return t('appearance.look_older_theme', 'This server still uses the older {theme} look. It can no longer be edited here.', { theme: older.theme });
    return t('appearance.look_older_custom', 'This server still uses an older look, with custom colours, font or wallpaper. It can no longer be edited here.');
}

export default function LookSettings() {
    const { t } = useTranslation();
    const look = useServerLook();
    const { confirm, confirmDialog } = useConfirm();

    if (look.loading) return <Skeleton variant="rows" count={3} />;
    if (look.failed || !look.stored) {
        return (
            <Banner tone="danger" message={t('appearance.look_load_failed', 'The look of this server could not be loaded.')}
                action={<Button variant="secondary" size="sm" onClick={() => { void look.retry(); }}>{t('appearance.look_retry', 'Try again')}</Button>} />
        );
    }

    const { stored, older, saving } = look;
    const preset = stored.preset ?? 'light';
    const mode = isStandardMode(preset) ? preset : null;
    const allow = stored.allowUserOverride !== false;

    const run = async (save: () => Promise<unknown>) => {
        try {
            await save();
        } catch {
            toast.error(t('appearance.look_save_failed', 'The change could not be saved. Try again.'));
        }
    };

    const replaceOlder = async (next: StandardMode) => {
        const ok = await confirm({
            title: t('appearance.look_replace_title', 'Replace the older look?'),
            description: t('appearance.look_replace_body', 'Everyone on this server gets {theme} as the default, with the colour theme chosen here. The older look, with its colours, font and wallpaper, cannot be brought back from here.', { theme: modeName(t, next) }),
            confirmLabel: t('appearance.look_replace_confirm', 'Replace for everyone'),
            cancelLabel: t('common.cancel', 'Cancel'),
            destructive: true,
        });
        if (ok) await run(() => look.replaceWithStandard(next));
    };

    const chooseMode = (next: StandardMode) => {
        if (next === mode && !older) return;
        if (older) void replaceOlder(next);
        else void run(() => look.patch({ preset: next }));
    };

    const options = (['light', 'dark', 'system'] as const).map((id) => ({ id, label: modeName(t, id), icon: id === 'light' ? Sun : id === 'dark' ? Moon : Monitor }));

    return (
        <div className="space-y-8" data-testid="look-settings">
            {older && (
                <Banner tone="warning" message={olderLookMessage(t, older)}
                    action={<Button variant="secondary" size="sm" disabled={saving} onClick={() => { void replaceOlder('light'); }}>{t('appearance.look_use_standard', 'Use the standard look')}</Button>} />
            )}

            <section className="space-y-3" aria-labelledby="look-default-theme">
                <h2 id="look-default-theme" className={HEADING}>{t('appearance.look_default_theme', 'Default theme')}</h2>
                <SegmentedControl label={t('appearance.look_default_theme', 'Default theme')} options={options}
                    value={mode ?? ('' as StandardMode)} disabled={saving} onChange={chooseMode} />
                <p className={cx('m-0 text-[var(--ui-text-muted)]', TEXT_SM)}>
                    {allow
                        ? t('appearance.look_default_hint', 'People see this until they choose their own.')
                        : t('appearance.look_default_hint_locked', 'Everyone sees this: people may not choose their own.')}
                </p>
            </section>

            <PaletteChoice headingLevel="h2" value={stored.palette ?? 'standard'} mode={previewModeOf(preset)} disabled={saving}
                unavailable={mode ? null : t('ui_kit.palette.off_organisation', 'A colour theme shows over Light or Dark: pick one of them above.')}
                onChange={(palette) => { void run(() => look.patch({ palette })); }} />

            <OrgSwitchRow
                checked={allow}
                disabled={saving}
                onChange={(next) => { void run(() => look.patch({ allowUserOverride: next })); }}
                label={t('appearance.look_allow_own', 'People may choose their own theme')}
                description={allow
                    ? t('appearance.look_allow_on', 'People choose Light, Dark or System in their profile menu, and a colour theme and High contrast in Settings → Appearance.')
                    : t('appearance.look_allow_off', 'Everyone sees the theme set here. What people chose before is kept, and comes back when you switch this on again.')}
                data-testid="look-allow-own"
            />

            {confirmDialog}
        </div>
    );
}
