import { render, screen, within } from '@testing-library/react';
import { createRef } from 'react';
import { describe, expect, it, vi } from 'vitest';
import BuilderComposer from './BuilderComposer';

/**
 * The work mode under the composer, in a narrow chat pane: next to the model tier pill (fixed width, no wrap) its
 * name was cut to "Change it right…" ("Meteen aanp…" in Dutch). The row now wraps, so the tier takes a line of its
 * own before the mode's name is ever cut.
 */
describe('the composer toolbar', () => {
    it('lets the tier wrap below the work mode instead of cutting the mode name', () => {
        render(
            <BuilderComposer
                initialPrompt=""
                busy={false}
                composerRef={createRef<HTMLTextAreaElement>()}
                onSend={vi.fn()}
                onStop={vi.fn()}
                modelTiers={{ balanced: { model: 'm' } } as never}
                tier="balanced"
                onTierChange={vi.fn()}
                forcedTier={null}
                workMode="build"
                onWorkModeChange={vi.fn()}
                alwaysPlanLarge
                onAlwaysPlanLargeChange={vi.fn()}
            />,
        );
        const row = screen.getByTestId('builder-mode-and-tier');
        expect(row).toHaveClass('flex-wrap');
        expect(within(row).getByRole('button', { name: /Change it right away/ })).toBeInTheDocument();
        expect(within(row).getByTestId('model-tier-trigger')).toBeInTheDocument();
    });
});
