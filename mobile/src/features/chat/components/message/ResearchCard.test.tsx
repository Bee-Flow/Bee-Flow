/**
 * The Investigate card above an answer: every state of a run, the counters, the clock that ticks only while it
 * runs, the one-line forms, the earlier version's card, and the sheet it opens.
 */

import { act, fireEvent, screen } from '@testing-library/react-native';
import React from 'react';

import type { ResearchView } from '@/shared/stream';
import { endResearchView } from '@/shared/stream';
import { finished, phase, plan, researching, started, T0, viewFrom } from '@/shared/stream/mirror/research.fixture';
import { renderScreen } from '@/shared/testing/renderWithProviders';

import { ResearchCard } from './ResearchCard';

const show = (view: ResearchView) => renderScreen(<ResearchCard view={view} />);
const HIDDEN = { includeHiddenElements: true };
const headline = () => screen.getByTestId('research-headline').props.children as string;

afterEach(() => {
    jest.useRealTimers();
});

describe('a run in progress', () => {
    it('names the tier and the title, the phase line, the four phases, the questions and the counters', async () => {
        await show(researching());
        expect(screen.getByText('Investigate')).toBeTruthy();
        expect(screen.getByText(/VAT on e-bikes/)).toBeTruthy();
        expect(headline()).toBe('Looking things up…');
        expect(screen.getByTestId('research-glyph-active', HIDDEN)).toBeTruthy();
        expect(screen.getByTestId('research-phase-plan')).toBeTruthy();
        expect(screen.getByTestId('research-phase-write')).toBeTruthy();
        expect(screen.getByText('Which VAT rate applies to e-bikes?')).toBeTruthy();
        expect(screen.getByText('Which exceptions exist?')).toBeTruthy();
        expect(screen.getByTestId('research-counters').props.children).toBe('12 sources found · 4 read');
        // The newest thing a running step did.
        expect(screen.getByText('Searched: vat e-bike')).toBeTruthy();
    });

    it('says what each phase is: making a plan, checking for gaps, writing the answer', async () => {
        await show(viewFrom([started, phase('plan')]));
        expect(headline()).toBe('Making a plan…');
        await show(viewFrom([started, plan(), phase('review')]));
        expect(headline()).toBe('Checking for gaps…');
        await show(viewFrom([started, plan(), phase('write')]));
        expect(screen.getAllByTestId('research-headline').map((n) => n.props.children)).toContain('Writing the answer…');
        // While writing, the questions fold to a count (progress counts steps, not phases).
        expect(screen.getAllByText('0 of 2 questions done').length).toBeGreaterThan(0);
    });

    it('counts a source once: one found reads singular', async () => {
        await show(viewFrom([started, ['swarm_sources', { found: 1, read: 1 }]]));
        expect(screen.getByTestId('research-counters').props.children).toBe('1 source found · 1 read');
    });

    it('ticks the elapsed time every second while it runs, and stops when it ended', async () => {
        jest.useFakeTimers({ now: T0 + 5_000 });
        const running = researching();
        await show(running);
        expect(screen.getByTestId('research-elapsed').props.children).toBe('5 s');
        await act(async () => {
            jest.advanceTimersByTime(3_000);
        });
        expect(screen.getByTestId('research-elapsed').props.children).toBe('8 s');
        await act(async () => {
            jest.advanceTimersByTime(60_000);
        });
        expect(screen.getByTestId('research-elapsed').props.children).toBe('1 min 8 s');
    });

    it('starts no timer for a run that is not running', async () => {
        jest.useFakeTimers({ now: T0 + 5_000 });
        await show(endResearchView(researching(), 'stopped', T0 + 9_000) as ResearchView);
        expect(screen.getByTestId('research-elapsed').props.children).toBe('9 s');
        await act(async () => {
            jest.advanceTimersByTime(30_000);
        });
        expect(screen.getByTestId('research-elapsed').props.children).toBe('9 s');
    });
});

