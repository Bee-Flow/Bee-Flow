import fs from 'node:fs';
import path from 'node:path';

import { canConvert, exportOf, fileDownload } from './exports';

describe('exportOf', () => {
    it('downloads each Bee Flow kind as the web does', () => {
        const of = (docType: string, kind: 'document' | 'template' | 'section' = 'document') => exportOf({ docType, kind });
        expect(['page', 'spreadsheet', 'presentation', 'invoice', 'notebook', 'file'].map((d) => of(d))).toEqual(['docx', 'xlsx', 'pptx', 'pdf', null, null]);
        expect(of('invoice', 'template')).toBeNull();
        expect(of('page', 'section')).toBeNull();
    });
});

describe('fileDownload', () => {
    it('keeps the name and adds the ending only where it is missing', () => {
        expect(fileDownload('Plan.docx', 'docx')).toEqual({ fileName: 'Plan.docx', mimeType: expect.stringContaining('wordprocessingml') });
        expect(fileDownload('Plan', 'pdf')).toEqual({ fileName: 'Plan.pdf', mimeType: 'application/pdf' });
        expect(fileDownload('photo.JPG', 'jpeg').fileName).toBe('photo.JPG');
        expect(fileDownload('', 'zip')).toEqual({ fileName: 'file.zip', mimeType: 'application/octet-stream' });
    });

    it('knows the server’s formats and their types', () => {
        const server = fs.readFileSync(path.resolve(__dirname, '../../../../../server/stores/document/libraryFileFormats.mts'), 'utf8');
        for (const format of ['docx', 'xlsx', 'pptx', 'pdf', 'png', 'jpeg', 'webp', 'gif']) {
            expect(server).toContain(`${format}: { type: '${fileDownload('x', format).mimeType}'`);
        }
        expect([canConvert('docx'), canConvert('pdf'), canConvert('xlsx')]).toEqual([true, true, false]);
    });
});
