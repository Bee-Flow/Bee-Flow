/**
 * The answer's anatomy: reasoning, tools, the answer, where it came from and
 * what can be done with it — and what the transcript's actions allow.
 */

import { fireEvent, screen } from '@testing-library/react-native';
import * as Clipboard from 'expo-clipboard';
import React from 'react';

import { TranscriptActionsContext, type TranscriptActions } from '@/features/chat/hooks/transcriptActions';
import { endedEarly, liveMessage } from '@/features/chat/model/answer';
import { assistantPlaceholder, settleStreaming } from '@/features/chat/model/transcript';
import type { ChatMessage } from '@/features/chat/model/types';
import { DIRECT_FRAMES, emptyStreamingTurn, endResearch, reduceFrame } from '@/shared/stream';
import { finished } from '@/shared/stream/mirror/research.fixture';
import { renderScreen } from '@/shared/testing/renderWithProviders';

import { MessageBubble } from './MessageBubble';

jest.mock('expo-clipboard', () => ({ setStringAsync: jest.fn(async () => true) }));

const ANSWER: ChatMessage = {
    id: 'a1',
    role: 'assistant',
    content: 'The notice period is **one month**.',
    thinkingParts: [{ id: 't', text: 'Check the handbook', startedAt: 1_000, endedAt: 4_400 }],
    tools: [{ id: 'k', name: 'kb_search', status: 'done', args: { query: 'notice period' }, startTime: 1_000, endTime: 1_840 }],
    sources: [{ title: 'Handbook', page: 12, snippet: 'One month notice…', openable: true }],
    autoSelectedTier: 'fast',
};

async function show(message: ChatMessage, actions: TranscriptActions = {}) {
    await renderScreen(
        <TranscriptActionsContext.Provider value={actions}>
            <MessageBubble message={message} />
        </TranscriptActionsContext.Provider>,
    );
}

it('draws the reasoning, the tools, the answer and its tally', async () => {
    await show(ANSWER, { showSources: true });
    expect(screen.getByText('Thought for 3.4s')).toBeTruthy();
    // A finished answer tells its steps once, inside "How I got this answer": the line counts them, the sheet
    // lists them, each with its time.
    expect(screen.queryByText('1 step')).toBeNull();
    expect(screen.getByText('1 action')).toBeTruthy();
    expect(screen.getByText('Auto → Fast')).toBeTruthy();
    expect(screen.getByText('Handbook · p. 12')).toBeTruthy();
    expect(screen.queryByText('840ms')).toBeNull();
    await fireEvent.press(screen.getByText('How I got this answer'));
    expect(screen.getAllByText('840ms')).toHaveLength(1);
});

it('says calmly on the line of a finished answer that no search worked', async () => {
    await show({
        ...ANSWER,
        tools: [
            { id: 's', name: 'agent_search', status: 'done', failed: true, args: { query: 'a' }, startTime: 1_000, endTime: 1_400 },
            { id: 'r', name: 'read_url', status: 'done', args: { url: 'https://example.org/a' }, startTime: 1_400, endTime: 1_800 },
        ],
    });
    expect(screen.getByText('Could not search the internet')).toBeTruthy();
    expect(screen.queryByText('1 step did not work')).toBeNull();
});

it('says on the line of a finished answer which change was not made, beside the count', async () => {
    await show({
        ...ANSWER,
        tools: [{ id: 'e', name: 'office_edit', status: 'done', failed: true, args: { file: { name: 'Budget.xlsx' } }, resultPreview: '{"error":"no sheet"}', startTime: 1_000, endTime: 1_400 }],
    });
    expect(screen.getByText('1 change not made · Could not change Budget.xlsx')).toBeTruthy();
});

it('keeps the steps live above an answer that is being written', async () => {
    const tool = ANSWER.tools?.[0];
    await show({ ...ANSWER, streaming: true, tools: tool ? [{ ...tool, status: 'running', endTime: undefined }] : [] });
    expect(screen.getByText('step 1')).toBeTruthy();
    expect(screen.queryByText('1 action')).toBeNull();
});

