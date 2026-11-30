import type { TranslationValue } from '@/hooks/useTranslation';
import { THEME_PRESETS } from './ThemeContext.constants';

/**
 * Why a member's theme changed, in their words: the personal theme they had
 * is no longer offered (stores/brandingStore.js moved it to the nearest of
 * Light and Dark), or the old High Contrast theme became the switch.
 */
export function themeMovedMessage(t: TranslationValue['t'], from: string, now: string): string {
    if (from === 'high-contrast') {
        return t('ui_kit.theme_moved.contrast', 'High contrast is now a switch next to Light, Dark and System. It is on for you, with Dark.');
    }
    const nowName = now === 'dark' ? t('ui_kit.appearance.dark', 'Dark') : t('ui_kit.appearance.light', 'Light');
    const fromName = THEME_PRESETS.find((p) => p.id === from)?.label ?? from;
    return t('ui_kit.theme_moved.message', 'The {theme} theme is no longer available, so Bee Flow now uses {now}.', { theme: fromName, now: nowName });
}
