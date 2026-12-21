import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { assistantText, plainLine } from './conversationCopy';
import { preparedRequest } from './preparedRequest';
import { taskLabel } from './useBuildCue';
import ValidationNotice from './ValidationNotice';
import PlanCard from './PlanCard';
import ReviewQuestions from './ReviewQuestions';
import AppBuilderActivity from './AppBuilderActivity';
import WhatChanged from './WhatChanged';
import BuilderTranscript from './BuilderTranscript';
import { EditorChromeContext } from '../editor/EditorChromeContext';

describe('the visible conversation', () => {
    it('shows a readable checklist on the canvas, without internal module names', () => {
        const label = (text: string) => taskLabel(text, 0, (_key, fallback) => String(fallback));
        expect(label('Build MoodSelector component with four mood choices')).toBe('Set up the interactive part');
        expect(label('Use the React hook')).toBe('Set up the interactive part');
        expect(label('Adjust CSS modules')).toBe('Set up the interactive part');
        expect(label('Check the CSS module')).toBe('Try the controls in Preview');
        expect(label('Check the price of a reactor')).toBe('Check the price of a reactor');
        expect(label('Finalise!')).toBe('Review the draft');
        expect(label('app_finalize')).toBe('Review the draft');
        expect(label('A'.repeat(513))).toBe('Step {n}');
        expect(label('Test MoodSelector with render and journey')).toBe('Try the controls in Preview');
        expect(label('Verify the mobile viewport')).toBe('Try the controls in Preview');
        expect(label('Test selecting and clearing an option')).toBe('Test selecting and clearing an option');
        expect(label('Add a PayPal button')).toBe('Add a PayPal button');
        expect(label('Finalize')).toBe('Review the draft');
        expect(label('Add the order details')).toBe('Add the order details');
        expect(label('Update UI/index.tsx')).not.toContain('tsx');
    });

    it('keeps sentences and everyday labels while suppressing both complete and unfinished source blocks', () => {
        expect(assistantText('Open `Orders`. I edited `src/Home.tsx`. Choose **Review**.')).toBe('Open Orders. Choose **Review**.');
        expect(assistantText('Your app is saved.\n```jsx\nconst example = 2;\n```\nTry the form.')).toBe('Your app is saved.\nTry the form.');
        expect(assistantText('Done.\n~~~jsx\nUnfinished block')).toBe('Done.');
        expect(assistantText('Done.<thinking>private text')).toBe('Done.');
        const guidance = 'Import contacts and export a report. Select Orders from the menu.';
        expect(assistantText(guidance)).toBe(guidance);
        expect(plainLine('$ 500')).toBe('$ 500');
    });

    it.each(['src/Orders.tsx', 'Part1a2b3c4d5e6f', 'app_get_draft', 'return <Link />', 'console.log("hidden")',
        'const amount = 0', 'SELECT * FROM orders', '{"raw":true}', 'prop.required', 'TypeError: private'])('suppresses technical labels such as %s', value => {
        expect(plainLine(value)).toBe('');
    });

    it('does not shorten an ordinary user message with paragraphs', () => {
        const input = 'Build this app in Bee Flow Studio.\n\nOrganise orders.\n\nPreserve the following links.';
        expect(preparedRequest(input, undefined, () => '')).toBeNull();
    });

    it('gives an affected screen a readable fallback name while keeping it selectable', async () => {
        const onSelect = vi.fn();
        const first = { id: 'scr_shop', name: 'private/Hidden.tsx' };
        const finalDef = { screens: [first] };
        const change = { finalDef, diff: { addedIds: new Set<string>(), changedIds: new Set([first.id]) } };
        render(<WhatChanged title="What changed" actions={{ change, onSelect, onUndo: null, onRevert: null }} />);
        const user = userEvent.setup();
        await user.click(screen.getByText('What changed'));
        expect(screen.queryByText(/Hidden/)).toBeNull();
        await user.click(screen.getByRole('button', { name: /Updated Screen/ }));
        expect(onSelect).toHaveBeenCalledWith(first.id);
    });

    it('deduplicates unsaved changes, keeps failures in view and never displays tool arguments', async () => {
        const failure = { name: 'app_code_render', ok: false, error: 'private value', arguments: 'secret' };
        const skipped = { ...failure, discarded: true, errorSaid: true, error: 'Could not save this view.' };
        const corrected = { ...failure, corrected: true };
        render(<AppBuilderActivity toolCalls={[failure, skipped, skipped, corrected]} />);
        expect(screen.getByRole('alert')).toHaveTextContent('Design changes not saved');
        expect(screen.getAllByText('Could not save this view.')).toHaveLength(1);
        expect(screen.getByText(/check this interaction again/)).toBeVisible();
        await userEvent.click(screen.getByText('Details'));
        expect(screen.getByText('Corrected before saving')).toBeVisible();
        expect(screen.queryByText(/private value|secret|app_code_render/)).toBeNull();
    });
});

