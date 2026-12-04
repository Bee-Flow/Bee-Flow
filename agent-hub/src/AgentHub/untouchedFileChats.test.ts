import { renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { markMadeForFile } from '../components/chat/sideFile/fileOpenHandoff';
import { useDropUntouchedFileChats } from './untouchedFileChats';

/** "Edit" in Documents makes a chat for the file: left without a word, that chat goes, as an untouched new file does. */
const intro = { role: 'assistant', content: '', fileOpen: { name: 'Brief.docx', version: 3, canEdit: true } };
const said = { role: 'user', content: 'Maak hem korter' };

function hub(drop: (id: string) => unknown, initial: { chatId: string | null; onScreen: boolean; messages: unknown[] }) {
    return renderHook((p) => useDropUntouchedFileChats({ ...p, drop }), { initialProps: initial });
}

describe('a chat made for a file', () => {
    it('left for another page or another chat without a word goes; the chat it went to stays', () => {
        const drop = vi.fn();
        markMadeForFile('e1');
        const { rerender } = hub(drop, { chatId: 'e1', onScreen: true, messages: [intro] });
        rerender({ chatId: 'e1', onScreen: false, messages: [intro] });
        expect(drop).toHaveBeenCalledWith('e1');
        markMadeForFile('e2');
        rerender({ chatId: 'e2', onScreen: true, messages: [intro] });
        rerender({ chatId: 'other', onScreen: true, messages: [said] });
        expect(drop.mock.calls).toEqual([['e1'], ['e2']]);
    });

    it('stays once its person said something in it, and any other chat is never touched', () => {
        const drop = vi.fn();
        markMadeForFile('e3');
        const { rerender } = hub(drop, { chatId: 'e3', onScreen: true, messages: [intro] });
        rerender({ chatId: 'e3', onScreen: true, messages: [intro, said] });
        rerender({ chatId: 'plain', onScreen: true, messages: [] });
        rerender({ chatId: 'gone', onScreen: false, messages: [] });
        expect(drop).not.toHaveBeenCalled();
    });

    it('the messages of the chat before it was shown do not count as words in it', () => {
        const drop = vi.fn();
        markMadeForFile('e4');
        const { rerender } = hub(drop, { chatId: 'before', onScreen: true, messages: [said] });
        rerender({ chatId: 'e4', onScreen: true, messages: [said] });
        rerender({ chatId: 'e4', onScreen: true, messages: [intro] });
        rerender({ chatId: 'e4', onScreen: false, messages: [intro] });
        expect(drop).toHaveBeenCalledWith('e4');
    });
});
