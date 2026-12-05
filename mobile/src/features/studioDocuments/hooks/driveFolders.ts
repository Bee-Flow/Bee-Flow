/**
 * Connected folders: the person's connections, one level of a folder page by
 * page (live from the drive), and opening a file read-only (a Word,
 * PowerPoint or .xls file as the converter's PDF, anything else as it is).
 */

import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import * as Sharing from 'expo-sharing';
import { useState } from 'react';

import { describeError } from '@/core/api/errors';
import { useToast } from '@/shared/ui';

import { fetchDrivePdf, listDriveConnections, listDriveItems, shareDriveFile, type DriveItem } from '../api/driveFolders';

export function useDriveConnections() {
    return useQuery({ queryKey: ['drive-folders', 'overview'], queryFn: ({ signal }) => listDriveConnections(signal), staleTime: 30_000, retry: false });
}

export function useDriveItems(id: string, parent: string | undefined) {
    const query = useInfiniteQuery({
        queryKey: ['drive-folders', 'items', id, parent ?? null],
        initialPageParam: undefined as string | undefined,
        queryFn: ({ pageParam, signal }) => listDriveItems(id, parent, pageParam, signal),
        getNextPageParam: (last) => last.nextPage ?? undefined,
        enabled: id !== '',
        retry: false,
    });
    return { ...query, items: query.data?.pages.flatMap((p) => p.items) };
}

/** What the server's converter previews of a connected folder (drivePreview.mts PDF_PREVIEW_FORMATS). */
export const CONVERTED: ReadonlySet<string> = new Set(['docx', 'pptx', 'xls']);

export function useDriveFileOpen(id: string) {
    const { toast } = useToast();
    const [busy, setBusy] = useState(false);
    const openNow = async (item: DriveItem) => {
        if (!CONVERTED.has((item.format ?? '').toLowerCase())) return shareDriveFile(id, item);
        const rendition = await fetchDrivePdf(id, item);
        if (rendition.kind === 'unavailable') return shareDriveFile(id, item);
        if (await Sharing.isAvailableAsync()) await Sharing.shareAsync(rendition.uri, { mimeType: 'application/pdf', dialogTitle: item.name });
    };
    const open = (item: DriveItem) => {
        setBusy(true);
        openNow(item)
            .catch((error) => toast(describeError(error).message, 'error'))
            .finally(() => setBusy(false));
    };
    return { open, busy };
}