describe('approvals stay understandable', () => {
    const change = { test: 'Correct customer', path: 'vars.customer', before: 'is "ACME"', after: 'is "ACME Ltd"' };
    const question = { id: 'confirm_update', prompt: 'Update the expected customer?', options: ['Approve', 'Keep current'] };

    it('keeps the subject and both expectations visible before confirming a test change', () => {
        render(<ReviewQuestions questions={[{ ...question, changes: [change] }]} busy={false} discuss={vi.fn()} onAnswer={vi.fn()} />);
        const row = screen.getByTestId('question-change');
        expect(row).toHaveTextContent('Correct customer');
        expect(row).toHaveTextContent('Value · customer');
        expect(row).toHaveTextContent(change.before);
        expect(row).toHaveTextContent(change.after);
    });

    it('never asks someone to confirm a hidden screen or test change', async () => {
        const send = vi.fn();
        const discuss = vi.fn();
        const unsafe = 'const hidden = 1';
        const view = render(<PlanCard pendingPlan={{ plan: { screens: [{ name: unsafe }] } }} onDiscuss={discuss} onBuild={send} />);
        expect(screen.queryByText('Build it')).toBeNull();
        expect(screen.getByRole('alert')).toBeVisible();
        expect(view.container.innerHTML).not.toContain(unsafe);
        view.rerender(<ReviewQuestions questions={[{ ...question, changes: [{ ...change, test: unsafe }] }]} busy={false} discuss={discuss} onAnswer={send} />);
        expect(view.container.innerHTML).not.toContain(unsafe);
        expect(screen.queryByRole('radio')).toBeNull();
        await userEvent.click(screen.getByRole('button', { name: 'Discuss the proposal' }));
        expect(discuss).toHaveBeenCalledOnce();
        expect(send).not.toHaveBeenCalled();
    });
});

it('lets the user review and undo a change to shared parts with no visible code or clickable id', async () => {
    const user = userEvent.setup();
    const onUndo = vi.fn();
    const change = { finalDef: {}, diff: { addedIds: new Set<string>(), changedIds: new Set<string>(), areas: ['parts' as const] } };
    render(<WhatChanged title="What changed" actions={{ change, onSelect: vi.fn(), onUndo, onRevert: null }} />);
    await user.click(screen.getByText('What changed'));
    expect(screen.getByText('Shared parts')).toBeVisible();
    await user.click(screen.getByText('Undo change'));
    expect(onUndo).toHaveBeenCalledOnce();
});

