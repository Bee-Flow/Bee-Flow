/**
 * The Library endpoints: the folders and their placements read by allow-list,
 * every folder write to its path with the body routes/projects/
 * documentFolders.mts accepts, and the reference files with their status.
 */

import { api } from '@/core/api/client';

import {
    createDocumentFolder,
    deleteDocumentFolder,
    deleteProjectFile,
    listDocumentFolders,
    listProjectFiles,
    placeDocument,
    renameDocumentFolder,
} from './endpoints';

jest.mock('@/core/api/client', () => jest.requireActual('@/shared/testing/screenMocks').apiClient());

const get = api.get as jest.Mock;

beforeEach(() => jest.resetAllMocks());

describe('folders', () => {
    it('reads the folders and keeps only placements that name a folder', async () => {
        get.mockResolvedValueOnce({ folders: [{ id: 'f1', name: 'Contracts', createdBy: 'u1' }, { name: 'no id' }], placements: { d1: 'f1', d2: 7, d3: '' } });
        expect(await listDocumentFolders('p 1')).toEqual({ folders: [{ id: 'f1', name: 'Contracts' }], placements: { d1: 'f1' } });
        expect(get).toHaveBeenCalledWith('/api/projects/p%201/document-folders', expect.anything());
    });

    it('makes, renames, deletes a folder and places a document', async () => {
        (api.post as jest.Mock).mockResolvedValueOnce({ folder: { id: 'f2', name: 'Offers' } });
        expect(await createDocumentFolder('p1', 'Offers')).toEqual({ id: 'f2', name: 'Offers' });
        expect(api.post).toHaveBeenCalledWith('/api/projects/p1/document-folders', { name: 'Offers' });

        (api.patch as jest.Mock).mockResolvedValueOnce({ folder: { id: 'f2', name: 'Signed' } });
        expect(await renameDocumentFolder('p1', 'f2', 'Signed')).toEqual({ id: 'f2', name: 'Signed' });
        expect(api.patch).toHaveBeenCalledWith('/api/projects/p1/document-folders/f2', { name: 'Signed' });

        await deleteDocumentFolder('p1', 'f2');
        expect(api.delete).toHaveBeenCalledWith('/api/projects/p1/document-folders/f2');

        await placeDocument('p1', 'd1', null);
        expect(api.put).toHaveBeenCalledWith('/api/projects/p1/document-folders/placement', { documentId: 'd1', folderId: null });
    });

    it('says so when a write answers without the folder', async () => {
        (api.post as jest.Mock).mockResolvedValueOnce({});
        await expect(createDocumentFolder('p1', 'Offers')).rejects.toThrow();
    });
});

describe('reference files', () => {
    it('reads each file with its status, an unknown status as still being read', async () => {
        get.mockResolvedValueOnce({
            kbId: 'kb1',
            files: [
                { id: 'f1', name: 'Handbook.pdf', mimeType: 'application/pdf', size: 2048, status: 'ready', redacted: true, uploadedBy: 'u1', text: 'never' },
                { id: 'f2', name: 'Scan.png', status: 'weird' },
            ],
        });
        const res = await listProjectFiles('p1');
        expect(res.kbId).toBe('kb1');
        expect(res.files[0]).toEqual({ id: 'f1', name: 'Handbook.pdf', mimeType: 'application/pdf', size: 2048, status: 'ready', statusReason: null, redacted: true, uploadedBy: 'u1', createdAt: null });
        expect(res.files[1]?.status).toBe('processing');
    });

    it('deletes a file by its path', async () => {
        await deleteProjectFile('p1', 'f 1');
        expect(api.delete).toHaveBeenCalledWith('/api/projects/p1/files/f%201');
    });
});
