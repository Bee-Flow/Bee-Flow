/**
 * Talking to Bee about one task: the message goes to that task with the last lines, the answer streams in, a reply
 * that asks for a change of approved steps is worked out as a proposal, a change of steps that are not approved is
 * refused in words, and a failed message goes back to the box with the server's sentence.
 */

import { fireEvent, screen, waitFor } from '@testing-library/react-native';
import React from 'react';

import { api } from '@/core/api/client';
import { streamSse, type SseFrame } from '@/core/api/sse';
import { renderScreen } from '@/shared/testing/renderWithProviders';

import { TaskBee } from './TaskBee';
import { changeWay, failureLine, historyOf } from '../model/conversation';

jest.setTimeout(60_000);
jest.mock('@/core/api/client', () => jest.requireActual('@/shared/testing/screenMocks').apiClient());
jest.mock('@/core/api/sse', () => ({ streamSse: jest.fn() }));

const sse = streamSse as jest.MockedFunction<typeof streamSse>;
const framesOf = (frames: SseFrame[]) =>
    (async function* gen() {
        for (const frame of frames) yield frame;
    })();
const t = (_k: string, en: string) => en;

function servePlan(upToDate: boolean, job: unknown = null) {
    (api.get as jest.Mock).mockImplementation((path: string) => {
        if (path === '/api/cowork/c1/plan') return Promise.resolve({ automationId: 'a1', draft: null, approved: null, upToDate, job });
        if (path === '/api/cowork/c1/proposals') return Promise.resolve({ proposals: [] });
        return Promise.resolve([]);
    });
}

async function ask(text: string) {
    await fireEvent.changeText(screen.getByTestId('cowork-talk-input'), text);
    await fireEvent.press(screen.getByTestId('cowork-talk-send'));
}

beforeEach(() => jest.clearAllMocks());

describe('TaskBee', () => {
    it('asks about this task and shows the answer and the suggested replies', async () => {
        servePlan(true);
        sse.mockReturnValueOnce(framesOf([
            { event: 'answer', data: 'It reads' },
            { event: 'reply', data: { action: 'answer', answer: 'It reads your inbox every morning.', instruction: '', responses: ['Make it weekly'] } },
        ]));
        await renderScreen(<TaskBee scheduleId="c1" live={false} />);
        await ask('  What does it read?  ');
        expect(await screen.findByText('It reads your inbox every morning.')).toBeTruthy();
        expect(screen.getByText('What does it read?')).toBeTruthy();
        expect(screen.getByText('Make it weekly')).toBeTruthy();
        expect(sse).toHaveBeenCalledWith('/api/cowork/c1/conversation', expect.objectContaining({
            body: { message: 'What does it read?', history: [], view: 'overview' },
        }));
    });

    it('works out a change of approved steps as a proposal', async () => {
        servePlan(true);
        (api.post as jest.Mock).mockResolvedValue({ proposals: [], job: null });
        sse.mockReturnValueOnce(framesOf([{ event: 'reply', data: { action: 'change', answer: 'I will add the CFO.', instruction: 'Also send it to the CFO' } }]));
        await renderScreen(<TaskBee scheduleId="c1" live={false} />);
        await ask('Send it to the CFO too');
        await waitFor(() => expect(api.post).toHaveBeenCalledWith('/api/cowork/c1/proposals', { instruction: 'Also send it to the CFO', background: true }));
        expect(await screen.findByText('I worked your change out and tested it. Look at it and approve it: nothing changes before that.')).toBeTruthy();
    });

    it('says why it cannot change steps that are not approved yet', async () => {
        servePlan(false);
        sse.mockReturnValueOnce(framesOf([{ event: 'reply', data: { action: 'change', answer: 'Sure.', instruction: 'Add the CFO' } }]));
        await renderScreen(<TaskBee scheduleId="c1" live={false} />);
        await waitFor(() => expect(api.get).toHaveBeenCalledWith('/api/cowork/c1/plan', expect.anything()));
        await ask('Add the CFO');
        expect(await screen.findByText('Approve the steps first, then I can change them. Changing the instructions is done on the web.')).toBeTruthy();
        expect(api.post).not.toHaveBeenCalled();
    });

    it('puts a failed message back in the box with the server sentence', async () => {
        servePlan(true);
        sse.mockReturnValueOnce(framesOf([{ event: 'error', data: 'The AI budget of this task is used up.' }]));
        await renderScreen(<TaskBee scheduleId="c1" live={false} />);
        await ask('Run it');
        expect(await screen.findByText('The AI budget of this task is used up.')).toBeTruthy();
        expect(screen.getByTestId('cowork-talk-input').props.value).toBe('Run it');
        expect(screen.queryByTestId('cowork-talk-line-0')).toBeNull();
    });
});

describe('the conversation model', () => {
    it('tells Bee the last six lines, each at most 2000 characters', () => {
        const lines = Array.from({ length: 8 }, (_, i) => ({ role: 'user' as const, text: `${i}`.repeat(i === 7 ? 2500 : 1) }));
        const told = historyOf(lines);
        expect(told.map((l) => l.text[0])).toEqual(['2', '3', '4', '5', '6', '7']);
        expect(told[5]?.text).toHaveLength(2000);
    });

    it('asks for a change only of approved steps, when nothing else goes on', () => {
        const base = { upToDate: true, live: false, busy: false, openChange: false };
        expect(changeWay(base)).toBe('request');
        expect(changeWay({ ...base, upToDate: undefined })).toBe('no_steps');
        expect(changeWay({ ...base, live: true })).toBe('busy');
        expect(changeWay({ ...base, openChange: true })).toBe('first');
        expect(changeWay({ ...base, upToDate: false })).toBe('not_approved');
    });

    it('says a cut-off reply and a server sentence each in its own words', () => {
        const cut = Object.assign(new Error('x'), { name: 'ReplyInterrupted' });
        expect(failureLine(cut, t)).toBe('My answer was cut off. Send it again.');
        expect(failureLine(new Error('Too many questions.'), t)).toBe('Too many questions.');
    });
});