it('keeps the steps above an answer that was stopped, beside where it stopped', async () => {
    await show({ ...ANSWER, interrupted: true });
    expect(screen.getByText('1 step')).toBeTruthy();
    expect(screen.queryByText('1 action')).toBeNull();
});

it('keeps the steps above a live turn that did its work and then lost its answer, as after a reload', async () => {
    // The server ends such a turn on a calm line and a `done` marked `interrupted` (interruptedTurn.endWithCalmLine);
    // settled as useDirectChat settles it.
    const turn = { ...emptyStreamingTurn(), text: 'The steps above were done; then the answer stopped.', tools: ANSWER.tools ?? [] };
    reduceFrame(DIRECT_FRAMES, turn, { event: 'done', data: { interrupted: true } }, { mark: () => undefined, onUnhandled: () => undefined });
    const [settled] = settleStreaming([assistantPlaceholder('a1')], turn, endedEarly(turn));
    await show(settled ?? ANSWER);
    expect(screen.getByText('1 step')).toBeTruthy();
    expect(screen.queryByText('1 action')).toBeNull();
});

it('opens a citation’s passage', async () => {
    await show(ANSWER, { showSources: true });
    await fireEvent.press(screen.getByText('Handbook · p. 12'));
    expect(screen.getByText('One month notice…')).toBeTruthy();
    expect(screen.getByText('Source #1')).toBeTruthy();
});

it('hides the citations where sources may not be shown (fail-closed)', async () => {
    await show(ANSWER);
    expect(screen.queryByText('Handbook · p. 12')).toBeNull();
});

it('offers retry only when the transcript allows it, and on another tier', async () => {
    const onRetry = jest.fn();
    await show(ANSWER, { onRetry, tiers: { auto: { auto: true }, fast: { modelId: 'm-fast' } } });
    await fireEvent.press(screen.getByLabelText('Retry response'));
    expect(onRetry).toHaveBeenCalledWith(ANSWER);
    await fireEvent.press(screen.getByLabelText('Retry with different model'));
    await fireEvent.press(screen.getByText('Fast'));
    expect(onRetry).toHaveBeenLastCalledWith(ANSWER, 'fast');
});

it('names the kind of failure on a failed answer', async () => {
    await show({ id: 'e', role: 'assistant', content: '', error: 'Monthly message limit reached (500).' });
    expect(screen.getByText('Monthly Message Limit Reached')).toBeTruthy();
    expect(screen.getByText('Usage limit reached')).toBeTruthy();
});

it('shows the live status line before the first word', async () => {
    await show({ id: 's', role: 'assistant', content: '', streaming: true, currentPhase: { stage: 'kb_search', detail: null, startedAt: 0 } });
    expect(screen.getByText('Searching knowledge base…')).toBeTruthy();
    expect(screen.queryByLabelText('Retry response')).toBeNull();
});

it('keeps the words that arrived above the error card of a turn that failed halfway', async () => {
    const onRetry = jest.fn();
    const cut: ChatMessage = { id: 'h', role: 'assistant', content: 'The first paragraph.', error: 'The connection to the server was lost.' };
    await show(cut, { onRetry });
    expect(screen.getByText('The first paragraph.')).toBeTruthy();
    expect(screen.getByText('Bee could not answer')).toBeTruthy();
    // The technical text waits behind Details.
    expect(screen.queryByText('The connection to the server was lost.')).toBeNull();

    // Still the answer: a long press copies the words, and Retry is under them.
    await fireEvent(screen.getByText('The first paragraph.'), 'longPress');
    expect(Clipboard.setStringAsync).toHaveBeenCalledWith('The first paragraph.');
    await fireEvent.press(screen.getByText('Try again'));
    expect(onRetry).toHaveBeenCalledWith(cut);
});

