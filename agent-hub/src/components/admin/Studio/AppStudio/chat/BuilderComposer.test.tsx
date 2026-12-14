import { render, screen, within } from '@testing-library/react';
import { createRef } from 'react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import BuilderComposer from './BuilderComposer';

/**
 * The work mode under the composer, in a narrow chat pane: next to the model tier pill (fixed width, no wrap) its
 * name was cut to "Change it right…" ("Meteen aanp…" in Dutch). The row now wraps, so the tier takes a line of its
 * own before the mode's name is ever cut.
 */
describe('the composer toolbar', () => {
    function open() {
        const onSend = vi.fn();
        const onTierChange = vi.fn();
        render(
            <BuilderComposer
                initialPrompt=""
                busy={false}
                composerRef={createRef<HTMLTextAreaElement>()}
                onSend={onSend}
                onStop={vi.fn()}
                modelTiers={{ fast: { modelId: 'm' } }}
                tier="auto"
                onTierChange={onTierChange}
                forcedTier={null}
                workMode="build"
                onWorkModeChange={vi.fn()}
                alwaysPlanLarge
                onAlwaysPlanLargeChange={vi.fn()}
            />,
        );
        return { onSend, onTierChange, user: userEvent.setup() };
    }

    it('keeps the draft unsent when opening the model picker and choosing another tier', async () => {
        const { onSend, user, onTierChange } = open();
        const input = screen.getByRole('textbox');
        await user.type(input, 'Add a fictional account');
        await user.click(screen.getByTestId('model-tier-trigger'));
        expect(onSend).not.toHaveBeenCalled();
        await user.click(await screen.findByTestId('model-tier-fast'));
        expect(onTierChange).toHaveBeenCalledWith('fast');
        expect(input).toHaveValue('Add a fictional account');
        expect(onSend).not.toHaveBeenCalled();
        await user.click(screen.getByRole('button', { name: 'Send' }));
        expect(onSend).toHaveBeenCalledTimes(1);
    });

    it('lets the tier wrap below the work mode instead of cutting the mode name', () => {
        open();
        const row = screen.getByTestId('builder-mode-and-tier');
        expect(row).toHaveClass('flex-wrap');
        expect(within(row).getByRole('button', { name: /Change it right away/ })).toBeInTheDocument();
        expect(within(row).getByTestId('model-tier-trigger')).toBeInTheDocument();
    });
});
