import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { testQueryClient, withQueryClient } from '@/test/queryWrapper';
import { setDemoTransport } from '@/utils/helpers';
import StudioCodeVendorsEditor from './StudioCodeVendorsEditor';

const release = {
    name: 'date-fns', version: '4.4.0', license: 'MIT', mode: 'bundle', integrity: 'sha512-fixture',
    revision: 'sha256:' + 'b'.repeat(64), dependencies: [],
};
const check = {
    id: 'check-2', at: '2026-12-01T10:00:00Z', revision: release.revision, stage: 'passed',
    toolchain: 'typescript-7+vite-8', ok: true, bundle: 'sha256-test',
};
function response(data: Record<string, unknown> = {}) {
    return Response.json({ vendors: [{
        name: release.name, major: 4, off: null, offered: false, release,
        previous: { version: '4.1.0', revision: 'old' }, ...data,
    }] });
}

const vendors = (off: Record<string, 'instance' | 'env'> = {}) => ['zod', 'date-fns', '@tanstack/react-virtual', 'recharts'].map((name) => ({ name, major: 4, offered: true, off: off[name] ?? null, problem: null }));

describe('the administrator\'s switches of the fixed package', () => {
    afterEach(() => setDemoTransport(null));

    it('reviews an update, tests it and approves only the exact revision with its successful result', async () => {
        const user = userEvent.setup();
        const seen: Array<{ url: string; method: string; body: unknown }> = [];
        setDemoTransport(async (url, init) => {
            const method = String(init?.method ?? 'GET');
            if (method === 'GET') return response();
            seen.push({ url: String(url), method, body: JSON.parse(String(init?.body)) });
            return response({ offered: method === 'PUT', check });
        });
        render(withQueryClient(<StudioCodeVendorsEditor />, testQueryClient()));
        const allow = await screen.findByRole('checkbox', { name: 'Allow date-fns' });
        expect(allow).toBeDisabled();
        expect(allow).not.toBeChecked();
        expect(screen.getByText('Previously approved version 4.1.0')).toBeVisible();
        await user.click(screen.getByText('Review package details'));
        expect(screen.getByText('MIT')).toBeVisible();
        expect(screen.getByText(release.integrity)).toBeVisible();
        expect(screen.getByText(release.revision)).toBeVisible();
        await user.click(screen.getByRole('button', { name: 'Test date-fns 4.4.0' }));
        await waitFor(() => expect(allow).toBeEnabled());
        expect(allow).not.toBeChecked();
        expect(screen.getByText(check.toolchain)).toBeVisible();
        expect(seen).toEqual([{
            url: expect.stringContaining('/vendors/test'), method: 'POST',
            body: { name: release.name, revision: release.revision },
        }]);
        await user.click(allow);
        await waitFor(() => expect(allow).toBeChecked());
        expect(seen[1]?.body).toEqual({ name: release.name, off: false, revision: release.revision, checkId: check.id });
    });

    it('keeps approval disabled for a different version and explains a failed rendering check', async () => {
        setDemoTransport(async (_url, init) => response({
            check: init?.method === 'POST' ? { ...check, ok: false, stage: 'runtime' } : { ...check, revision: 'old' },
        }));
        render(withQueryClient(<StudioCodeVendorsEditor />, testQueryClient()));
        const allow = await screen.findByRole('checkbox', { name: 'Allow date-fns' });
        expect(allow).toBeDisabled();
        await userEvent.click(screen.getByRole('button', { name: 'Test date-fns 4.4.0' }));
        expect(await screen.findByRole('alert')).toHaveTextContent('The rendering test failed.');
        expect(allow).toBeDisabled();
    });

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
