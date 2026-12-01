import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import ComposerActions from './ComposerActions';

type Dictation = Parameters<typeof ComposerActions>[0]['dictation'];

const MESSAGE = 'Microphone access was blocked. Allow the microphone for this site in your browser settings, then try again.';

function renderWith(dictation: Partial<Dictation>) {
    return render(
        <ComposerActions
            shieldClaim={null} showTierSlider={false} compact={false} nothingToSend onSend={vi.fn()}
            dictation={{ supported: true, state: 'idle', seconds: 0, error: null, toggle: vi.fn(), clearError: vi.fn(), ...dictation } as Dictation}
        />,
    );
}

describe('the dictation error', () => {
    it('says in full what to do, instead of cutting the sentence off', () => {
        renderWith({ error: MESSAGE });
        const note = screen.getByTestId('dictate-error');
        expect(note).toHaveTextContent(MESSAGE);
        expect(note.className).not.toContain('truncate');
    });

    it('goes away when it is clicked', async () => {
        const clearError = vi.fn();
        renderWith({ error: MESSAGE, clearError });
        await userEvent.click(screen.getByTestId('dictate-error'));
        expect(clearError).toHaveBeenCalledTimes(1);
    });
});
