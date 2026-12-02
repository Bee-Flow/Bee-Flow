// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { plainExcerpt } from './plainExcerpt';

describe('plainExcerpt', () => {
    it.each([
        ['**Yes.** See the `terms`', 'Yes. See the terms'],
        ['## Plan - first - second', 'Plan first second'],
        ['Read [the contract](https://example.test/c) and *sign* it', 'Read the contract and sign it'],
        ['Use snake_case_names and 2 * 3 * 4', 'Use snake_case_names and 2 * 3 * 4'],
        ['Plain words stay plain.', 'Plain words stay plain.'],
    ])('%s', (markdown, words) => {
        expect(plainExcerpt(markdown)).toBe(words);
    });
});
