import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { testQueryClient, withQueryClient } from '@/test/queryWrapper';
import { setDemoTransport } from '@/utils/helpers';
import StudioCodeVendorsEditor from './StudioCodeVendorsEditor';

const vendors = (off: Record<string, 'instance' | 'env'> = {}) => ['zod', 'date-fns', '@tanstack/react-virtual', 'recharts'].map((name) => ({ name, major: 4, offered: true, off: off[name] ?? null, problem: null }));

describe('the administrator\'s switches of the fixed package', () => {
    afterEach(() => setDemoTransport(null));

    it('lists the four libraries and turns one off with a call to the server', async () => {
        const seen: Array<{ method: string; body: unknown }> = [];
        setDemoTransport(async (_url, init) => {
            const method = String(init?.method ?? 'GET');
            const body = typeof init?.body === 'string' ? JSON.parse(init.body) : null;
            seen.push({ method, body });
            return new Response(JSON.stringify({ vendors: vendors(method === 'PUT' ? { zod: 'instance' } : {}) }), { status: 200, headers: { 'Content-Type': 'application/json' } });
        });
        render(withQueryClient(<StudioCodeVendorsEditor />, testQueryClient()));
        const box = await screen.findByRole('checkbox', { name: 'Allow zod' });
        expect(box).toBeChecked();
        expect(screen.getAllByRole('checkbox')).toHaveLength(4);
        await userEvent.click(box);
        await waitFor(() => expect(screen.getByRole('checkbox', { name: 'Allow zod' })).not.toBeChecked());
        expect(seen.find((r) => r.method === 'PUT')?.body).toEqual({ name: 'zod', off: true });
        expect(screen.getByText('Off: a build that imports it is refused.')).toBeInTheDocument();
    });

    it('a library the server settings turn off cannot be turned on here', async () => {
        setDemoTransport(async () => new Response(JSON.stringify({ vendors: vendors({ recharts: 'env' }) }), { status: 200, headers: { 'Content-Type': 'application/json' } }));
        render(withQueryClient(<StudioCodeVendorsEditor />, testQueryClient()));
        const box = await screen.findByRole('checkbox', { name: 'Allow recharts' });
        expect(box).toBeDisabled();
        expect(screen.getByText('Turned off in the server settings.')).toBeInTheDocument();
    });
});
