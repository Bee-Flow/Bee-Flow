/** The signed-out backdrop: the web's still honeycomb in two corners, nothing animated. */

import { render, screen } from '@testing-library/react-native';
import React from 'react';

import { ThemeProvider } from '@/core/theme/ThemeProvider';

import { AuthBackdrop, patchWidth } from './AuthBackdrop';

jest.setTimeout(30_000);

describe('AuthBackdrop', () => {
    it('mounts', async () => {
        await render(
            <ThemeProvider>
                <AuthBackdrop />
            </ThemeProvider>,
        );
        expect(screen.getByTestId('auth-backdrop')).toBeTruthy();
    });

    it('sizes a patch like the web: min(760px, 90vw) and min(520px, 70vw)', () => {
        expect(patchWidth({ maxWidth: 760, widthShare: 0.9 }, 360)).toBeCloseTo(324);
        expect(patchWidth({ maxWidth: 760, widthShare: 0.9 }, 1200)).toBe(760);
        expect(patchWidth({ maxWidth: 520, widthShare: 0.7 }, 360)).toBeCloseTo(252);
    });
});
