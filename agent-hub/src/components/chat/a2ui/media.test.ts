import { describe, expect, it } from 'vitest';
import { a2uiMedia } from './media';

describe('a2uiMedia', () => {
    it("resolves this server's /api/ paths against the API base, as the rest of the chat does", () => {
        expect(a2uiMedia('/api/storage/file/abc', '/apps/app_api/proxy/bee_flow')).toEqual({ src: '/apps/app_api/proxy/bee_flow/api/storage/file/abc', trusted: true });
        expect(a2uiMedia(' /api/storage/file/abc ', '')).toEqual({ src: '/api/storage/file/abc', trusted: true });
    });

    it('keeps an https address as sent; one on another host waits for the reader', () => {
        expect(a2uiMedia('https://images.example/a.png', '/embed')).toEqual({ src: 'https://images.example/a.png', trusted: false });
    });

    it('checks the address as sent against the allow-list, before any prefix', () => {
        expect(a2uiMedia('', '/embed')).toBeNull();
        expect(a2uiMedia('http://images.example/a.png', '/embed')).toBeNull();
        expect(a2uiMedia('/static/a.png', '/embed')).toBeNull();
        expect(a2uiMedia('/api/../secret', '/embed')).toBeNull();
        expect(a2uiMedia('javascript:alert(1)', '/embed')).toBeNull();
    });
});
