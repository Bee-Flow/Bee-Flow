import type { TranslateFn } from '@/hooks/useTranslation';

/**
 * What the palette says about a component that runs code the builder writes. The catalogue's
 * description of these types is written for the AI builder (tool names, JSON shapes, the frame's
 * rules) and in English; a person reads one plain sentence in their language instead.
 */
export function codePaletteDescription(type: string, t: TranslateFn): string | null {
    switch (type) {
        case 'code_component':
            return t('studio_code.palette_desc_code_component', 'A part of the screen made to measure in code, for when no ready-made component fits. Ask the builder to write one.');
        case 'react_block':
            return t('studio_code.palette_desc_react_block', 'A free-form part of the screen that the builder writes for you, such as a bespoke header, a custom list or a visual. Ask the builder to change it.');
        case 'custom_block':
            return t('studio_code.palette_desc_custom_block', 'A fixed free-form part of the screen that the builder designs for you, such as a band, a card or a small diagram. Ask the builder to change it.');
        default:
            return null;
    }
}
