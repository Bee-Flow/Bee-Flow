/** The tier names and subtitles the composer and the investigation card show. */

import { orderTiers, tierDescription, tierLabel } from './tiers';

describe('the Investigate tier', () => {
    it('is named Investigate, whatever label the server still ships for the key', () => {
        expect(tierLabel('swarm')).toBe('Investigate');
        expect(tierLabel('swarm', { label: 'Swarm' })).toBe('Investigate');
    });

    it('says what it does: looks things up in several places and writes an answer with sources', () => {
        expect(tierDescription('swarm')).toBe('Looks things up in several places and writes an answer with sources');
    });

    it('keeps its place after the depth tiers', () => {
        expect(orderTiers({ swarm: {}, fast: {}, deep_thinking: {}, auto: { auto: true } })).toEqual(['auto', 'fast', 'deep_thinking', 'swarm']);
    });

    it('leaves the other built-in names alone', () => {
        expect(['fast', 'thinking', 'pro', 'deep_thinking'].map((key) => tierLabel(key))).toEqual(['Fast', 'Think', 'Deep Thinking', 'Deep Thinking']);
    });
});
