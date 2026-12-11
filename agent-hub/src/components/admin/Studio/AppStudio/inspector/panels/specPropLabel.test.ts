import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';
import EN_DEFAULTS from '@/i18n/en-defaults';
import { dictionaryTranslation } from '@/test/i18n';
import { specPropLabel } from './specPropLabel';

const require = createRequire(import.meta.url);
const { COMPONENT_SPECS } = require('../../../../../../../../server/appStudio/componentSpecs.js') as {
    COMPONENT_SPECS: Record<string, { props?: Record<string, { itemShape?: Record<string, unknown> | null }> }>;
};

/** Every property and list-item key of the catalog: what the generic inspector can label. */
function catalogKeys(): string[] {
    const keys = new Set<string>();
    for (const spec of Object.values(COMPONENT_SPECS)) {
        for (const [key, fs] of Object.entries(spec.props || {})) {
            keys.add(key);
            for (const itemKey of Object.keys(fs?.itemShape || {})) keys.add(itemKey);
        }
    }
    return [...keys];
}

describe('the names of component properties', () => {
    it('every property of the catalog has a keyed name, so it can be said in Dutch', () => {
        const missing = catalogKeys().filter((key) => !(`studio_spec_props.${key}` in (EN_DEFAULTS as Record<string, string>)));
        expect(missing).toEqual([]);
    });

    it('comes from the translation; a property the catalog gains later keeps a readable name', () => {
        const { t } = dictionaryTranslation({ 'studio_spec_props.pageSize': 'Rijen per pagina' }, 'nl');
        expect(specPropLabel('pageSize', t)).toBe('Rijen per pagina');
        expect(specPropLabel('someNewKnob', t)).toBe('Some new knob');
    });
});
