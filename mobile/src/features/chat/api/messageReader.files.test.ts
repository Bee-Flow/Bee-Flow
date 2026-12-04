/** What a stored chat message says about its files: versions on a card, the storage key of an upload, a restore. */

import { readMessage } from './messageReader';

it('keeps the version a file card names, and what it was made from', () => {
    const message = readMessage({
        id: 'm1',
        role: 'assistant',
        content: 'Done',
        files: [{
            name: 'q.pdf',
            url: '/api/storage/file/users%2Fu1%2Fq.pdf',
            builtVersion: 'abc',
            source: 'office_edit',
            officeOf: { name: 'q.pdf', version: 2, storageKey: 'users/u1/q.pdf', line: 'q.xlsx', derivedFrom: { name: 'q.xlsx', version: 1 }, library: { documentId: 'd1' }, changed: ['p:1'] },
        }],
    });
    expect(message.files?.[0]).toMatchObject({
        builtVersion: 'abc',
        source: 'office_edit',
        officeOf: { name: 'q.pdf', version: 2, storageKey: 'users/u1/q.pdf', line: 'q.xlsx', derivedFrom: { name: 'q.xlsx', version: 1 }, library: { documentId: 'd1' } },
    });
});

it('drops a version number that is not a whole number from 1', () => {
    const message = readMessage({ id: 'm1', role: 'assistant', content: '', files: [{ name: 'a.docx', url: '/x', officeOf: { name: 'a.docx', version: 0 } }, { name: 'b.docx', url: '/y', officeOf: { name: 'b.docx', version: '2' } }] });
    expect(message.files?.map((f) => f.officeOf?.version)).toEqual([undefined, undefined]);
});

it('keeps where an upload is stored and reads its kind as mimeType', () => {
    const message = readMessage({ id: 'm1', role: 'user', content: '', attachments: [{ name: 'a.docx', type: 'application/msword', storageKey: 'users/u1/a.docx', url: '/api/storage/file/users%2Fu1%2Fa.docx' }] });
    expect(message.attachments?.[0]).toMatchObject({ name: 'a.docx', mimeType: 'application/msword', storageKey: 'users/u1/a.docx', url: '/api/storage/file/users%2Fu1%2Fa.docx' });
});

it('knows a row the server stored for a restore', () => {
    expect(readMessage({ id: 'm1', role: 'assistant', content: '', fileRestore: { name: 'a.docx', from: 1, version: 3 } }).fileRestore).toEqual({ from: 1 });
    expect(readMessage({ id: 'm1', role: 'assistant', content: '' }).fileRestore).toBeUndefined();
});
