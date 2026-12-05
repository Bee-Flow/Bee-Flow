/**
 * Opening a library file on the phone. There is no PDF engine in this app, so
 * "open" hands the file to one: a PDF or a picture as it is, a Word, Excel or
 * PowerPoint file as the PDF the server's converter makes of it (the web's
 * file panel shows the same rendition). A server without a converter says so
 * in a plain sentence and the file itself goes to the share sheet, where
 * "open with" lives.
 */

import * as Sharing from 'expo-sharing';
import { useState } from 'react';

import { describeError } from '@/core/api/errors';
import { useTranslation } from '@/core/i18n';
import { useToast } from '@/shared/ui';

import { fetchPdfRendition, shareFileVersion } from '../api/libraryFiles';
import type { FileVersion, LibraryFileView } from '../api/libraryReaders';
import { fileDownload } from '../model/exports';
import { familyOfRow } from '../model/families';

/** A version's own bytes, to the share sheet. */
function shareVersion(view: LibraryFileView, version: FileVersion | null) {
    const { fileName, mimeType } = fileDownload(view.name, version?.format ?? view.file?.format ?? '');
    return shareFileVersion(view.id, fileName, mimeType, version?.version ?? null);
}

const pdfName = (name: string) => `${name.replace(/\.[a-z0-9]{2,5}$/i, '') || 'file'}.pdf`;

export function useFileOpen(view: LibraryFileView | null | undefined) {
    const t = useTranslation();
    const { toast } = useToast();
    const [busy, setBusy] = useState(false);

    const run = async (work: () => Promise<unknown>) => {
        setBusy(true);
        try {
            await work();
        } catch (error) {
            toast(describeError(error).message, 'error');
        } finally {
            setBusy(false);
        }
    };

    const openRendition = async (file: LibraryFileView, version: FileVersion) => {
        const rendition = await fetchPdfRendition(version.storageKey, pdfName(file.name));
        if (rendition.kind === 'ready') {
            if (await Sharing.isAvailableAsync()) await Sharing.shareAsync(rendition.uri, { mimeType: 'application/pdf', dialogTitle: file.name });
            return;
        }
        toast(t('mobile.studio_documents.no_preview', 'This server cannot show this file as a PDF. It opens in another app instead.'));
        await shareVersion(file, version);
    };

    /** Open a version (the newest without one). */
    const open = (version: FileVersion | null = null) => {
        if (!view) return;
        const shown = version ?? view.versions[0] ?? null;
        const family = familyOfRow({ docType: 'file', file: view.file });
        if (family === 'pdf' || family === 'image' || !shown?.storageKey) return void run(() => shareVersion(view, shown));
        return void run(() => openRendition(view, shown));
    };
    const download = (version: FileVersion | null = null) => {
        if (view) void run(() => shareVersion(view, version));
    };
    return { open, download, busy };
}
