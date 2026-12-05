/**
 * The review pieces as a person uses them: the questions card walks through
 * its questions and sends every answer at once (a skipped one with the
 * recommendation, a typed one in its place); the mode picker sets a mode and
 * says when a plan is being built; the plan in the chat approves with the
 * plan's pause choice, and the review sheet rejects, comments and approves;
 * the proposal hands Apply the fields that were unticked.
 */

import { act, fireEvent, screen } from '@testing-library/react-native';
import React from 'react';

import { renderScreen } from '@/shared/testing/renderWithProviders';

import { PlanInlineCard } from './PlanInlineCard';
import { PlanReviewSheet } from './PlanReviewSheet';
import { ProposalCard } from './ProposalCard';
import { QuestionsCard } from './QuestionsCard';
import type { BuilderPlan, BuilderQuestion } from './types';
import { WorkModePicker, type WorkMode } from './WorkModePicker';

jest.setTimeout(30_000);

const QUESTIONS: BuilderQuestion[] = [
    { id: 'q1', prompt: 'Which inbox?', options: ['Work', 'Home'], header: 'Inbox' },
    { id: 'q2', prompt: 'How often?', options: ['Daily', 'Weekly'], header: null },
    { id: 'q3', prompt: 'Who gets it?', options: ['Me'], header: null },
];

const PLAN: BuilderPlan = {
    id: 'p1', version: 2, title: 'Daily digest', goal: 'One mail a day', steps: ['1. Read the inbox', 'Summarise'],
    assumptions: ['Work inbox'], prerequisites: [], tests: ['Dry run'], datatables: [], useDatatables: [], status: 'review', pauseAfterStep: true,
};

describe('the questions card', () => {
    it('walks through the questions and sends every answer, the typed one in its place', async () => {
        jest.useFakeTimers();
        const onAnswer = jest.fn();
        await renderScreen(<QuestionsCard questions={QUESTIONS} onAnswer={onAnswer} />);
        expect(screen.getByText('Question 1 of 3 · Inbox')).toBeTruthy();
        await fireEvent.press(screen.getByTestId('question-option-1'));
        await act(async () => { jest.advanceTimersByTime(200); });
        expect(screen.getByText('How often?')).toBeTruthy();
        await fireEvent.changeText(screen.getByTestId('question-other'), 'Every Monday');
        await fireEvent.press(screen.getByTestId('questions-next'));
        expect(screen.getByText('Send answers')).toBeTruthy();
        await fireEvent.press(screen.getByTestId('questions-next'));
        expect(onAnswer).toHaveBeenCalledWith(
            'Q: Which inbox?\nA: Home\n\nQ: How often?\nA: Every Monday\n\nQ: Who gets it?\nA: Me',
            [
                { prompt: 'Which inbox?', answer: 'Home', suggested: false },
                { prompt: 'How often?', answer: 'Every Monday', suggested: false },
                { prompt: 'Who gets it?', answer: 'Me', suggested: true },
            ],
        );
        jest.useRealTimers();
    });

    it('sends the suggestions for the rest', async () => {
        const onAnswer = jest.fn();
        await renderScreen(<QuestionsCard questions={QUESTIONS} onAnswer={onAnswer} />);
        await fireEvent.press(screen.getByTestId('questions-suggested'));
        expect(onAnswer.mock.calls[0]?.[1]).toEqual(QUESTIONS.map((q) => ({ prompt: q.prompt, answer: q.options[0], suggested: true })));
    });

    it('shows nothing without questions', async () => {
        await renderScreen(<QuestionsCard questions={null} onAnswer={jest.fn()} />);
        expect(screen.queryByTestId('questions-card')).toBeNull();
    });
});

