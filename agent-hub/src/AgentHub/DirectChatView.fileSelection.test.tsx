import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { directChatViewProps, renderDirectChatView, stubEmptyFetch, type DirectChatViewProps } from '../test/directChatViewKit';
import { focusComposer } from '../components/chat/sideFile/sideFileEvents';
import type { SideFileState } from './useSideFileState';
import type { SelectedItem } from '../components/chat/sideFile/fileSelection';

/**
 * What is selected in the file beside the chat sits above the composer as chips ("Slide 3 · Title"; more than three
 * collapse), the placeholder asks what should change, a chip's × takes it out, sending clears the selection, and
 * "Ask about this" puts the cursor in the composer. The webpage selection chip stays as it was.
 */
stubEmptyFetch();

const item = (ref: string, slide: number, role = 'title'): SelectedItem => ({ ref, slide, role });

function sideFile(items: SelectedItem[]): SideFileState {
    return {
        file: { name: 'Deck.pptx', version: null }, selection: items.length ? { name: 'Deck.pptx', version: 3, items } : null,
        open: vi.fn(), close: vi.fn(), dismiss: vi.fn(), showVersion: vi.fn(), setSelection: vi.fn(), removeRefs: vi.fn(), clearSelection: vi.fn(),
        claimFocus: () => false, opener: () => null, sent: vi.fn(),
    };
}

const MESSAGES: DirectChatViewProps['messages'] = [{ id: 'u0', role: 'user', content: 'Kijk' }, { id: 'a0', role: 'assistant', content: 'Gezien.' }];

function renderView(extra: Partial<DirectChatViewProps>) {
    return renderDirectChatView({ ...directChatViewProps(MESSAGES), ...extra });
}

describe('DirectChatView: a selection in the file beside the chat', () => {
    it('shows one chip per object, asks what should change, and a chip’s × takes it out', async () => {
        const state = sideFile([item('s3/2', 3), item('s4/bg', 4, 'slide')]);
        renderView({ sideFile: state });
        const chips = screen.getAllByText(/^Slide \d/);
        expect(chips.map((c) => c.textContent)).toEqual(['Slide 3 · Title', 'Slide 4']);
        expect(screen.getByPlaceholderText('What do you want to know or change about this?')).toBeInTheDocument();
        await userEvent.setup().click(screen.getByRole('button', { name: 'Remove Slide 4' }));
        expect(state.removeRefs).toHaveBeenCalledWith(['s4/bg']);
    });

    it('a chip of cells on a sheet whose name has a space, or of a quote, is removed by its whole ref', async () => {
        const state = sideFile([{ ref: "'Q1 2026'!B2:D9", slide: 0, role: 'cells' }, { ref: 'page:2/quote:Payment within 30 days', slide: 2, role: 'quote', quote: 'Payment within 30 days' }]);
        renderView({ sideFile: state });
        expect(screen.getByText('Q1 2026 · B2:D9')).toBeInTheDocument();
        const user = userEvent.setup();
        await user.click(screen.getByRole('button', { name: 'Remove Q1 2026 · B2:D9' }));
        expect(state.removeRefs).toHaveBeenLastCalledWith(["'Q1 2026'!B2:D9"]);
        await user.click(screen.getByRole('button', { name: 'Remove “Payment within 30…”' }));
        expect(state.removeRefs).toHaveBeenLastCalledWith(['page:2/quote:Payment within 30 days']);
    });

    it('collapses more than three into one chip', () => {
        renderView({ sideFile: sideFile([item('s2/2', 2), item('s3/2', 3), item('s3/4', 3, 'picture'), item('s4/2', 4)]) });
        expect(screen.getByText('4 items on slides 2–4')).toBeInTheDocument();
    });

    it('sending clears the selection; the message goes as typed', async () => {
        const state = sideFile([item('s3/2', 3)]);
        const sendMessage = vi.fn();
        renderView({ sideFile: state, chatInput: 'Make it yellow', sendMessage });
        await userEvent.setup().click(screen.getByTestId('send-message-button'));
        expect(sendMessage).toHaveBeenCalledWith('Make it yellow', []);
        expect(state.clearSelection).toHaveBeenCalled();
    });

    it('"Ask about this" moves the cursor to the composer with what was typed', async () => {
        const setChatInput = vi.fn();
        renderView({ sideFile: sideFile([item('s3/2', 3)]), chatInput: 'Make ', setChatInput });
        focusComposer('i');
        await vi.waitFor(() => expect(setChatInput).toHaveBeenCalledWith('Make i'));
    });

    it('no selection: no chips and the usual placeholder; the webpage chip is unchanged', () => {
        renderView({
            sideFile: sideFile([]), sidePanelWebpageId: 'w1',
            attachedWebpageSelection: { text: 'Welcome to our shop', tagName: 'h1' } as DirectChatViewProps['attachedWebpageSelection'],
        });
        expect(screen.queryByPlaceholderText('What do you want to know or change about this?')).toBeNull();
        expect(screen.getByText('Selection from page · <h1>')).toBeInTheDocument();
        expect(screen.getByText('Welcome to our shop')).toBeInTheDocument();
        expect(screen.getByTitle('Remove selection')).toBeInTheDocument();
    });
});

describe('DirectChatView: a selection in a file not sent yet, on the chat home', () => {
    it('the home composer shows the chips, takes the cursor on "Ask about this", and sending clears the selection', async () => {
        const state = sideFile([item('s1/2', 1)]);
        const setChatInput = vi.fn();
        const sendMessage = vi.fn();
        renderDirectChatView({ ...directChatViewProps([]), sideFile: state, chatInput: 'Groter', setChatInput, sendMessage });
        expect(screen.getByText('Slide 1 · Title')).toBeInTheDocument();
        expect(screen.getByPlaceholderText('What do you want to know or change about this?')).toBeInTheDocument();
        focusComposer('!');
        await vi.waitFor(() => expect(setChatInput).toHaveBeenCalledWith('Groter!'));
        await userEvent.setup().click(screen.getByTestId('send-message-button'));
        expect(sendMessage).toHaveBeenCalledWith('Groter', []);
        expect(state.clearSelection).toHaveBeenCalled();
        expect(state.sent).toHaveBeenCalledWith([]);
    });
});
