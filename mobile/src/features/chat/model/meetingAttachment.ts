/**
 * A meeting's notes as a staged attachment: the Markdown is written to the
 * session's cache folder (wiped on sign-out, like a meeting's recording) and
 * read back like any picked file when the message is sent.
 */

import { File } from 'expo-file-system';

import { sessionCacheDir } from '@/core/api/sessionCache';
import { getTranscription } from '@/features/recording';

import { meetingFileName, meetingMarkdown, type MeetingFileLabels } from './meetingFile';
import type { Attachment } from './types';

/** The file is stored under the note's id, so two meetings with one title never overwrite each other. */
export async function meetingAsAttachment(id: string, labels: MeetingFileLabels): Promise<Attachment> {
    const note = await getTranscription(id);
    if (!note) throw new Error('meeting not found');
    const name = meetingFileName(note.title || labels.untitled);
    const file = new File(sessionCacheDir(), `meeting-${id}.md`);
    if (file.exists) file.delete();
    file.create({ overwrite: true, intermediates: true });
    file.write(meetingMarkdown(note, labels));
    return { name, mimeType: 'text/markdown', size: file.size, uri: file.uri };
}
