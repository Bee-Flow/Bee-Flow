import { render, screen, within } from '@testing-library/react';
import { createRef } from 'react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import * as imageResize from '@/utils/imageResize';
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

    it('supports keyboard menus and a new line without sending the draft', async () => {
        const { user, onSend } = open();
        const field = screen.getByRole('textbox');
        await user.type(field, 'First line{Shift>}{Enter}{/Shift}Next line');
        expect(field).toHaveValue('First line\nNext line');
        const trigger = screen.getByRole('button', { name: 'Edit app' });
        trigger.focus();
        await user.keyboard('{ArrowDown}');
        expect(await screen.findByRole('menu')).toBeVisible();
        await user.keyboard('{End}');
        expect(screen.getByRole('menuitemcheckbox')).toHaveFocus();
        await user.keyboard('{Escape}');
        expect(screen.queryByRole('menu')).toBeNull();
        expect(trigger).toHaveFocus();
        expect(onSend).not.toHaveBeenCalled();
    });

    it('waits for consecutive screenshots before allowing Send and keeps their order', async () => {
        const { user, onSend } = open();
        let release!: () => void;
        const slow = new Promise<void>(resolve => { release = resolve; });
        const resize = vi.spyOn(imageResize, 'resizeImageForUpload').mockImplementationOnce(async () => {
            await slow;
            throw new Error('Use original image');
        }).mockRejectedValueOnce(new Error('No canvas in jsdom'));
        try {
            const field = screen.getByRole('textbox');
            await user.type(field, 'Use these screens');
            const input = screen.getByTestId('app-builder-image-input');
            const upload = (name: string) => user.upload(input, new File([name], name + '.png', { type: 'image/png' }));
            await upload('one');
            await upload('two');
            const send = screen.getByRole('button', { name: 'Send' });
            expect(screen.getByRole('status')).toHaveTextContent('Preparing images');
            expect(send).toBeDisabled();
            await user.click(field);
            await user.keyboard('{Enter}');
            expect(onSend).not.toHaveBeenCalled();
            release();
            await screen.findByAltText('two.png');
            expect(screen.getAllByRole('img').map(img => img.getAttribute('alt'))).toEqual(['one.png', 'two.png']);
            await user.click(send);
            expect(onSend).toHaveBeenCalledWith('Use these screens', ['data:image/png;base64,b25l', 'data:image/png;base64,dHdv']);
        } finally {
            release();
            resize.mockRestore();
        }
    });

    it('lets the tier wrap below the work mode instead of cutting the mode name', () => {
        open();
        const row = screen.getByTestId('builder-mode-and-tier');
        expect(row).toHaveClass('flex-wrap');
        expect(within(row).getByRole('button', { name: /Edit app/ })).toBeInTheDocument();
        expect(within(row).getByTestId('model-tier-trigger')).toBeInTheDocument();
    });
});
