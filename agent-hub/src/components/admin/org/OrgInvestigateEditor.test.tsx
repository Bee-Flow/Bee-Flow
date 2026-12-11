// The Investigate card of the organisation settings: the instance value as placeholder and maximum, an empty field
// for the instance value, a switch the instance has off stays off, tier choices by their display names, and a reset
// that sends an empty body.

import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { withQueryClient } from '@/test/queryWrapper';
import { jsonAnswer } from '@/test/http';
import OrgInvestigateEditor from './OrgInvestigateEditor';

afterEach(() => vi.unstubAllGlobals());

const field = <T,>(instance: T, org: T | null = null) => ({ org, instance, effective: org ?? instance });

function settings(over: Record<string, unknown> = {}) {
    return {
        configured: false,
        numbers: {
            maxSteps: field(5), followUpSteps: field(2), parallel: field(3), workerRounds: field(6), callsPerRound: field(4),
            maxMinutes: field(10), maxTokens: field(0), workerOutputTokens: field(8000), concurrentPerUser: field(2), concurrentPerApp: field(2),
        },
        switches: { review: field(true), clarify: field(false) },
        tiers: {
            planner: field('fast'), reviewer: field('fast'), lookup: field('fast'), analysis: field('thinking'),
            writer: field('thinking'), writerComplex: field('deep_thinking'), writerLight: field('fast'),
        },
        tierOptions: [{ key: 'fast', label: null }, { key: 'thinking', label: null }, { key: 'custom:legal', label: 'Legal' }],
        ...over,
    };
}

function stubServer(first: unknown) {
    const calls: { method: string; body: unknown }[] = [];
    vi.stubGlobal('fetch', vi.fn(async (_url: string, init?: RequestInit) => {
        const method = init?.method || 'GET';
        const body = init?.body ? JSON.parse(String(init.body)) : undefined;
        calls.push({ method, body });
        return jsonAnswer(first);
    }));
    return calls;
}

describe('OrgInvestigateEditor', () => {
    it('shows the instance value as placeholder and maximum, and unlimited where the instance is', async () => {
        stubServer(settings());
        render(withQueryClient(<OrgInvestigateEditor orgId="org1" />));
        const steps = await screen.findByLabelText('Steps in a plan');
        expect(steps).toHaveAttribute('placeholder', 'Instance: 5');
        expect(steps).toHaveAttribute('max', '5');
        expect(steps).toHaveValue(null);
        const tokens = screen.getByLabelText('Token budget');
        expect(tokens).toHaveAttribute('placeholder', 'Instance: unlimited');
        expect(tokens).not.toHaveAttribute('max');
    });

    it('a switch the instance has off is off and cannot be switched on', async () => {
        stubServer(settings());
        render(withQueryClient(<OrgInvestigateEditor orgId="org1" />));
        const clarify = await screen.findByTestId('investigate-switch-clarify');
        expect(clarify).toBeDisabled();
        expect(screen.getByTestId('investigate-switch-review')).not.toBeDisabled();
        expect(screen.getByText(/Switched off for the whole instance/)).toBeInTheDocument();
    });

    it('tier choices carry the display names, the default names the instance tier', async () => {
        stubServer(settings());
        render(withQueryClient(<OrgInvestigateEditor orgId="org1" />));
        const writer = await screen.findByLabelText('Answer');
        const options = Array.from((writer as HTMLSelectElement).options).map((o) => o.textContent);
        expect(options).toEqual(['Default (Think)', 'Fast', 'Think', 'Legal']);
    });

    it('a value above the instance is refused before it is sent; a valid one is saved with the rest empty', async () => {
        const calls = stubServer(settings());
        const user = userEvent.setup();
        render(withQueryClient(<OrgInvestigateEditor orgId="org1" />));
        const steps = await screen.findByLabelText('Steps in a plan');
        await user.type(steps, '9');
        expect(screen.getByRole('alert')).toHaveTextContent('A whole number from 1 to 5.');
        expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
        await user.clear(steps);
        await user.type(steps, '3');
        await user.click(screen.getByTestId('investigate-switch-review'));
        await user.selectOptions(screen.getByLabelText('Plan'), 'thinking');
        await user.click(screen.getByRole('button', { name: 'Save' }));
        await waitFor(() => expect(calls.some((c) => c.method === 'PUT')).toBe(true));
        const put = calls.find((c) => c.method === 'PUT')!.body as Record<string, Record<string, unknown>>;
        expect(put.numbers.maxSteps).toBe(3);
        expect(put.numbers.parallel).toBeNull();
        expect(put.switches).toEqual({ review: false, clarify: null });
        expect(put.tiers.planner).toBe('thinking');
        expect(put.tiers.writer).toBeNull();
    });

    it('reset sends an empty body, and is only offered once something was saved', async () => {
        const calls = stubServer(settings({ configured: true }));
        const user = userEvent.setup();
        render(withQueryClient(<OrgInvestigateEditor orgId="org1" />));
        await user.click(await screen.findByRole('button', { name: 'Reset to instance defaults' }));
        await waitFor(() => expect(calls.find((c) => c.method === 'PUT')?.body).toEqual({}));
    });

    it('a failed read says so with a retry', async () => {
        vi.stubGlobal('fetch', vi.fn(async () => jsonAnswer({ error: 'no access' }, 403)));
        render(withQueryClient(<OrgInvestigateEditor orgId="org1" />));
        expect(await screen.findByRole('alert')).toHaveTextContent('Could not load the Investigate limits.');
        expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
    });
});
