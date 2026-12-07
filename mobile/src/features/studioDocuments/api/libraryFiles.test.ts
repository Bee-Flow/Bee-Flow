/**
 * Adding a file to the library from the phone: the name goes along as its own
 * form field, as on the web. React Native percent-encodes the file part's
 * name ("Offerte%20%C3%A9%C3%A9n.docx"), and the server titles the file with
 * that header only when no name was sent.
 */

import { uploadFile } from '@/core/api/xhrUpload';

import { uploadLibraryFile } from './libraryFiles';

jest.mock('@/core/api/client', () => jest.requireActual('@/shared/testing/screenMocks').apiClient());
jest.mock('@/core/api/xhrUpload', () => ({ uploadFile: jest.fn() }));
jest.mock('@/core/api/downloadFile', () => ({ downloadToCache: jest.fn() }));
jest.mock('@/core/api/shareFile', () => ({ shareServerFile: jest.fn() }));

beforeEach(() => jest.resetAllMocks());

describe('uploadLibraryFile', () => {
    it('sends the name the picker gave as a form field, accents and spaces as they are', async () => {
        (uploadFile as jest.Mock).mockResolvedValue({ document: { id: 'd1', name: 'Offerte één.docx' } });
        await uploadLibraryFile({ uri: 'file:///cache/a.docx', name: 'Offerte één.docx', mimeType: 'application/msword', size: 10 });
        const [target, file] = (uploadFile as jest.Mock).mock.calls[0];
        expect(target).toMatchObject({ path: '/api/studio-documents/files', field: 'file', extra: { name: 'Offerte één.docx' } });
        expect(file).toMatchObject({ name: 'Offerte één.docx' });
    });

    it('keeps the name within what the server accepts', async () => {
        (uploadFile as jest.Mock).mockResolvedValue({});
        await uploadLibraryFile({ uri: 'file:///cache/a.pdf', name: `${'a'.repeat(500)}.pdf`, mimeType: 'application/pdf', size: 10 });
        const [target] = (uploadFile as jest.Mock).mock.calls[0];
        expect(target.extra.name).toHaveLength(400);
    });
});
