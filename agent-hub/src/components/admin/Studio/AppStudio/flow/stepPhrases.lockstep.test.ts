import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';
import { PHRASE_PREFIX } from './phraseArgs';
import { BASE_STEP_PHRASES, allPhraseTexts, phraseEntry } from './stepPhrases';
import { DUTCH, ENGLISH } from './stepPhrases.testSupport';

const require = createRequire(import.meta.url);
const specs = require('../../../../../../../server/appStudio/componentSpecs.js') as { STEP_KINDS: string[] };

/**
 * A step kind the server ships without a phrase would read as its lower-cased label inside a
 * sentence ("go to screen"), and a phrase without a dictionary entry would read in English for a
 * Dutch author. Both fail here, the way a kind without a catalog entry fails stepCatalog.lockstep.test.js.
 */
describe('stepPhrases: every step kind has a phrase', () => {
    it('has a phrase for each server kind and for the sequence action', () => {
        for (const kind of [...specs.STEP_KINDS, 'sequence']) {
            expect(phraseEntry(kind), `no phrase for step kind "${kind}"`).toBeTruthy();
        }
    });

    it('invents no kind the server does not have', () => {
        for (const kind of Object.keys(BASE_STEP_PHRASES)) {
            expect([...specs.STEP_KINDS, 'sequence'], `phrase table has unknown kind "${kind}"`).toContain(kind);
        }
    });

    it('every wording of a kind is a key of the English and the Dutch dictionary, with the same placeholders', () => {
        const placeholders = (text: string) => (text.match(/\{\w+\}/g) ?? []).sort();
        const texts = allPhraseTexts();
        expect(Object.keys(texts).length).toBeGreaterThan(specs.STEP_KINDS.length);
        for (const [suffix, en] of Object.entries(texts)) {
            const key = `${PHRASE_PREFIX}${suffix}`;
            expect(ENGLISH[key], `${key} is not in en/studio_apps_effects.js`).toBe(en);
            expect(DUTCH[key], `${key} is not in nl/studio_apps_effects.json`).toBeTruthy();
            expect(placeholders(DUTCH[key]), `${key}: Dutch placeholders`).toEqual(placeholders(en));
        }
    });

    it('the dictionaries hold no phrase that no kind uses', () => {
        const used = new Set(Object.keys(allPhraseTexts()).map((s) => `${PHRASE_PREFIX}${s}`));
        const known = new Set([`${PHRASE_PREFIX}unknown`]);
        for (const key of Object.keys(ENGLISH).filter((k) => k.startsWith(PHRASE_PREFIX))) {
            expect(used.has(key) || known.has(key), `${key} belongs to no step kind`).toBe(true);
        }
    });

    it('both dictionaries cover the same keys', () => {
        expect(Object.keys(DUTCH).sort()).toEqual(Object.keys(ENGLISH).sort());
    });
});
