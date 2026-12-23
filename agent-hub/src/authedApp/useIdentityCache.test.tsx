import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import { expect, it } from 'vitest';
import { useIdentityCache } from './useIdentityCache';

it('withholds cached rows on a same-user organisation switch, including the first render', async () => {
    const cache = new QueryClient();
    const seen: string[] = [];
    const key = ['projects'];
    cache.setQueryData(key, 'previous');
    function List({ org }: { org: string }) {
        const { data } = useQuery({ queryKey: key, queryFn: async () => org, staleTime: Infinity });
        if (data) seen.push(org + '/' + data);
        return <span>{data}</span>;
    }
    function Session({ org }: { org: string }) {
        const ready = useIdentityCache('ada:' + org, cache);
        return ready ? <List org={org} /> : null;
    }
    const show = (org: string) => <QueryClientProvider client={cache}><Session org={org} /></QueryClientProvider>;
    const { rerender, unmount } = render(show('previous'));
    expect(screen.getByText('previous')).toBeTruthy();
    rerender(show('current'));
    expect(await screen.findByText('current')).toBeTruthy();
    expect(seen).not.toContain('current/previous');
    unmount();
    cache.clear();
});
