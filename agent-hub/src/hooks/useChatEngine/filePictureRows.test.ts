import { describe, expect, it } from 'vitest';
import { dispatchSSEEvent } from './sse/dispatch';
import { filePictureRowsOf, pagesText, turnFilePictureRows } from './filePictureRows';

const ROW = { filename: 'Offer.pdf', action: 'pass', reason: 'pages_covered', count: 3, mentions: 3, byCategory: {}, pages: {}, pagesShown: [1, 2], pagesNotShown: 1 };

describe('file picture trust rows', () => {
    it('reads only page-picture rows, in their own shape', () => {
        expect(filePictureRowsOf([ROW, { filename: 'a.png', reason: 'image_not_checked' }, null, 'x'])).toEqual([
            { filename: 'Offer.pdf', count: 3, pagesShown: [1, 2], pagesNotShown: 1 },
        ]);
        expect(filePictureRowsOf(undefined)).toEqual([]);
    });

    it('file_pictures updates the user badge and the assistant privacy panel in the same turn', () => {
        let messages: Array<Record<string, unknown>> = [{ id: 'u1', role: 'user', content: 'look' }, { id: 'a1', role: 'assistant', content: '' }];
        const ctx = { setMessages: (fn: (m: typeof messages) => typeof messages) => { messages = fn(messages); } };
        const ids = { userMsgId: 'u1', assistantMsgId: 'a1' };
        dispatchSSEEvent(ctx as never, 'file_pictures', { rows: [ROW] } as never, ids as never);
        dispatchSSEEvent(ctx as never, 'file_pictures', { rows: [{ ...ROW, pagesShown: [3] }] } as never, ids as never);
        expect(filePictureRowsOf(messages[0]?.filePictureRows).map((r) => r.pagesShown)).toEqual([[1, 2], [3]]);
        expect(messages[1]?.filePictureRows).toBeUndefined();
        const info = messages[1]?.tokenisationInfo as { attachments: unknown[] };
        expect(filePictureRowsOf(info.attachments).map((r) => r.pagesShown)).toEqual([[1, 2], [3]]);
    });

    it('after a reload: the rows the answer stored, never those of a later turn', () => {
        const messages = [
            { role: 'user' },
            { role: 'assistant', tokenisationInfo: { attachments: [{ filename: 'a.png', reason: 'image_not_checked' }, ROW] } },
            { role: 'user' },
            { role: 'assistant', tokenisationInfo: { attachments: [{ ...ROW, filename: 'Later.pdf' }] } },
        ];
        expect(turnFilePictureRows(messages, 0).map((r) => r.filename)).toEqual(['Offer.pdf']);
        expect(turnFilePictureRows(messages, 2).map((r) => r.filename)).toEqual(['Later.pdf']);
        expect(turnFilePictureRows([{ role: 'user' }, { role: 'assistant' }], 0)).toEqual([]);
    });

    it('pages as a list or a run', () => {
        expect(pagesText([2, 1])).toBe('1, 2');
        expect(pagesText([3, 1, 2])).toBe('1–3');
        expect(pagesText([1, 3, 4])).toBe('1, 3, 4');
    });
});
