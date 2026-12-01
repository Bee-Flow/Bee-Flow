import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import AgentsPage from './AgentsPage';

describe('the Agents page', () => {
    it('is a normal page: a header with the title, underline tabs, and no close X', async () => {
        render(<AgentsPage agents={<p>agent shelf</p>} skills={<p>skill shelf</p>} />);
        expect(screen.getByRole('heading', { level: 1, name: 'Agents' })).toBeTruthy();
        expect(screen.queryByRole('button', { name: /close/i })).toBeNull();
        expect(screen.getByText('agent shelf')).toBeTruthy();
        await userEvent.click(screen.getByRole('tab', { name: 'Skills' }));
        expect(screen.getByText('skill shelf')).toBeTruthy();
        expect(screen.getByRole('tab', { name: 'Skills' })).toHaveAttribute('aria-selected', 'true');
    });

    it('has its tabs straight under the header and the explainer under them', () => {
        render(<AgentsPage agents={null} skills={null} />);
        const tabs = screen.getByRole('tablist').parentElement as HTMLElement;
        expect(tabs.previousElementSibling).toBe(screen.getByTestId('page-header'));
        expect(tabs.nextElementSibling).toContainElement(screen.getByTestId('agents-explainer'));
    });

    it('offers New agent only to someone who may make one', async () => {
        const onNewAgent = vi.fn();
        const { unmount } = render(<AgentsPage agents={null} skills={null} onNewAgent={onNewAgent} />);
        await userEvent.click(screen.getByTestId('agents-new-agent'));
        expect(onNewAgent).toHaveBeenCalled();
        unmount();
        render(<AgentsPage agents={null} skills={null} />);
        expect(screen.queryByTestId('agents-new-agent')).toBeNull();
    });
});
