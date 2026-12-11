import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { TranslationContext } from '@/hooks/useTranslation';
import { dictionaryTranslation } from '@/test/i18n';

/**
 * The theme cards' tooltips go through the translation: in a Dutch session a card says its look
 * in Dutch, and every shipped preset has a translated line whose English matches its own.
 */
import DesignPresetGallery from './DesignPresetGallery';
import { PRESET_ENGLISH, TRANSLATED_PRESET_IDS } from './designPresetText';
import { APP_DESIGN_PRESETS } from '../runtime/appDesignPresets';

describe('DesignPresetGallery', () => {
    it('shows the tooltip of a card in the session language', () => {
        render(
            <TranslationContext.Provider value={dictionaryTranslation({ 'studio_editor.presets.classic': 'Het vertrouwde uiterlijk.' }, 'nl')}>
                <DesignPresetGallery activePreset={null} onApply={vi.fn()} />
            </TranslationContext.Provider>,
        );
        expect(screen.getByRole('button', { name: /Classic/ })).toHaveAttribute('title', 'Het vertrouwde uiterlijk.');
    });

    it('has a translated line for every shipped preset, in step with its English', () => {
        expect([...TRANSLATED_PRESET_IDS].sort()).toEqual(APP_DESIGN_PRESETS.map((p) => p.id).sort());
        for (const preset of APP_DESIGN_PRESETS) expect(PRESET_ENGLISH[preset.id]).toBe(preset.description);
    });
});
