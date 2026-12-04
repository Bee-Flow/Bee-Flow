import { meetingAsAttachment } from './meetingAttachment';

const mockWritten: Record<string, string> = {};
let mockNote: unknown = null;

jest.mock('expo-file-system', () => ({
    File: class {
        uri: string;
        exists = false;
        size = 42;
        constructor(dir: { uri: string }, name: string) {
            this.uri = `${dir.uri}/${name}`;
        }
        delete() {}
        create() {}
        write(text: string) {
            mockWritten[this.uri] = text;
        }
    },
}));
jest.mock('@/core/api/sessionCache', () => ({ sessionCacheDir: () => ({ uri: 'file:///cache/session' }) }));
jest.mock('@/features/recording', () => ({ getTranscription: () => Promise.resolve(mockNote) }));

const LABELS = { summary: 'Summary', actions: 'Action items', transcript: 'Transcript', untitled: 'Meeting' };

describe('meetingAsAttachment', () => {
    it('stages the notes as a Markdown file named after the meeting', async () => {
        mockNote = { title: 'Weekly sync', summary: 'We agreed.', actionItems: [], transcript: 'Hello' };
        const attachment = await meetingAsAttachment('m1', LABELS);
        expect(attachment).toEqual({ name: 'Weekly sync.md', mimeType: 'text/markdown', size: 42, uri: 'file:///cache/session/meeting-m1.md' });
        expect(mockWritten['file:///cache/session/meeting-m1.md']).toBe('# Weekly sync\n\n## Summary\n\nWe agreed.\n\n## Transcript\n\nHello');
    });

    it('says so when the note is gone', async () => {
        mockNote = null;
        await expect(meetingAsAttachment('gone', LABELS)).rejects.toThrow();
    });
});
