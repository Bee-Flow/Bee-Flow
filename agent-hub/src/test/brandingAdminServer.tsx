// A fake of the branding endpoints the admin's Look page talks to, on the recording fetch: the stored server
// default (GET/PUT /api/branding/admin, PUT merges as brandingStore.setOrgDefault does), the wallpaper removal,
// and the admin's own theme the ThemeProvider reloads after each write. Plus a wrapper with the real
// ThemeProvider and a query client, so a test pins the requests the page really sends.

import type React from 'react';
import { QueryClientProvider } from '@tanstack/react-query';
import { ThemeProvider } from '@/components/appearance/ThemeContext';
import type { ThemeSettings } from '@/components/appearance/ThemeContext.types';
import { jsonResponse, stubRecordingFetch, type RecordedCall } from './recordingFetch';
import { makeTestQueryClient } from './render';

export interface FakeBranding {
    /** Every request, in order. */
    calls: RecordedCall[];
    /** The stored default as it is now. */
    stored: Partial<ThemeSettings>;
    /** The writes only (anything but a GET), as `METHOD path` with the body. */
    writes: () => Array<{ request: string; body: unknown }>;
}

/** Answer the branding endpoints from `initial`; with `failWrites`, every PUT answers 500 and stores nothing. */
export function fakeBrandingServer(initial: Partial<ThemeSettings>, { failWrites = false } = {}): FakeBranding {
    const stored: Partial<ThemeSettings> = { ...initial };
    const calls = stubRecordingFetch(({ method, url, body }) => {
        const path = new URL(url, 'http://localhost').pathname;
        if (path === '/api/branding/admin' && method === 'PUT') {
            if (failWrites) return jsonResponse({ error: 'Database unavailable' }, 500);
            Object.assign(stored, body);
            return jsonResponse(stored);
        }
        if (path === '/api/branding/admin') return jsonResponse(stored);
        if (path === '/api/branding/wallpaper' && method === 'DELETE') {
            stored.wallpaperUrl = null;
            return jsonResponse({ success: true });
        }
        if (path === '/api/branding/effective') return jsonResponse({ ...stored, source: 'admin' });
        return jsonResponse({ error: `unexpected ${method} ${path}` }, 404);
    });
    const writes = () => calls
        .filter((c) => c.method !== 'GET')
        .map((c) => ({ request: `${c.method} ${new URL(c.url, 'http://localhost').pathname}`, body: c.body }));
    return { calls, stored, writes };
}

/** The app's providers for the Look page: a query client and the real ThemeProvider (as a render `wrapper`). */
export function brandingWrapper() {
    const client = makeTestQueryClient();
    return function Wrapper({ children }: { children: React.ReactNode }) {
        return (
            <QueryClientProvider client={client}>
                <ThemeProvider>{children}</ThemeProvider>
            </QueryClientProvider>
        );
    };
}
