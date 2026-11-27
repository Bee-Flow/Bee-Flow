/**
 * "From Meetings" in the chat's "+" menu: a meeting's notes as a Markdown file
 * the chat reads like any other attachment (same size checks, same read state,
 * listed in the source bar). Read through the note's own route, so only a note
 * the person may open can be added.
 */
import { apiJson } from '../typedRequest';

interface MeetingNote {
    title?: string;
    summary?: string;
    transcript?: string;
    fullText?: string;
    actionItems?: Array<{ text?: string; done?: boolean }>;
}

/** The headings inside the file, in the reader's language. */
export interface MeetingFileLabels {
    summary: string;
    actions: string;
    transcript: string;
    untitled: string;
}

/** A file name without characters a file system or the attachment chip would trip over. */
function fileNameOf(title: string): string {
    const clean = Array.from(title, ch => ('\\/:*?"<>|'.includes(ch) || ch < ' ' ? ' ' : ch)).join('').trim();
    return `${clean.slice(0, 120) || 'Meeting'}.md`;
}

/** The note as Markdown: title, summary, action items, transcript. */
export function meetingMarkdown(note: MeetingNote, labels: MeetingFileLabels): string {
    const parts = [`# ${note.title || labels.untitled}`];
    if (note.summary) parts.push(`## ${labels.summary}\n\n${note.summary}`);
    const actions = (note.actionItems ?? []).filter(a => typeof a?.text === 'string' && a.text);
    if (actions.length > 0) parts.push(`## ${labels.actions}\n\n${actions.map(a => `- [${a.done ? 'x' : ' '}] ${a.text}`).join('\n')}`);
    const transcript = note.transcript || note.fullText;
    if (transcript) parts.push(`## ${labels.transcript}\n\n${transcript}`);
    return parts.join('\n\n');
}

/** Fetch one meeting note and hand it back as a file for the composer. */
export async function fetchMeetingAsFile(id: string, labels: MeetingFileLabels): Promise<File> {
    const note = await apiJson<'GET /api/transcriptions/{id}', MeetingNote>('GET /api/transcriptions/{id}', { params: { id } });
    return new File([meetingMarkdown(note, labels)], fileNameOf(note.title || labels.untitled), { type: 'text/markdown' });
}