describe('the work mode picker', () => {
    const MODES: WorkMode[] = [
        { id: 'discuss', icon: 'MessageCircleQuestion', key: 'advise', en: 'Just advise', hintEn: 'Leaves it as it is.' },
        { id: 'approve', icon: 'Hand', key: 'show_first', en: 'Show me before changing', hintEn: 'Shows each change first.' },
    ];

    it('shows the mode and sets another', async () => {
        const onChange = jest.fn();
        const onLarge = jest.fn();
        await renderScreen(<WorkModePicker modes={MODES} keyPrefix="x.mode" value="nope" onChange={onChange} onAlwaysPlanLargeChange={onLarge} note="Changes go to your working copy." />);
        await fireEvent.press(screen.getByText('Show me before changing'));
        expect(screen.getByTestId('work-mode-note')).toBeTruthy();
        await fireEvent.press(screen.getByTestId('work-mode-large'));
        expect(onLarge).toHaveBeenCalledWith(false);
        await fireEvent.press(screen.getByTestId('work-mode-discuss'));
        expect(onChange).toHaveBeenCalledWith('discuss');
    });

    it('says when a plan is being built', async () => {
        await renderScreen(<WorkModePicker modes={MODES} keyPrefix="x.mode" value="approve" onChange={jest.fn()} planStatus="building" planVersion={3} />);
        expect(screen.getByText('Building plan v3')).toBeTruthy();
    });
});

describe('the plan', () => {
    it('approves from the chat with the plan’s pause choice', async () => {
        const onApprove = jest.fn();
        await renderScreen(<PlanInlineCard plan={PLAN} running={false} onOpen={jest.fn()} onApprove={onApprove} />);
        expect(screen.getByText('Plan v2 · 2 steps')).toBeTruthy();
        await fireEvent.press(screen.getByTestId('plan-build'));
        expect(onApprove).toHaveBeenCalledWith(true);
    });

    it('says when it is built', async () => {
        await renderScreen(<PlanInlineCard plan={{ ...PLAN, status: 'built' }} running={false} onOpen={jest.fn()} onApprove={jest.fn()} />);
        expect(screen.getByText('Plan v2 built')).toBeTruthy();
    });

    it('reviews: numbered steps without the model’s marker, a comment, reject, and approve with pausing switched off', async () => {
        const onApprove = jest.fn();
        const onReject = jest.fn();
        const onComment = jest.fn();
        await renderScreen(<PlanReviewSheet visible plan={PLAN} running={false} onClose={jest.fn()} onApprove={onApprove} onReject={onReject} onComment={onComment} />);
        expect(screen.getByText('Read the inbox')).toBeTruthy();
        expect(screen.getByText('01')).toBeTruthy();
        expect(screen.getByText('What I assume')).toBeTruthy();
        expect(screen.queryByText('What is needed')).toBeNull();
        await fireEvent.press(screen.getAllByLabelText('Comment on this line')[1] as never);
        expect(onComment).toHaveBeenCalledWith('steps', 1, 'Summarise');
        await fireEvent.press(screen.getByTestId('plan-reject'));
        expect(onReject).toHaveBeenCalled();
        await fireEvent.press(screen.getByTestId('plan-pause'));
        await fireEvent.press(screen.getByTestId('plan-approve'));
        expect(onApprove).toHaveBeenCalledWith(false);
    });
});

describe('the proposal', () => {
    it('hands Apply the unticked fields and offers Discard', async () => {
        const onApply = jest.fn();
        const onDiscard = jest.fn();
        const proposal = {
            rows: [{ key: ':mail', kind: 'changed' as const, title: 'Send mail', detail: 'Settings changed', note: null, fields: [
                { key: ':mail:settings.to', name: 'To', before: 'uses Email from how it starts', after: 'uses Email from "Read"' },
                { key: ':mail:settings.subject', name: 'Subject', before: 'Hi', after: 'Hello' },
            ] }],
            newTables: [{ key: 'pending:1', name: 'Log', scope: null, columns: ['Day · date'], unused: true }],
            usedTables: [],
        };
        await renderScreen(<ProposalCard proposal={proposal} running={false} applying={false} onApply={onApply} onDiscard={onDiscard} />);
        expect(screen.getByText('2 changes')).toBeTruthy();
        expect(screen.getByText('Not used by a step yet')).toBeTruthy();
        await fireEvent.press(screen.getByTestId('proposal-field-:mail:settings.subject'));
        await fireEvent.press(screen.getByTestId('proposal-apply'));
        expect([...(onApply.mock.calls[0]?.[0] as Set<string>)]).toEqual([':mail:settings.subject']);
        await fireEvent.press(screen.getByTestId('proposal-discard'));
        expect(onDiscard).toHaveBeenCalled();
    });
});
