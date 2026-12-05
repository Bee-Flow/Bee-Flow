/** DIFFERENTIAL lockstep: a meeting's notes as a file, against the web's own meetingMarkdown. */

import { loadWebModule } from '@/shared/testing/webModule';

import { meetingFileName, meetingMarkdown } from './meetingFile';

const web = loadWebModule<{
    meetingMarkdown: (note: unknown, labels: unknown) => string;
}>('api/queries/chatMeetingFile.ts');

const LABELS = { summary: 'Summary', actions: 'Action items', transcript: 'Transcript', untitled: 'Meeting' };

const NOTES = [
    { title: 'Weekly', summary: 'We agreed.', actionItems: [{ text: 'Send offer', done: true }, { text: 'Call Sam' }, { done: true }], transcript: 'Hello all' },
    { summary: 'Only a summary' },
    { title: 'Only text', fullText: 'Full text here' },
    { title: 'Both', transcript: 'T', fullText: 'F' },
    {},
];

describe('meetingMarkdown matches the web', () => {
    it.each(NOTES.map((n, i) => [i, n] as const))('note %i', (_i, note) => {
        expect(meetingMarkdown(note, LABELS)).toBe(web.meetingMarkdown(note, LABELS));
    });
});

describe('meetingFileName', () => {
    it('keeps a plain title and drops what a file system dislikes', () => {
        expect(meetingFileName('Weekly sync')).toBe('Weekly sync.md');
        expect(meetingFileName('Q1/Q2: "plan"')).toBe('Q1 Q2   plan.md');
        expect(meetingFileName('   ')).toBe('Meeting.md');
        expect(meetingFileName('x'.repeat(200))).toBe(`${'x'.repeat(120)}.md`);
    });
});
