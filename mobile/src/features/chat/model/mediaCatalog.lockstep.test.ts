/**
 * DIFFERENTIAL + TEXTUAL lockstep: the media option tables against the web's
 * constants/elevenLabsOptions.ts (loaded and compared value for value) and the
 * arrays written into VideoGenSettings.tsx. Images have no settings on either side.
 */

import fs from 'node:fs';

import { AGENT_HUB_SRC, loadWebModule } from '@/shared/testing/webModule';

import * as catalog from './mediaCatalog';

type Option = { label: string; value: string | number };

const web = loadWebModule<{ TTS_MODELS: Option[]; TTS_VOICES: Option[]; DEFAULT_TTS_MODEL: string; DEFAULT_TTS_VOICE: string }>(
    'constants/elevenLabsOptions.ts',
);

/** `const NAME = [ { label: 'x', value: y }, … ];` out of a component file, without its icons. */
function arrayIn(file: string, name: string): Option[] {
    const src = fs.readFileSync(`${AGENT_HUB_SRC}/components/chat/${file}`, 'utf8');
    const block = src.slice(src.indexOf(`const ${name} = [`));
    const body = block.slice(0, block.indexOf('];'));
    return [...body.matchAll(/label: '([^']+)', value: ('([^']+)'|(\d+))/g)].map((m) => ({
        label: m[1] as string,
        value: m[3] !== undefined ? m[3] : Number(m[4]),
    }));
}

/** The phone's `name` is the web's `label`. */
const asWeb = (options: readonly catalog.MediaOption[]): Option[] => options.map(({ name, value }) => ({ label: name, value }));

it('offers the web’s voices and speech models, with the same defaults', () => {
    expect(asWeb(catalog.TTS_MODELS)).toEqual(web.TTS_MODELS);
    expect(asWeb(catalog.TTS_VOICES)).toEqual(web.TTS_VOICES);
    expect(catalog.DEFAULT_TTS_MODEL).toBe(web.DEFAULT_TTS_MODEL);
    expect(catalog.DEFAULT_TTS_VOICE).toBe(web.DEFAULT_TTS_VOICE);
});

it('offers the web’s video choices', () => {
    expect(asWeb(catalog.VIDEO_MODELS)).toEqual(arrayIn('VideoGenSettings.tsx', 'VIDEO_MODELS'));
    expect(asWeb(catalog.VIDEO_ASPECT_RATIOS)).toEqual(arrayIn('VideoGenSettings.tsx', 'ASPECT_RATIOS'));
    expect(asWeb(catalog.VIDEO_DURATIONS)).toEqual(arrayIn('VideoGenSettings.tsx', 'DURATIONS'));
});

it('translates the Lyria modes with the web’s own words', () => {
    const src = fs.readFileSync(`${AGENT_HUB_SRC}/components/chat/MusicGenSettings.tsx`, 'utf8');
    for (const mode of catalog.LYRIA_MODES) expect(src).toContain(`t('${mode.i18nKey}', '${mode.name}')`);
});

it('gates each generator on the integration and key the web checks', () => {
    const src = fs.readFileSync(`${AGENT_HUB_SRC}/components/chat/InputArea/index.tsx`, 'utf8');
    const gates: Record<string, { integration: string; key: string }> = {};
    // `hasGoogleKey` → google, `hasElevenLabsKey` → elevenlabs, `hasImageGen` → imagegen.
    for (const m of src.matchAll(/externalToolsOk && orgOn\('([^']+)'\) && \(?has(\w+?)(?:Key)?\b/g)) {
        gates[m[1] as string] = { integration: m[1] as string, key: (m[2] as string).toLowerCase() };
    }
    const mine = Object.values(catalog.MEDIA_GATES).map((g) => ({ integration: g.integration, key: g.key }));
    expect(mine.sort((a, b) => a.integration.localeCompare(b.integration))).toEqual(
        Object.values(gates).sort((a, b) => a.integration.localeCompare(b.integration)),
    );
});
