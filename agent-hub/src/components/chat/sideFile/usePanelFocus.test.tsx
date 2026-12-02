import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import useSideFileState, { type SideFileState } from '@/AgentHub/useSideFileState';
import usePanelFocus from './usePanelFocus';
import { PanelLayoutContext } from './panelLayout';
import { openFileBeside } from './sideFileEvents';
import SideFileView from './SideFileView';

/**
 * Where the focus goes around the file panel (keyboard finding of the user test): into the panel when a person opens
 * it, not when a new version opens it; back to what opened it when it closes; Alt+P between the chat and the panel;
 * kept on a version arrow at the end of the versions and in the panel when what held it goes away.
 */
function Panel({ state }: { state: SideFileState }) {
    const focus = usePanelFocus(state);
    if (!state.file) return null;
    return (
        <SideFileView name={state.file.name} versions={[1, 2]} shown={state.file.version ?? 2} isLatest={state.file.version !== 1} shownKey="k"
            preview={{ status: 'loading' }} map={null} selectable={false} selected={[]} flash={[]} onSelect={() => {}}
            onStep={(v) => state.showVersion(v === 2 ? null : v)} onRestore={() => state.showVersion(null)} restoring={false} restoreFailed={false}
            onRetry={() => {}} onClose={focus.close} onBack={focus.back} headingRef={focus.headingRef} onAsk={() => {}}
            downloadUrl="/api/storage/file/users/u1/d.pptx" hintSeen onHintSeen={() => {}} />
    );
}

function Hub({ layer = false }: { layer?: boolean }) {
    const state = useSideFileState(() => {});
    return (
        <div>
            <button type="button" onClick={() => openFileBeside({ name: 'Deck.pptx' })}>Open Deck</button>
            <div data-testid="chat-input-form"><textarea aria-label="Chat message" /></div>
            <span data-testid="selected">{state.selection ? state.selection.items.length : 0}</span>
            <button type="button" onClick={() => state.setSelection({ name: 'Deck.pptx', version: 2, items: [{ ref: 's1/2', slide: 1, role: 'title' }] })}>Select</button>
            <PanelLayoutContext.Provider value={{ layer }}><Panel state={state} /></PanelLayoutContext.Provider>
        </div>
    );
}

const heading = () => screen.getByRole('heading', { name: 'Deck.pptx' });

describe('focus around the file panel', () => {
    it('moves into the panel when a person opens it, and back to the opener when it closes', async () => {
        const user = userEvent.setup();
        render(<Hub />);
        await user.click(screen.getByRole('button', { name: 'Open Deck' }));
        await waitFor(() => expect(heading()).toHaveFocus());
        await user.click(screen.getByRole('button', { name: 'Close' }));
        await waitFor(() => expect(screen.getByRole('button', { name: 'Open Deck' })).toHaveFocus());
    });

    it('leaves the focus where the person types when a new version opens the panel by itself', async () => {
        const user = userEvent.setup();
        render(<Hub />);
        const box = screen.getByRole('textbox', { name: 'Chat message' });
        box.focus();
        act(() => { openFileBeside({ name: 'Deck.pptx', arrived: 3 }); });
        await screen.findByRole('heading', { name: 'Deck.pptx' });
        expect(box).toHaveFocus();
        await user.keyboard('a');
        expect(box).toHaveValue('a');
    });

    it('Alt+P goes from the panel to the message box and back; the panel names the key', async () => {
        const user = userEvent.setup();
        render(<Hub />);
        await user.click(screen.getByRole('button', { name: 'Open Deck' }));
        await waitFor(() => expect(heading()).toHaveFocus());
        expect(screen.getByTestId('side-file-panel')).toHaveAccessibleDescription('Alt+P moves between the chat and the file.');
        await user.keyboard('{Alt>}p{/Alt}');
        await waitFor(() => expect(screen.getByRole('textbox', { name: 'Chat message' })).toHaveFocus());
        await user.keyboard('{Alt>}p{/Alt}');
        expect(heading()).toHaveFocus();
    });

    it('keeps the focus on the arrow at the first version, and in the panel when the restore banner goes', async () => {
        const user = userEvent.setup();
        render(<Hub />);
        await user.click(screen.getByRole('button', { name: 'Open Deck' }));
        const previous = await screen.findByRole('button', { name: 'Previous version' });
        await user.click(previous);
        expect(screen.getByTestId('file-panel-version')).toHaveTextContent('Version 1 of 2');
        expect(previous).toHaveFocus();
        expect(previous).toHaveAttribute('aria-disabled', 'true');
        await user.click(previous);
        expect(previous).toHaveFocus();
        const restore = screen.getByRole('button', { name: 'Restore this version' });
        await user.click(restore);
        expect(screen.queryByTestId('file-panel-older')).toBeNull();
        await waitFor(() => expect(heading()).toHaveFocus());
    });

    it('over a narrow chat: "Back to the chat" closes the layer, keeps the selection and returns the focus', async () => {
        const user = userEvent.setup();
        render(<Hub layer />);
        await user.click(screen.getByRole('button', { name: 'Open Deck' }));
        await user.click(screen.getByRole('button', { name: 'Select' }));
        await user.click(screen.getByRole('button', { name: 'Back to the chat' }));
        expect(screen.queryByTestId('side-file-panel')).toBeNull();
        expect(screen.getByTestId('selected')).toHaveTextContent('1');
        await waitFor(() => expect(screen.getByRole('button', { name: 'Open Deck' })).toHaveFocus());
    });

    it('beside the chat there is no "Back to the chat"; Download names the version on screen', async () => {
        const user = userEvent.setup();
        render(<Hub />);
        await user.click(screen.getByRole('button', { name: 'Open Deck' }));
        expect(screen.queryByRole('button', { name: 'Back to the chat' })).toBeNull();
        expect(screen.getByRole('link', { name: 'Download version 2' })).toHaveAttribute('download', 'Deck.pptx');
        await user.click(screen.getByRole('button', { name: 'Previous version' }));
        expect(screen.getByRole('link', { name: 'Download version 1' })).toBeInTheDocument();
    });
});
