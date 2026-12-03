import { waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import keepComposerFocus, { focusOpenedChat } from './keepComposerFocus';

/** Sending the first message from the chat's home: the focus goes to the conversation's message box, not the page top. */
describe('keepComposerFocus', () => {
    afterEach(() => { document.body.innerHTML = ''; });

    it('moves the focus to the new message box once the home box is gone', async () => {
        const home = document.createElement('textarea');
        document.body.appendChild(home);
        home.focus();
        keepComposerFocus();
        home.remove();
        const composer = document.createElement('div');
        composer.setAttribute('data-chat-composer', '');
        const box = document.createElement('textarea');
        composer.appendChild(box);
        document.body.appendChild(composer);
        await waitFor(() => expect(box).toHaveFocus());
    });

    it('leaves the focus where the person put it meanwhile', async () => {
        const home = document.createElement('textarea');
        const other = document.createElement('button');
        document.body.append(home, other);
        home.focus();
        keepComposerFocus();
        other.focus();
        const composer = document.createElement('div');
        composer.setAttribute('data-chat-composer', '');
        composer.appendChild(document.createElement('textarea'));
        document.body.appendChild(composer);
        await new Promise((r) => { setTimeout(r, 120); });
        expect(other).toHaveFocus();
    });

    it('follows the box when the conversation is drawn again a moment later (the chat got its address)', async () => {
        const home = document.createElement('textarea');
        document.body.appendChild(home);
        home.focus();
        keepComposerFocus();
        home.remove();
        const first = composerBox();
        await waitFor(() => expect(first).toHaveFocus());
        first.parentElement?.remove();
        await new Promise((r) => { setTimeout(r, 50); });
        const again = composerBox();
        await waitFor(() => expect(again).toHaveFocus());
    });

    it('stops when the person presses the mouse somewhere', async () => {
        const home = document.createElement('textarea');
        document.body.appendChild(home);
        home.focus();
        keepComposerFocus();
        document.body.dispatchEvent(new Event('pointerdown', { bubbles: true }));
        home.remove();
        const box = composerBox();
        await new Promise((r) => { setTimeout(r, 80); });
        expect(box).not.toHaveFocus();
    });
});

describe('focusOpenedChat', () => {
    afterEach(() => { document.body.innerHTML = ''; });

    it('moves the focus from the sidebar row to the opened chat\'s message box once it is drawn', async () => {
        const row = document.createElement('div');
        row.tabIndex = 0;
        document.body.appendChild(row);
        row.focus();
        focusOpenedChat();
        await new Promise((r) => { setTimeout(r, 40); });
        const box = composerBox();
        await waitFor(() => expect(box).toHaveFocus());
    });

    it('leaves the focus alone when the person moved it first', async () => {
        const row = document.createElement('div');
        row.tabIndex = 0;
        const next = document.createElement('button');
        document.body.append(row, next);
        row.focus();
        focusOpenedChat();
        next.focus();
        const box = composerBox();
        await new Promise((r) => { setTimeout(r, 80); });
        expect(next).toHaveFocus();
        expect(box).not.toHaveFocus();
    });
});

function composerBox(): HTMLTextAreaElement {
    const composer = document.createElement('div');
    composer.setAttribute('data-chat-composer', '');
    const box = document.createElement('textarea');
    composer.appendChild(box);
    document.body.appendChild(composer);
    return box;
}
