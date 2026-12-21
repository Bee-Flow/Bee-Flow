import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import { checkOutcome } from '@/hooks/appBuilderStream/checkOutcome';
import { EditorChromeContext } from '../editor/EditorChromeContext';
import CheckOutcomeLine from './CheckOutcomeLine';

it('opens Tests for the last isolated check and distinguishes a later change from a new pass', async () => {
    const current = vi.fn();
    const value = { verdict: 'passed', summary: { total: 1, passed: 1 }, scope: 'component', changed: true };
    const show = (disabled: boolean) => (
        <EditorChromeContext.Provider value={{ openTests: current }}>
            <CheckOutcomeLine value={value} disabled={disabled} />
        </EditorChromeContext.Provider>
    );
    const view = render(show(true));
    expect(screen.getByText('Latest component test')).toBeInTheDocument();
    expect(screen.getByText('Passed')).toBeInTheDocument();
    expect(screen.getByText(/changed after this check/)).toBeInTheDocument();
    const link = screen.getByRole('button', { name: 'Open tests' });
    expect(link).toBeDisabled();
    view.rerender(show(false));
    await userEvent.click(link);
    expect(current).toHaveBeenCalledOnce();
});

it('reports test failures, incomplete runs and no checks without exposing a sample answer', () => {
    const event = { verdict: 'failed', scope: 'full', summary: { passed: 1, total: 2 }, text: 'sample answer' };
    const view = render(<CheckOutcomeLine value={event} disabled={false} />);
    expect(screen.getByText(/Needs attention/)).toHaveTextContent('1 of 2 passed');
    expect(JSON.stringify(checkOutcome(event))).not.toContain('sample answer');
    view.rerender(<CheckOutcomeLine value={{ ...event, verdict: 'infra' }} disabled={false} />);
    expect(screen.getByText(/Check incomplete/)).toBeInTheDocument();
    view.rerender(<CheckOutcomeLine value={{ verdict: null }} disabled={false} />);
    expect(view.container).toBeEmptyDOMElement();
    expect(checkOutcome({ verdict: 'almost', summary: {} })).toBe(null);
});

it('separates checks on a private proposal from tests on a saved version', () => {
    const value = { verdict: 'passed', summary: { total: 1, passed: 1 }, scope: 'component' };
    const show = (proposal: string) => (
        <EditorChromeContext.Provider value={{ openTests: vi.fn() }}>
            <CheckOutcomeLine value={{ ...value, proposal }} disabled={false} />
        </EditorChromeContext.Provider>
    );
    const view = render(show('saved'));
    expect(screen.getByText('Tests on the proposed changes')).toBeInTheDocument();
    expect(screen.getByText(/Run tests on the saved version/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Open tests' })).toBeVisible();
    view.rerender(show('discarded'));
    expect(screen.getByRole('status')).toHaveTextContent('Changes not applied · 1/1 passed');
    expect(screen.queryByText('Passed')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Open tests' })).toBeNull();
    expect(screen.queryByText(/Run tests on the saved version/)).toBeNull();
    expect(screen.getByText(/discarded proposal/)).toBeInTheDocument();
});

it('summarises several provisional checks once and keeps the release step visible', () => {
    const value = { verdict: 'passed', summary: { total: 3, passed: 3 }, proposal: 'saved', scope: 'full' };
    render(<CheckOutcomeLine value={value} disabled={false} />);
    expect(screen.getByText('3 of 3 passed')).toBeVisible();
    expect(screen.getByText(/Run tests on the saved version/)).toBeVisible();
    expect(screen.getByRole('status')).not.toHaveTextContent(/Passed ·/);
});
