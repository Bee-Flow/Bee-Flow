import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MAIN_ID, SkipLink } from './SkipLink';

describe('ui/SkipLink', () => {
    it('is the first Tab stop and moves the focus to the main landmark, past the sidebar', async () => {
        const user = userEvent.setup();
        render(
            <>
                <SkipLink />
                <nav aria-label="Main navigation"><button type="button">Chats</button></nav>
                <main id={MAIN_ID} tabIndex={-1}><h1>Projects</h1></main>
            </>,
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
            <>
                <SkipLink />
                <nav aria-label="Main navigation"><button type="button">Chats</button></nav>
                <main id={MAIN_ID} tabIndex={-1}><p>Answer</p><textarea aria-label="Message" data-testid="chat-message-input" /></main>
            </>,
        );
        await user.tab();
        await user.keyboard('{Enter}');
        expect(screen.getByRole('textbox', { name: 'Message' })).toHaveFocus();
    });
});
