import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { withQueryClient } from '@/test/queryWrapper';
import PageToolbar, { type PageToolbarProps } from './PageToolbar';

vi.mock('@/editor/react/CollabPresence', () => ({ default: () => null }));

/**
 * Suggestions Bee left on a page (also ones from an earlier chat) show as a chip next to the save
 * state, so the reader sees them without opening the menu; the chip opens and closes the panel.
 */

function props(over: Partial<PageToolbarProps> = {}): PageToolbarProps {
    return {
        doc: { id: 'd1', name: 'Plan' } as PageToolbarProps['doc'], isPanel: false, readOnly: false, live: null,
        save: { state: 'saved', lastSavedAt: null, onRetry: vi.fn(), onResolve: vi.fn() } as unknown as PageToolbarProps['save'],
        side: null, onSide: vi.fn(), canComment: false, downloading: false,
        onLeave: vi.fn(), onRename: vi.fn(), onFind: vi.fn(), onPrint: vi.fn(), onDownload: vi.fn(), ...over,
    };
}

describe('the Suggestions chip in the editor bar', () => {
    it('shows the open count beside the save state and opens the panel', async () => {
        const p = props({ openSuggestions: 3 });
        render(withQueryClient(<PageToolbar {...p} />));
        const chip = within(screen.getByTestId('editor-bar-home')).getByTestId('document-suggestions-toggle');
        expect(chip).toHaveTextContent('Suggestions (3)');
        expect(chip).toHaveAttribute('aria-pressed', 'false');
        await userEvent.click(chip);
        expect(p.onSide).toHaveBeenCalledWith('suggestions');
    });

    it('closes the panel when it is open', async () => {
        const p = props({ openSuggestions: 1, side: 'suggestions' });
        render(withQueryClient(<PageToolbar {...p} />));
        const chip = screen.getByTestId('document-suggestions-toggle');
        expect(chip).toHaveAttribute('aria-pressed', 'true');
        await userEvent.click(chip);
        expect(p.onSide).toHaveBeenCalledWith(null);
    });

    it('is absent when there is nothing to review', () => {
        render(withQueryClient(<PageToolbar {...props({ openSuggestions: 0 })} />));
        expect(screen.queryByTestId('document-suggestions-toggle')).toBeNull();
    });
});
