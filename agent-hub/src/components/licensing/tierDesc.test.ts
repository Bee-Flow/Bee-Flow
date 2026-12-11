import { describe, it, expect } from 'vitest';

import { TIER_META, tierDesc, tierDescKey } from './tierMeta';

describe('tierDesc', () => {
    const t = (key: string, fallback: string) => (key === 'chat_state.tier_desc_auto' ? 'Beste keuze' : fallback);

    it('goes through the translation for a built-in tier', () => {
        expect(tierDesc(t, 'auto', TIER_META.auto)).toBe('Beste keuze');
    });

    it('keeps the English constant when the key has no translation', () => {
        expect(tierDesc(t, 'fast', TIER_META.fast)).toBe('Quick answers');
    });

    it('a custom tier keeps the text its admin wrote', () => {
        expect(tierDesc(t, 'custom:x', { desc: 'Mijn tekst' })).toBe('Mijn tekst');
    });

    it('the pro alias shares the deep thinking key', () => {
        expect(tierDescKey('pro')).toBe(tierDescKey('deep_thinking'));
    });
});

describe('the Investigate tier', () => {
    it('is named Investigate and says what it does, under the unchanged swarm key', () => {
        expect(TIER_META.swarm.label).toBe('Investigate');
        expect(TIER_META.swarm.desc).toBe('Looks things up in several places and writes an answer with sources');
        expect(tierDescKey('swarm')).toBe('chat_state.tier_desc_swarm');
    });
});