it('marks an answer that was stopped, and keeps its words', async () => {
    await show({ id: 'st', role: 'assistant', content: 'The first half', interrupted: true }, { onRetry: jest.fn() });
    expect(screen.getByText('The first half')).toBeTruthy();
    expect(screen.getByText('Stopped')).toBeTruthy();
    expect(screen.getByLabelText('Retry response')).toBeTruthy();
});

describe('continuing a stopped answer', () => {
    const STOPPED: ChatMessage = { id: 'st', role: 'assistant', content: 'The first half', interrupted: true };

    it('offers Continue on the latest answer', async () => {
        const onContinue = jest.fn();
        await show(STOPPED, { onContinue, conversation: () => [STOPPED] });
        await fireEvent.press(screen.getByText('Continue'));
        expect(onContinue).toHaveBeenCalledTimes(1);
    });

    it('offers it on no older answer', async () => {
        const later: ChatMessage = { id: 'u2', role: 'user', content: 'And then?' };
        await show(STOPPED, { onContinue: jest.fn(), conversation: () => [STOPPED, later] });
        expect(screen.getByText('Stopped')).toBeTruthy();
        expect(screen.queryByText('Continue')).toBeNull();
    });

    it('offers nothing when the surface gives no way to continue', async () => {
        await show(STOPPED, { conversation: () => [STOPPED] });
        expect(screen.queryByText('Continue')).toBeNull();
    });
});

describe('an Investigate answer', () => {
    const frames: [string, Record<string, unknown>][] = [
        ['swarm_started', { version: 2, runId: 'run-1', startedAt: 1, phases: ['plan', 'research', 'review', 'write'], models: {} }],
        ['swarm_plan', {
            mode: 'research', reason: '', title: 'VAT', complexity: 'normal',
            steps: [{ id: 's1', round: 1, question: 'Which rate applies?', sources: ['web'], depth: 'lookup' }],
        }],
        ['swarm_phase_started', { phaseId: 'research', startedAt: 2 }],
    ];
    const turnAt = (extra: [string, Record<string, unknown>][] = []) => {
        const turn = emptyStreamingTurn();
        for (const [event, data] of [...frames, ...extra]) reduceFrame(DIRECT_FRAMES, turn, { event, data }, { mark: () => undefined, onUnhandled: () => undefined });
        return turn;
    };

    it('draws the live run above the answer being written', async () => {
        const turn = turnAt([['content', { text: 'The rate is' }]]);
        await show(liveMessage({ ...assistantPlaceholder('a1') }, turn));
        expect(screen.getByTestId('research-card')).toBeTruthy();
        expect(screen.getByText('Which rate applies?')).toBeTruthy();
        expect(screen.getByText('The rate is')).toBeTruthy();
    });

    it('draws a stored run above its answer, folded to one line', async () => {
        await show({ id: 'a1', role: 'assistant', content: 'The rate is 21%.', research: finished() });
        expect(screen.getByText('Investigated 2 questions in 1 min 15 s')).toBeTruthy();
        expect(screen.getByText('The rate is 21%.')).toBeTruthy();
    });

    it('settles a stopped turn with the run closed as stopped, so no spinner stays in the saved message', async () => {
        const turn = turnAt();
        endResearch(turn, 'stopped');
        const [settled] = settleStreaming([assistantPlaceholder('a1')], turn, endedEarly(turn));
        expect(settled?.research?.state).toBe('stopped');
        await show(settled ?? ANSWER);
        expect(screen.getAllByText('Stopped').length).toBeGreaterThan(0);
        expect(screen.queryByTestId('research-glyph-running', { includeHiddenElements: true })).toBeNull();
        expect(screen.queryByTestId('research-glyph-active', { includeHiddenElements: true })).toBeNull();
    });

    it('has no card on a plain answer', async () => {
        await show(ANSWER);
        expect(screen.queryByTestId('research-card')).toBeNull();
    });
});
