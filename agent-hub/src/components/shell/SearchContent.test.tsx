import { StrictMode } from 'react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { tParams } from '@/test/i18n';
import { SearchContent } from './SearchContent';
import { SEARCH_GROUPS } from './searchGroups';

const def = SEARCH_GROUPS.find(group => group.key === 'documents')!;
const snippet = '<img src="photo"> A & B <b>News</b>';
const row = { group: def.key, kind: 'documents', hit: { id: 'report', name: 'Report', snippet }, idx: 0 };
const groups = [{ def, rows: [row] }];

describe('shared search content', () => {
    it('renders excerpts as text and only marks literal matches', async () => {
        const view = (query: string) => <SearchContent mode="matches" t={tParams} groups={groups} query={query} open={vi.fn()} />;
        const { rerender } = render(view(''));
        const option = await screen.findByRole('option');
        for (const query of ['', '<b>', '&', 'amp']) {
            rerender(view(query));
            expect(option.textContent).toContain(snippet);
            expect(option.querySelector('img, b')).toBeNull();
            expect(option.querySelector('mark')?.textContent).toBe(query && snippet.includes(query) ? query : undefined);
        }
    });

    it('patches in place, uses current callbacks and cleans up on close in Strict Mode', async () => {
        const user = userEvent.setup();
        const first = vi.fn();
        const next = vi.fn();
        const view = (open: () => void) => (
            <StrictMode><SearchContent mode="matches" t={tParams} groups={groups} query="News" open={open} /></StrictMode>
        );
        const { rerender, unmount } = render(view(first));
        const option = await screen.findByRole('option');
        option.focus();
        rerender(view(next));
        expect(document.activeElement).toBe(option);
        await user.keyboard('{Enter}');
        expect(first).not.toHaveBeenCalled();
        expect(next).toHaveBeenCalledExactlyOnceWith(row);
        const host = option.parentElement?.parentElement;
        unmount();
        expect(host?.isConnected).toBe(false);
        expect(host?.childNodes.length).toBe(0);
    });

    it('keeps icon references local when the overlay opens over a results page', async () => {
        const results = <SearchContent mode="matches" t={tParams} groups={groups} query="News" open={vi.fn()} />;
        render(<>{results}{results}</>);
        const options = await screen.findAllByRole('option');
        expect(options).toHaveLength(2);
        const ids = options.map(option => option.querySelector('use')?.getAttribute('href')?.slice(1));
        expect(new Set(ids).size).toBe(2);
        for (const id of ids) expect(document.getElementById(id ?? '')?.querySelector('path')).toBeTruthy();
    });

    it('replaces term history with results without keeping the old controls', async () => {
        const pick = vi.fn();
        const { rerender } = render(<SearchContent mode="terms" t={tParams} recent={['Report']} onPick={pick} />);
        const user = userEvent.setup();
        await user.click(await screen.findByRole('button', { name: 'Report' }));
        expect(pick).toHaveBeenCalledExactlyOnceWith('Report');
        rerender(<SearchContent mode="matches" t={tParams} groups={groups} query="Report" open={vi.fn()} />);
        expect(screen.queryByRole('button', { name: 'Report' })).toBeNull();
        expect(screen.getAllByRole('option')).toHaveLength(1);
    });
});
