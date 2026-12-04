import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { withQueryClient } from '@/test/queryWrapper';
import SharedWith, { sharedByReader } from './SharedWith';

const request = vi.fn();
const json = (body: unknown) => new Response(JSON.stringify(body), { headers: { 'Content-Type': 'application/json' } });

/** "Shared with colleagues" names the colleague, or counts them and names them on hover, and opens Share on a click. */
const row = { id: 'd1', docType: 'file', userId: 'me', projectId: null, audience: 'restricted' as const };

beforeEach(() => {
    request.mockReset().mockImplementation(async (url: string) => json(String(url).endsWith('/principals')
        ? { users: [{ id: 'bob', name: 'Beheerder Testkantoor' }], groups: [{ id: 'fin', name: 'Financiën' }] }
        : { sharing: { audience: 'restricted', sharedUserIds: ['bob'], sharedGroups: ['fin'], organizationId: 'o1' } }));
    vi.stubGlobal('fetch', request);
});
afterEach(() => { vi.unstubAllGlobals(); });

describe('SharedWith', () => {
    it('with more than one, the label counts them and the tooltip names the people and groups', async () => {
        const user = userEvent.setup();
        render(withQueryClient(<SharedWith row={row} label="Shared with colleagues" onShare={vi.fn()} />));
        const button = await screen.findByRole('button', { name: 'Shared with 2 colleagues' });
        await user.hover(button);
        expect(await screen.findByRole('tooltip')).toHaveTextContent('Shared with Beheerder Testkantoor, Financiën. Click to change.');
    });

    it('with one colleague, the label names them and the tooltip says what they may do', async () => {
        request.mockImplementation(async (url: string) => json(String(url).endsWith('/principals')
            ? { users: [{ id: 'bob', name: 'Beheerder Testkantoor' }], groups: [] }
            : { sharing: { audience: 'restricted', sharedUserIds: ['bob'], sharedGroups: [], access: 'view', organizationId: 'o1' } }));
        const user = userEvent.setup();
        render(withQueryClient(<SharedWith row={row} label="Shared with colleagues" onShare={vi.fn()} />));
        const button = await screen.findByRole('button', { name: 'Shared with Beheerder Testkantoor' });
        await user.hover(button);
        expect(await screen.findByRole('tooltip')).toHaveTextContent('Shared with Beheerder Testkantoor, to read. Click to change.');
    });

    it('a click opens Share for the document', async () => {
        const user = userEvent.setup();
        const onShare = vi.fn();
        render(withQueryClient(<SharedWith row={row} label="Shared with colleagues" onShare={onShare} />));
        await user.click(screen.getByRole('button', { name: /^Shared with/ }));
        expect(onShare).toHaveBeenCalledWith(row);
    });

    it('is only for a document the reader shares, outside a project', () => {
        expect(sharedByReader(row, 'me')).toBe(true);
        expect(sharedByReader({ ...row, audience: 'private' }, 'me')).toBe(false);
        expect(sharedByReader(row, 'someone-else')).toBe(false);
        expect(sharedByReader({ ...row, projectId: 'p1' }, 'me')).toBe(false);
    });
});
