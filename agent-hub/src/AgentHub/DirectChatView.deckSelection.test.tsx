import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { directChatViewProps, renderDirectChatView, stubEmptyFetch, type DirectChatViewProps } from '../test/directChatViewKit';
import DeckOutlineEditor from '@/pages/documents/DeckOutlineEditor';
import { clearDeckSelection, deckSelectionOf, useDeckSelectionChannel } from '@/pages/documents/editor/deckSelection';
import { buildSidePanelPayload } from './sidePanelPayload';

/**
 * Text selected in a field of a presentation open beside the chat shows above the composer as the same chip a
 * file's selection gets ("Slide 1 · “Minder reistijd…”"), goes with the next message, and is gone after sending,
 * after its × and after Escape in the field.
 */
stubEmptyFetch();
afterEach(() => clearDeckSelection());

const OUTLINE = '# Thuiswerken\n\n## Voordelen\n- Minder reistijd voor iedereen\n- Meer focus\n\n## Conclusie\n- Thuiswerken werkt';
const MESSAGES: DirectChatViewProps['messages'] = [{ id: 'u0', role: 'user', content: 'Kijk' }, { id: 'a0', role: 'assistant', content: 'Gezien.' }];

function DeckBeside() {
    const onSelectText = useDeckSelectionChannel('p1', true);
    return createElement(DeckOutlineEditor, { value: OUTLINE, onSelectText });
}

function renderView(extra: Partial<DirectChatViewProps> = {}) {
    return renderDirectChatView({ ...directChatViewProps(MESSAGES), sidePanelDocumentId: 'p1', renderSidePanels: () => createElement(DeckBeside), ...extra });
}

describe('DirectChatView: text selected in a presentation beside the chat', () => {
    it('a selection in a slide field shows a chip, and the request carries slide, field and text', async () => {
        renderView();
        const user = userEvent.setup();
        await user.tripleClick(screen.getByRole('textbox', { name: 'Slide 1, point 1' }));
        expect(await screen.findByText('Slide 1 · “Minder reistijd voor…”')).toBeInTheDocument();
        expect(screen.getByPlaceholderText('What do you want to know or change about this?')).toBeInTheDocument();
        const payload = buildSidePanelPayload({ notebooksEnabled: false, showNotebook: false, sidePanelDocumentId: 'p1' });
        expect(payload.sidePanelDocument).toEqual({
            id: 'p1', slideSelection: { slide: 1, field: 'point', point: 1, text: 'Minder reistijd voor iedereen', line: 'Minder reistijd voor iedereen' },
        });
    });

    it('sending clears the selection; the message goes as typed', async () => {
        const sendMessage = vi.fn();
        renderView({ chatInput: 'maak dit korter', sendMessage });
        const user = userEvent.setup();
        await user.tripleClick(screen.getByRole('textbox', { name: 'Title of slide 2' }));
        expect(await screen.findByText('Slide 2 · “Conclusie”')).toBeInTheDocument();
        await user.click(screen.getByTestId('send-message-button'));
        expect(sendMessage).toHaveBeenCalledWith('maak dit korter', []);
        expect(deckSelectionOf('p1')).toBeNull();
        expect(screen.queryByText('Slide 2 · “Conclusie”')).toBeNull();
    });

    it('the chip’s × and Escape in the field take the selection away', async () => {
        renderView();
        const user = userEvent.setup();
        const field = screen.getByRole('textbox', { name: 'Slide 1, point 2' });
        await user.tripleClick(field);
        await user.click(await screen.findByRole('button', { name: 'Remove Slide 1 · “Meer focus”' }));
        expect(deckSelectionOf('p1')).toBeNull();
        await user.tripleClick(field);
        expect(await screen.findByText('Slide 1 · “Meer focus”')).toBeInTheDocument();
        await user.keyboard('{Escape}');
        expect(deckSelectionOf('p1')).toBeNull();
        expect(screen.queryByText('Slide 1 · “Meer focus”')).toBeNull();
    });
});
