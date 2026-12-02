import { waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import keepComposerFocus from './keepComposerFocus';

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
});