describe('recovering from an unsuccessful change', () => {
    it('lets the assistant retry quietly but shows any remaining failed check', () => {
        const toolCalls = [{ name: 'app_code_render', ok: false, error: 'private value' }];
        const view = render(<AppBuilderActivity toolCalls={toolCalls} running />);
        expect(screen.queryByRole('alert')).toBeNull();
        view.rerender(<AppBuilderActivity toolCalls={toolCalls} />);
        expect(screen.getByRole('alert')).toHaveTextContent(/check this interaction again/);
        expect(screen.queryByText(/private value/)).toBeNull();
    });

    it('explains a discarded proposal once, in live and restored replies', () => {
        const message = 'I could not complete these checks.';
        const toolCalls = [{ name: 'app_code_write', ok: false, discarded: true, errorSaid: true, error: message }];
        const view = render(<AppBuilderActivity toolCalls={toolCalls} followingError={message} />);
        expect(screen.queryByRole('alert')).toBeNull();
        view.rerender(<AppBuilderActivity toolCalls={toolCalls} hasAnswer answer={message} />);
        expect(screen.queryByRole('alert')).toBeNull();
        view.rerender(<AppBuilderActivity toolCalls={toolCalls} hasAnswer answer="A different notice" />);
        expect(screen.getByRole('alert')).toHaveTextContent(message);
    });

    it('offers an editable request only for the last failed proposal, without automatically sending it', async () => {
        const askAi = vi.fn();
        const onRetry = vi.fn();
        const error = { kind: 'error', code: 'validation_failed', message: 'I could not save this view.' };
        const restored = { role: 'assistant' as const, canCorrect: true, content: 'I could not save this view.' };
        const show = (busy: boolean, later = false, previous = false, running = false) => (
            <EditorChromeContext.Provider value={{ askAi }}>
                <BuilderTranscript
                    messages={later ? [error, { role: 'user', content: 'Another request' }] : [previous ? restored : error]}
                    running={running} busy={busy} onRetry={onRetry} pendingPlan={null} reviewQuestions={null}
                    onDiscussPlan={vi.fn()} onApprovePlan={vi.fn()} onAnswerQuestions={vi.fn()} progress={{ currentPhase: null, continuation: null, waitingForFirstToken: false }}
                    teamPlan={{ waitingTeamPlan: null, onStartTeamPlan: null, onChangeTeamPlan: null }}
                />
            </EditorChromeContext.Provider>
        );
        const button = () => screen.queryByRole('button', { name: 'Draft a request to fix this' });
        const view = render(show(false, true));
        expect(button()).toBeNull();
        view.rerender(show(false, false, true, true));
        expect(button()).toBeNull();
        view.rerender(show(false, false, true));
        expect(button()).toBeEnabled();
        view.rerender(show(true));
        expect(button()).toBeDisabled();
        view.rerender(show(false));
        await userEvent.click(screen.getByRole('button', { name: 'Draft a request to fix this' }));
        expect(askAi).toHaveBeenCalledWith(expect.stringContaining('Keep the current design and existing checks'));
        expect(onRetry).not.toHaveBeenCalled();
        expect(button()).toBeNull();
    });
});

it('keeps discarded test counts accessible without a second failure message or a link to a different version', async () => {
    const message = 'I could not complete these checks.';
    const failed = { name: 'app_code_render', ok: false };
    const calls = [failed, { ...failed, discarded: true, errorSaid: true, error: message }];
    const outcome = { proposal: 'discarded', verdict: 'failed', scope: 'full', summary: { total: 3, passed: 0 } };
    render(<AppBuilderActivity toolCalls={calls} testOutcome={outcome} followingError={message} explained />);
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.queryByText(/Needs attention/)).toBeNull();
    await userEvent.click(screen.getByText('Details'));
    expect(screen.getByText(/Needs attention/)).toHaveTextContent('0 of 3 passed');
    expect(screen.queryByRole('button', { name: 'Open tests' })).toBeNull();
});

it('waits until the build ends to show optional setup advice, keeping the details for an explicit fix', async () => {
    const onFix = vi.fn();
    const warning = { code: 'variable.unused', hint: 'Use a formula', message: 'Variable "choiceKey" is unused.' };
    const notice = (running: boolean) => <ValidationNotice validation={{ warnings: [warning] }} running={running} onFix={onFix} />;
    const view = render(notice(true));
    expect(view.container).toBeEmptyDOMElement();
    view.rerender(notice(false));
    expect(screen.getByText(/not in use yet/)).toBeVisible();
    expect(view.container).not.toHaveTextContent(/formula|choiceKey/);
    await userEvent.click(screen.getByRole('button'));
    expect(onFix).toHaveBeenCalledWith(warning.message, null);
});
