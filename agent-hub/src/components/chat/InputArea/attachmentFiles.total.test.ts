import { describe, expect, it, vi } from 'vitest';
import { buildAttachments, chatCanRead, MAX_TURN_ATTACHMENT_CHARS } from './attachmentFiles';

const file = (name: string, text: string, type: string): File => new File([text], name, { type });

describe('buildAttachments: the files of one message together', () => {
    it('refuses the file that would make the message too large together, and names it', async () => {
        const onOverTotal = vi.fn();
        const fits = file('a.txt', 'hello', 'text/plain');
        const tooMuch = file('b.txt', 'hello there, a little longer', 'text/plain');
        const result = await buildAttachments([fits, tooMuch], undefined, { alreadyUsed: MAX_TURN_ATTACHMENT_CHARS - 40, onOverTotal });
        expect(result.map(r => r.name)).toEqual(['a.txt']);
        expect(onOverTotal).toHaveBeenCalledExactlyOnceWith(tooMuch);
    });

    it('attaches a file the chat cannot read, but says so', async () => {
        const onUnreadable = vi.fn();
        const zip = file('archief.zip', 'PK', 'application/zip');
        const result = await buildAttachments([zip, file('notes.txt', 'n', 'text/plain')], undefined, { onUnreadable });
        expect(result).toHaveLength(2);
        expect(onUnreadable).toHaveBeenCalledExactlyOnceWith(zip);
    });
});

describe('chatCanRead', () => {
    it('knows the readers the server has, by type or by extension', () => {
        expect(chatCanRead({ name: 'plan.pdf', type: '' })).toBe(true);
        expect(chatCanRead({ name: 'notes', type: 'text/markdown' })).toBe(true);
        expect(chatCanRead({ name: 'sheet.xlsx', type: 'application/octet-stream' })).toBe(true);
        expect(chatCanRead({ name: 'mail.msg', type: 'application/vnd.ms-outlook' })).toBe(false);
        expect(chatCanRead({ name: 'old.doc', type: 'application/msword' })).toBe(false);
    });
});
