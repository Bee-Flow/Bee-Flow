/** Where one version of a chat file downloads from. */

import { versionDownloadPath } from './fileVersions';

it('downloads a chat file by its stored-file address under the name it is saved as', () => {
    expect(versionDownloadPath({ key: 'users/u1/chat/a b.docx' }, 'a (version 1).docx')).toBe(
        '/api/storage/file/users/u1/chat/a%20b.docx?name=a+%28version+1%29.docx',
    );
});

it('downloads a version of a Documents file by its document, never by the storage proxy', () => {
    expect(versionDownloadPath({ key: 'users/u1/library/d1/v3-report.docx' }, 'report.docx')).toBe('/api/studio-documents/d1/file/download?version=3');
});