describe('a run that ended', () => {
    it('folds a finished run to one line with its time and counters, and opens the plan and the notes', async () => {
        await show(finished());
        expect(headline()).toBe('Investigated 2 questions in 1 min 15 s');
        expect(screen.getByTestId('research-counters').props.children).toBe('12 sources found · 5 read');
        expect(screen.queryByText('Which exceptions exist?')).toBeNull();

        await fireEvent.press(screen.getByTestId('research-toggle'));
        expect(screen.getByText('Hide plan')).toBeTruthy();
        expect(screen.getByText('Which exceptions exist?')).toBeTruthy();
        expect(screen.getByText('Check: 1 follow-up question added')).toBeTruthy();
        expect(screen.getByText('• Two sites give different dates')).toBeTruthy();
        expect(screen.getByText('1 link in the answer is not among the sources read')).toBeTruthy();

        await fireEvent.press(screen.getByTestId('research-toggle'));
        expect(screen.queryByText('Which exceptions exist?')).toBeNull();
    });

    it('says every link comes from the sources read when they all match', async () => {
        await show(finished({ citations: { links: 2, matched: 2, unmatched: [] } }));
        await fireEvent.press(screen.getByTestId('research-toggle'));
        expect(screen.getByText('Every link in the answer comes from the sources read')).toBeTruthy();
    });

    it('says why a run stopped early', async () => {
        await show(finished({ limitsHit: ['time'] }));
        await fireEvent.press(screen.getByTestId('research-toggle'));
        expect(screen.getByText('Stopped early: the time limit was reached')).toBeTruthy();
    });

    it('shows a failed run as failed, with the status of each question and no spinner', async () => {
        await show(endResearchView(researching(), 'failed', T0 + 9_000) as ResearchView);
        expect(headline()).toBe('The investigation failed');
        expect(screen.getAllByTestId('research-glyph-failed', HIDDEN).length).toBeGreaterThan(1);
        expect(screen.queryByTestId('research-glyph-active', HIDDEN)).toBeNull();
        expect(screen.queryByTestId('research-glyph-running', HIDDEN)).toBeNull();
        expect(screen.getByText('Which exceptions exist?')).toBeTruthy();
        expect(screen.getByTestId('research-elapsed').props.children).toBe('9 s');
    });

    it('shows a stopped run as stopped, with what had finished and no spinner', async () => {
        const done = viewFrom([
            started, plan(),
            ['swarm_worker_completed', { workerId: 's1', status: 'done', durationMs: 4000, findings: 'Found', error: null, toolCount: 1 }],
            ['swarm_worker_started', { workerId: 's2', stepId: 's2', round: 1, startedAt: T0, tier: 'fast', modelId: 'm' }],
        ]);
        await show(endResearchView(done, 'stopped', T0 + 4_000) as ResearchView);
        expect(headline()).toBe('Stopped');
        expect(screen.getByTestId('research-glyph-done', HIDDEN)).toBeTruthy();
        expect(screen.getAllByTestId('research-glyph-stopped', HIDDEN).length).toBeGreaterThan(0);
        expect(screen.queryByTestId('research-glyph-running', HIDDEN)).toBeNull();
    });
});

describe('the one-line forms', () => {
    it('answers from the conversation without a plan', async () => {
        await show(viewFrom([started, plan('answer')]));
        expect(headline()).toBe('No new research needed: answered from the conversation');
        expect(screen.queryByTestId('research-steps')).toBeNull();
        expect(screen.queryByTestId('research-show-activity')).toBeNull();
    });

    it('says when nothing could be looked up', async () => {
        await show(viewFrom([started, plan('answer', 'no_sources')]));
        expect(headline()).toBe('Nothing was looked up: web search is off and no sources are available');
    });

    it('says a few questions come first', async () => {
        await show(viewFrom([started, plan('clarify')]));
        expect(headline()).toBe('A few questions first');
    });
});

describe('a run of the earlier version', () => {
    it('is named so, and opens its researchers\' notes behind a toggle', async () => {
        const legacy = viewFrom([started, plan()]);
        await show({
            ...legacy,
            legacy: true,
            steps: [{ ...legacy.steps[0]!, question: 'Rates', status: 'done', findings: 'Notes on rates' }],
        });
        expect(screen.getByText('Research (earlier version)')).toBeTruthy();
        expect(screen.queryByText('Rates')).toBeNull();
        await fireEvent.press(screen.getByTestId('research-toggle'));
        expect(screen.getByText('Rates')).toBeTruthy();
        expect(screen.getByText('Notes on rates')).toBeTruthy();
    });
});

describe('Show activity', () => {
    it('opens the sheet of every step, and closes it again', async () => {
        await show(finished());
        expect(screen.queryByTestId('research-activity-list')).toBeNull();
        await fireEvent.press(screen.getByTestId('research-show-activity'));
        expect(screen.getByTestId('research-activity-list')).toBeTruthy();
        expect(screen.getByText('Investigation: VAT on e-bikes')).toBeTruthy();
        await fireEvent.press(screen.getAllByLabelText('Close').at(-1)!);
        expect(screen.queryByTestId('research-activity-list')).toBeNull();
    });

    it('is offered while the run is going', async () => {
        await show(researching());
        expect(screen.getByTestId('research-show-activity')).toBeTruthy();
    });
});
