/**
 * The drafts of a mail assignment in its history: the counts, each draft's subject and fate, the figures to check,
 * and the Outlook link only while the draft waits. The API answers through a stubbed fetch.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { TranslateFn } from '@/hooks/useTranslation';
import CoworkTaskDrafts, { totalsLine } from './CoworkTaskDrafts';

const OVERVIEW = {
    drafts: [
        { runId: 'r1', startedAt: '2026-11-30T10:00:00Z', subject: 'Vraag over factuur', webLink: 'https://outlook/D1', inThread: true, unverified: ['15'], status: 'waiting' },
        { runId: 'r2', startedAt: '2026-11-29T10:00:00Z', subject: 'Offerte', webLink: 'https://outlook/D2', inThread: true, unverified: [], status: 'sent_edited' },
    ],
    totals: { drafts: 2, waiting: 1, sentUnchanged: 0, sentEdited: 1, gone: 0, withFiguresToCheck: 1 },
};

const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });

afterEach(() => { vi.unstubAllGlobals(); });

const t = ((key: string, fallback?: string, vars?: Record<string, unknown>) =>
    (fallback ?? key).replace(/\{(\w+)\}/g, (_, k) => String(vars?.[k] ?? ''))) as TranslateFn;

describe('<CoworkTaskDrafts>', () => {
    it('leaves out the zeros in the counts', () => {
        expect(totalsLine({ drafts: 3, waiting: 1, sentUnchanged: 2, sentEdited: 0, gone: 0, withFiguresToCheck: 0 }, t)).toBe('3 drafts · 2 sent as written · 1 in Drafts');
    });

    it('lists the drafts with their fate, the figures to check, and a link only for a waiting one', async () => {
        vi.stubGlobal('fetch', vi.fn(async (url: string) => json(String(url).includes('/mail-drafts') ? OVERVIEW : { items: [] })));
        render(<QueryClientProvider client={new QueryClient()}><CoworkTaskDrafts item={{ id: 'c1', title: 'Brand A', agentId: 'A', prompt: 'p', trigger: null }} t={t} /></QueryClientProvider>);
        expect(await screen.findByText('Vraag over factuur')).toBeInTheDocument();
        expect(screen.getByTestId('cowork-task-drafts-totals')).toHaveTextContent('2 drafts · 1 sent after changes · 1 in Drafts');
        expect(screen.getByTestId('cowork-task-draft-check')).toHaveTextContent('Check: 15 (not in the mail)');
        const links = screen.getAllByRole('link', { name: 'Open in Outlook' });
        expect(links.map(a => a.getAttribute('href'))).toEqual(['https://outlook/D1']);
        expect(screen.getByText('Sent after changes')).toBeInTheDocument();
    });
});
