/**
 * The organisation theme's choices on the phone follow the web and the server: the presets the web runtime
 * still applies and names (appearance/ThemeContext.constants.ts THEME_PRESETS), in its order, and the fonts
 * the server stores (server/stores/brandingStore.js FONTS). The web's Look editor, whose accent swatches and
 * font list this used to read, left the admin dashboard (2026-12): the swatches now only have to be colours
 * the server accepts, starting with its default accent.
 */


import fs from 'node:fs';
import path from 'node:path';

import { webSourceText } from '@/shared/testing/webModule';

import { ACCENT_PRESETS, FONT_IDS, THEME_PRESET_IDS } from './theme';

const WEB = path.resolve(__dirname, '../../../../../agent-hub/src/components/appearance');
const STORE = path.resolve(__dirname, '../../../../../server/stores/brandingStore.js');
const read = (rel: string) => webSourceText(path.join(WEB, rel));

function idsOf(src: string, marker: string): string[] {
    const body = src.slice(src.indexOf(marker), src.indexOf('];', src.indexOf(marker)));
    return [...body.matchAll(/id: '([^']+)'/g)].map((m) => m[1] as string);
}

describe('the theme choices', () => {
    it('lists the web presets in the same order', () => {
        expect([...THEME_PRESET_IDS]).toEqual(idsOf(read('ThemeContext.constants.ts'), 'export const THEME_PRESETS'));
    });

    it('lists the fonts the server stores, in its order', () => {
        const src = fs.readFileSync(STORE, 'utf8');
        const set = src.slice(src.indexOf('const FONTS = new Set(['), src.indexOf(']);', src.indexOf('const FONTS = new Set([')));
        expect([...FONT_IDS]).toEqual([...set.matchAll(/'([a-z]+)'/g)].map((m) => m[1]));
    });

    it('offers accent swatches the server accepts, the default accent first', () => {
        const defaultAccent = /accent: '(#[0-9a-f]{6})'/.exec(read('ThemeContext.constants.ts'))?.[1];
        expect(ACCENT_PRESETS[0]).toBe(defaultAccent);
        for (const colour of ACCENT_PRESETS) expect(colour).toMatch(/^#[0-9a-f]{6}$/);
    });
});
