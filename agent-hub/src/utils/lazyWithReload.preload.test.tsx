import { render, screen } from '@testing-library/react';
import { Suspense } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { preloadableLazy } from './lazyWithReload';

function Page({ name }: { name: string }) {
    return <p>{`Page ${name}`}</p>;
}

describe('preloadableLazy', () => {
    it('renders a page loaded ahead at once, without the fallback', async () => {
        const Lazy = preloadableLazy(async () => ({ default: Page }));
        await Lazy.preload();
        render(<Suspense fallback={<p>Loading</p>}><Lazy name="Documents" /></Suspense>);
        expect(screen.getByText('Page Documents')).toBeInTheDocument();
        expect(screen.queryByText('Loading')).toBeNull();
    });

    it('still loads a page that was not preloaded, behind the fallback', async () => {
        const Lazy = preloadableLazy(async () => ({ default: Page }));
        render(<Suspense fallback={<p>Loading</p>}><Lazy name="Meetings" /></Suspense>);
        expect(screen.getByText('Loading')).toBeInTheDocument();
        expect(await screen.findByText('Page Meetings')).toBeInTheDocument();
    });

    it('swallows a failed preload: opening the page loads it then', async () => {
        const importer = vi.fn<() => Promise<{ default: typeof Page }>>()
            .mockRejectedValueOnce(new Error('offline'))
            .mockResolvedValue({ default: Page });
        const Lazy = preloadableLazy(importer);
        await expect(Lazy.preload()).resolves.toBeUndefined();
        render(<Suspense fallback={<p>Loading</p>}><Lazy name="Cowork" /></Suspense>);
        expect(await screen.findByText('Page Cowork')).toBeInTheDocument();
    });
});
