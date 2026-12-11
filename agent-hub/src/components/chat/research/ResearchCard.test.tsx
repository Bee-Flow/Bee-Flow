import { act, cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import ResearchCard from './ResearchCard';
import { OPEN_FILE_SIDE_EVENT, hostSidePanel } from '../sideFile/sideFileEvents';
import { endResearchView, type ResearchView } from '@/hooks/useChatEngine/research/researchModel';
import { T0, finished, phase, plan, researching, started, viewFrom } from '@/hooks/useChatEngine/research/research.fixture';

const card = () => screen.getByTestId('research-card');
const headline = () => screen.getByTestId('research-headline');

/** A chat with a place beside it, taking what is opened there. */
function besideTheChat() {
    const opened: unknown[] = [];
    const take = (e: Event) => { e.preventDefault(); opened.push((e as CustomEvent).detail); };
    window.addEventListener(OPEN_FILE_SIDE_EVENT, take);
    const unhost = hostSidePanel();
    return { opened, done: () => { window.removeEventListener(OPEN_FILE_SIDE_EVENT, take); unhost(); } };
}

afterEach(() => { cleanup(); vi.useRealTimers(); });

describe('the Investigate card while it runs', () => {
    it('planning: the name, the stepper with the plan phase active, and the status line', () => {
        render(<ResearchCard raw={viewFrom([started, phase('plan')])} />);
        expect(card()).toHaveTextContent('Investigate');
        expect(headline()).toHaveTextContent('Making a plan…');
        expect(headline()).toHaveAttribute('role', 'status');
        expect(headline()).toHaveAttribute('aria-live', 'polite');
        const phases = screen.getByTestId('research-phases');
        expect(within(phases).getAllByRole('listitem').map(li => li.getAttribute('data-status'))).toEqual(['active', 'pending', 'pending', 'pending']);
        expect(within(phases).getAllByRole('listitem').map(li => li.textContent)).toEqual(['Plan', 'Research', 'Check', 'Answer']);
    });

    it('researching: the title, the steps with the newest activity, and the counters', () => {
        render(<ResearchCard raw={researching()} />);
        expect(card()).toHaveTextContent('VAT on e-bikes');
        expect(headline()).toHaveTextContent('Looking things up…');
        const steps = within(screen.getByTestId('research-steps')).getAllByRole('listitem');
        expect(steps.map(s => s.getAttribute('data-status'))).toEqual(['running', 'pending']);
        expect(steps[0]).toHaveTextContent('Searched: vat e-bike');
        expect(screen.getByTestId('research-counters')).toHaveTextContent('12 sources found · 4 read');
    });

    it('reviewing: the steps plus the gap check line, a follow-up tagged', () => {
        const view = viewFrom([
            started, plan(), phase('research'), phase('research', 'done'), phase('review'),
            ['swarm_plan', { ...(plan()[1]), steps: [...(plan()[1].steps as object[]), { id: 'f1', round: 2, question: 'Since when?', sources: ['web'], depth: 'lookup' }] }],
        ]);
        render(<ResearchCard raw={view} />);
        expect(headline()).toHaveTextContent('Checking for gaps…');
        expect(within(screen.getByTestId('research-steps')).getAllByRole('listitem')[2]).toHaveTextContent('Follow-up');
    });

    it('writing: the steps fold to a summary line', () => {
        const view = viewFrom([
            started, plan(), ['swarm_worker_completed', { workerId: 's1', status: 'done' }], phase('write'),
        ]);
        render(<ResearchCard raw={view} />);
        expect(headline()).toHaveTextContent('Writing the answer…');
        expect(screen.queryByTestId('research-steps')).toBeNull();
        expect(card()).toHaveTextContent('1 of 2 questions done');
    });

    it('the elapsed time ticks every second while it runs', () => {
        vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] });
        vi.setSystemTime(T0);
        render(<ResearchCard raw={viewFrom([started, phase('plan')], T0)} />);
        expect(screen.getByTestId('research-elapsed')).toHaveTextContent('0 s');
        act(() => { vi.advanceTimersByTime(3000); });
        expect(screen.getByTestId('research-elapsed')).toHaveTextContent('3 s');
        act(() => { vi.advanceTimersByTime(62_000); });
        expect(screen.getByTestId('research-elapsed')).toHaveTextContent('1 min 5 s');
        expect(screen.getByTestId('research-elapsed')).toHaveClass('tabular-nums');
    });

    it('uses no coloured background and no inline style', () => {
        const { container } = render(<ResearchCard raw={researching()} />);
        expect(container.querySelector('[style]')).toBeNull();
        expect(container.innerHTML).not.toMatch(/\bbg-(?!\[var)/);
    });
});

