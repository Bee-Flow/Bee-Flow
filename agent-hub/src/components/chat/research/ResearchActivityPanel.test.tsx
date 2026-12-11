import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { describe, expect, it, vi } from 'vitest';
import type { ReactNode } from 'react';
import type { SideFileState } from '@/AgentHub/useSideFileState';
import { applyResearchEvent } from '@/hooks/useChatEngine/research/researchModel';
import SideFilePanel from '../sideFile/SideFilePanel';
import { sideFileState } from '../webResults/webResults.fixture';
import ResearchActivityPanel from './ResearchActivityPanel';
import { T0, finished, researching } from '@/hooks/useChatEngine/research/research.fixture';

const target = { runId: 'run-1', title: 'Investigation: VAT on e-bikes' };
const stateWith = (over: Partial<SideFileState> = {}) => sideFileState({ name: target.title, version: null, research: target }, over);
const message = (swarm: unknown, id = 'a1') => ({ id, role: 'assistant', content: '', swarm });
const step = (id: string) => screen.getByRole('region', { name: id });

const client = () => new QueryClient({ defaultOptions: { queries: { retry: false } } });
const Wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client()}>{children}</QueryClientProvider>;

describe('the activity of an Investigate run beside the chat', () => {
    it('opens in the file panel\'s place for a research target, with a heading and a close', async () => {
        const user = userEvent.setup();
        const close = vi.fn();
        render(<SideFilePanel state={stateWith({ close })} messages={[message(finished())]} conversationId="c1" />, { wrapper: Wrapper });
        const panel = screen.getByTestId('side-file-panel');
        expect(panel).toHaveAttribute('data-research');
        expect(panel).toHaveAccessibleName(target.title);
        expect(within(panel).getByRole('heading', { name: target.title, level: 2 })).toBeInTheDocument();
        await user.click(within(panel).getByRole('button', { name: 'Close' }));
        expect(close).toHaveBeenCalledTimes(1);
    });

    it('shows a summary, the run\'s numbers, the writer\'s tier and each step with its model', () => {
        render(<ResearchActivityPanel state={stateWith()} target={target} messages={[message(finished())]} />);
        expect(screen.getByText('Investigated 2 questions in 1 min 15 s')).toBeInTheDocument();
        expect(screen.getByTestId('research-run-stats')).toHaveTextContent(/6 model calls · 1[,.]?234 tokens/);
        expect(screen.getByText('Answer written with Deep Thinking')).toBeInTheDocument();
        const first = step('Which VAT rate applies to e-bikes?');
        expect(first).toHaveTextContent('Done · 4 s');
        expect(within(first).getByText('Web')).toBeInTheDocument();
        const second = step('Which exceptions exist?');
        expect(within(second).getByText('Your sources')).toBeInTheDocument();
        expect(second).toHaveTextContent('Nothing found for this question.');
        expect(second).toHaveTextContent('No notes came back');
        expect(screen.getByText('Two sites give different dates')).toBeInTheDocument();
    });

    it('renders the findings as markdown, so their links are anchors', () => {
        render(<ResearchActivityPanel state={stateWith()} target={target} messages={[message(finished())]} />);
        const link = within(step('Which VAT rate applies to e-bikes?')).getByRole('link', { name: 'the rules' });
        expect(link).toHaveAttribute('href', 'https://example.org/vat');
    });

    it('follows the live message by its run id', () => {
        const live = researching();
        const other = { ...finished(), runId: 'run-0' };
        const { rerender } = render(<ResearchActivityPanel state={stateWith()} target={target} messages={[message(other, 'a0'), message(live)]} />);
        const first = step('Which VAT rate applies to e-bikes?');
        expect(within(first).getByText('Searched: vat e-bike')).toBeInTheDocument();
        expect(first).toHaveTextContent('Working… · Fast · model-fast');
        const next = applyResearchEvent(live, 'swarm_worker_tool', {
            workerId: 's1', callId: 'c2', kind: 'read', toolName: 'read_url', label: 'example.org/vat', status: 'done', at: T0,
        }, T0);
        rerender(<ResearchActivityPanel state={stateWith()} target={target} messages={[message(other, 'a0'), message(next)]} />);
        expect(within(step('Which VAT rate applies to e-bikes?')).getByText('Read: example.org/vat')).toBeInTheDocument();
    });

    it('closes itself when the run\'s message is gone', () => {
        const close = vi.fn();
        const state = stateWith({ close });
        const { rerender } = render(<ResearchActivityPanel state={state} target={target} messages={[message(researching())]} />);
        expect(close).not.toHaveBeenCalled();
        rerender(<ResearchActivityPanel state={state} target={target} messages={[]} />);
        expect(close).toHaveBeenCalledTimes(1);
    });
});
