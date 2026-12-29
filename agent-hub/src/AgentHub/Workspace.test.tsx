import { createContext, StrictMode, Suspense, useContext } from 'react';
import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import Workspace from './Workspace';

describe('Workspace skip link', () => {
    it('is the first Tab stop and moves the focus to the main landmark, past the sidebar', async () => {
        const user = userEvent.setup();
        render(
            <Workspace navigation={<nav aria-label="Main navigation"><button type="button">Chats</button></nav>}>
                <h1>Projects</h1>
            </Workspace>,
        );
        await user.tab();
        expect(screen.getByRole('link', { name: 'Skip to content' })).toHaveFocus();
        await user.keyboard('{Enter}');
        expect(screen.getByRole('main')).toHaveFocus();
        expect(window.location.hash).toBe('');
    });

    it('in a chat, lands in the message box', async () => {
        const user = userEvent.setup();
        render(
            <Workspace navigation={<nav aria-label="Main navigation"><button type="button">Chats</button></nav>}>
                <p>Answer</p><textarea aria-label="Message" data-testid="chat-message-input" />
            </Workspace>,
        );
        await user.tab();
        await user.keyboard('{Enter}');
        expect(screen.getByRole('textbox', { name: 'Message' })).toHaveFocus();
    });
});

const Rights = createContext(false);

function Menu() {
    const allowed = useContext(Rights);
    return <nav>{allowed && <button>Admin</button>}</nav>;
}

function Pending(): never {
    throw new Promise<never>(() => {});
}

function workspace(org: string, allowed: boolean, pending = false) {
    return (
        <StrictMode>
            <Rights.Provider value={allowed}>
                <Suspense fallback={<p>Loading</p>}>
                    <Workspace key={org} navigation={<Menu />} overlays={<button>Search</button>}>
                        <textarea aria-label="Draft" />
                        {pending && <Pending />}
                    </Workspace>
                </Suspense>
            </Rights.Provider>
        </StrictMode>
    );
}

describe('workspace slots', () => {
    it('updates access in place, but never carries a draft across organisations', async () => {
        const user = userEvent.setup();
        const { rerender, unmount } = render(workspace('first', true));
        const draft = screen.getByRole('textbox');
        expect(screen.getByRole('button', { name: 'Admin' })).toBeVisible();
        await user.type(draft, 'First organisation');
        rerender(workspace('first', false));
        expect(screen.queryByRole('button', { name: 'Admin' })).toBeNull();
        expect(draft).toHaveFocus();
        expect(draft).toHaveValue('First organisation');
        rerender(workspace('second', false));
        expect(draft).not.toBeInTheDocument();
        expect(screen.getByRole('textbox')).toHaveValue('');
        expect(screen.getByRole('main')).toContainElement(screen.getByRole('textbox'));
        expect(screen.getByRole('button', { name: 'Search' })).toBeVisible();
        unmount();
        expect(screen.queryByRole('main')).toBeNull();
    });

    it('keeps unsaved input when a lazy screen hides and reveals the workspace', async () => {
        const user = userEvent.setup();
        const { rerender } = render(workspace('first', false));
        const draft = screen.getByRole('textbox');
        const main = screen.getByRole('main');
        const overlay = screen.getByRole('button', { name: 'Search' });
        await user.type(draft, 'Keep this draft');
        rerender(workspace('first', false, true));
        expect(screen.getByText('Loading')).toBeVisible();
        rerender(workspace('first', false));
        expect(screen.getByRole('textbox')).toBe(draft);
        expect(draft).toHaveValue('Keep this draft');
        expect(screen.getByRole('main')).toBe(main);
        expect(screen.getByRole('button', { name: 'Search' })).toBe(overlay);
        expect(screen.getByRole('navigation')).toBeVisible();
        await user.click(screen.getByRole('link'));
        expect(main).toHaveFocus();
    });
});