describe('Show activity', () => {
    it('opens the run beside the chat by its run id', async () => {
        const user = userEvent.setup();
        const beside = besideTheChat();
        try {
            render(<ResearchCard raw={researching()} />);
            await user.click(screen.getByRole('button', { name: 'Show activity' }));
            expect(beside.opened).toEqual([{ name: 'Investigation: VAT on e-bikes', research: { runId: 'run-1', title: 'Investigation: VAT on e-bikes' } }]);
            expect(screen.queryByRole('dialog')).toBeNull();
        } finally {
            beside.done();
        }
    });

    it('opens a drawer on the right where the chat has no place beside it', async () => {
        const user = userEvent.setup();
        render(<ResearchCard raw={finished()} />);
        await user.click(screen.getByRole('button', { name: 'Show activity' }));
        const drawer = await screen.findByRole('dialog');
        expect(within(drawer).getByText('Investigation: VAT on e-bikes')).toBeInTheDocument();
        expect(within(drawer).getByRole('heading', { name: 'Which VAT rate applies to e-bikes?' })).toBeInTheDocument();
    });
});

describe('the Investigate card once it ended', () => {
    it('done: one line that folds open to the plan and the notes', async () => {
        const user = userEvent.setup();
        render(<ResearchCard raw={finished()} />);
        expect(card()).toHaveTextContent('Investigated 2 questions in 1 min 15 s');
        expect(screen.getByTestId('research-counters')).toHaveTextContent('12 sources found · 5 read');
        const toggle = screen.getByRole('button', { name: 'Show plan' });
        expect(toggle).toHaveAttribute('aria-expanded', 'false');
        expect(screen.queryByTestId('research-steps')).toBeNull();
        await user.click(toggle);
        expect(screen.getByRole('button', { name: 'Hide plan' })).toHaveAttribute('aria-expanded', 'true');
        expect(within(screen.getByTestId('research-steps')).getAllByRole('listitem')).toHaveLength(2);
        const notes = screen.getByTestId('research-notes');
        expect(notes).toHaveTextContent('Check: 1 follow-up question added');
        expect(notes).toHaveTextContent('Sources disagree');
        expect(notes).toHaveTextContent('Two sites give different dates');
        await user.click(screen.getByRole('button', { name: 'Hide plan' }));
        expect(screen.queryByTestId('research-steps')).toBeNull();
    });

    it('done: a single question reads in the singular, limits are named', async () => {
        const user = userEvent.setup();
        const view = finished({ limitsHit: ['time', 'tokens'] });
        render(<ResearchCard raw={{ ...view, steps: view.steps.slice(0, 1) }} />);
        expect(card()).toHaveTextContent('Investigated 1 question in 1 min 15 s');
        await user.click(screen.getByRole('button', { name: 'Show plan' }));
        expect(screen.getByTestId('research-notes')).toHaveTextContent('Stopped early: the time limit was reached');
        expect(screen.getByTestId('research-notes')).toHaveTextContent('Stopped early: the usage limit was reached');
    });

    it.each<[string, ResearchView['citations'], string]>([
        ['one link not among the sources', { links: 3, matched: 2, unmatched: ['https://x'] }, '1 link in the answer is not among the sources read'],
        ['several', { links: 5, matched: 2, unmatched: ['https://x', 'https://y', 'https://z'] }, '3 links in the answer are not among the sources read'],
        ['every link matched', { links: 2, matched: 2, unmatched: [] }, 'Every link in the answer comes from the sources read'],
    ])('the citation note: %s', async (_name, citations, text) => {
        const user = userEvent.setup();
        render(<ResearchCard raw={finished({ citations })} />);
        await user.click(screen.getByRole('button', { name: 'Show plan' }));
        expect(screen.getByTestId('research-citations')).toHaveTextContent(text);
    });

    it('no citation note when the answer has no links', async () => {
        const user = userEvent.setup();
        render(<ResearchCard raw={finished({ citations: { links: 0, matched: 0, unmatched: [] } })} />);
        await user.click(screen.getByRole('button', { name: 'Show plan' }));
        expect(screen.queryByTestId('research-citations')).toBeNull();
    });

    it('failed: the headline and every step\'s status, no spinner left', () => {
        const view = endResearchView(researching(), 'failed', T0 + 9000);
        const { container } = render(<ResearchCard raw={view} />);
        expect(headline()).toHaveTextContent('The investigation failed');
        expect(within(screen.getByTestId('research-steps')).getAllByRole('listitem').map(s => s.getAttribute('data-status'))).toEqual(['failed', 'failed']);
        expect(container.querySelector('.animate-spin')).toBeNull();
    });

    it('stopped: the headline and what finished, no spinner left', () => {
        const live = viewFrom([
            started, plan(), phase('research'),
            ['swarm_worker_completed', { workerId: 's1', status: 'done', findings: 'x' }],
            ['swarm_worker_started', { workerId: 's2', stepId: 's2' }],
        ]);
        const { container } = render(<ResearchCard raw={endResearchView(live, 'stopped', T0 + 5000)} />);
        expect(headline()).toHaveTextContent('Stopped');
        expect(within(screen.getByTestId('research-steps')).getAllByRole('listitem').map(s => s.getAttribute('data-status'))).toEqual(['done', 'stopped']);
        expect(container.querySelector('.animate-spin')).toBeNull();
    });

    it.each([
        ['answer', '', 'No new research needed: answered from the conversation'],
        ['answer', 'no_sources', 'Nothing was looked up: web search is off and no sources are available'],
        ['clarify', '', 'A few questions first'],
    ])('mode %s (%s): one line', (mode, reason, text) => {
        render(<ResearchCard raw={finished({ mode: mode as ResearchView['mode'], reason: reason || null, steps: [] })} />);
        expect(headline()).toHaveTextContent(text);
        expect(screen.queryByRole('button')).toBeNull();
    });

    it('a run of the earlier version: its name, and the researchers\' notes behind a toggle', async () => {
        const user = userEvent.setup();
        const v1 = {
            state: 'done', swarmId: 'research', phases: [], phaseStates: {}, startedAt: 1, durationMs: 9000,
            workers: { r1: { workerId: 'r1', role: 'researcher', name: 'Market facts', status: 'done', content: 'Prices rose.' } },
        };
        render(<ResearchCard raw={v1} />);
        const toggle = screen.getByRole('button', { name: 'Research (earlier version)' });
        expect(screen.queryByText('Prices rose.')).toBeNull();
        await user.click(toggle);
        expect(toggle).toHaveAttribute('aria-expanded', 'true');
        expect(screen.getByText('Prices rose.')).toBeInTheDocument();
        expect(screen.queryByTestId('research-run-stats')).toBeNull();
    });

    it('draws nothing for junk', () => {
        const { container } = render(<ResearchCard raw={{ hello: 1 }} />);
        expect(container).toBeEmptyDOMElement();
    });
});
