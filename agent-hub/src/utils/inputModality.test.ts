import { fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { trackInputModality } from './inputModality';

let stop: (() => void) | null = null;
afterEach(() => { stop?.(); stop = null; delete document.documentElement.dataset.input; });

describe('how the person works', () => {
    it('Tab marks the page as keyboard, a pointer press as pointer, typing changes nothing', async () => {
        stop = trackInputModality();
        await userEvent.setup().keyboard('{Tab}');
        expect(document.documentElement.dataset.input).toBe('keyboard');
        fireEvent.pointerDown(document.body);
        expect(document.documentElement.dataset.input).toBe('pointer');
        await userEvent.setup().keyboard('abc');
        expect(document.documentElement.dataset.input).toBe('pointer');
    });
});
