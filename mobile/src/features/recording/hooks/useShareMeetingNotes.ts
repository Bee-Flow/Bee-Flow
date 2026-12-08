/**
 * Share a meeting's notes as a Markdown FILE, not a message: a full transcript
 * pasted into a share sheet is truncated by half the apps that receive it.
 * With no share target at all, the notes go to the clipboard instead.
 */

import * as Clipboard from 'expo-clipboard';
import type { File } from 'expo-file-system';
import * as Sharing from 'expo-sharing';

import { describeError } from '@/core/api/errors';
import { sessionExportFile, shareThenDelete } from '@/core/api/sessionCache';
import { useTranslation } from '@/core/i18n';
import { useToast } from '@/shared/ui';

import { exportTranscription } from '../api/endpoints';
import type { Transcription } from '../model/types';

function writeExport(title: string, markdown: string): File {
    const safeName = (title || 'Meeting').replace(/[^\p{L}\p{N} _-]/gu, '').trim();
    // In the session's exports folder, deleted once shared (core/api/sessionCache.ts).
    const file = sessionExportFile(`${safeName || 'Meeting'}.md`);
    file.write(markdown);
    return file;
}

export function useShareMeetingNotes() {
    const t = useTranslation();
    const { toast } = useToast();
    return async (meeting: Transcription) => {
        try {
            const markdown = await exportTranscription(meeting.id, 'md');
            if (!markdown) {
                toast(t('mobile.recording.export_empty', 'Nothing to export yet'), 'error');
                return;
            }
            if (await Sharing.isAvailableAsync()) {
                await shareThenDelete(writeExport(meeting.title, markdown), (uri) =>
                    Sharing.shareAsync(uri, {
                        mimeType: 'text/markdown',
                        dialogTitle: meeting.title,
                        UTI: 'net.daringfireball.markdown',
                    }),
                );
            } else {
                await Clipboard.setStringAsync(markdown);
                toast(t('mobile.recording.export_copied', 'Copied the notes to the clipboard'), 'success');
            }
        } catch (err) {
            toast(describeError(err).message, 'error');
        }
    };
}
