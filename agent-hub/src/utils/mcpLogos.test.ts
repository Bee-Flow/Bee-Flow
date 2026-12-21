// @vitest-environment node
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { MCP_REGISTRY } from '@/config/mcpCatalog';
import { appEvidence } from '@/shared/mcp/apps.mts';
import { REMOTE_CATALOG } from '@/shared/mcp/catalog.mts';
import { bestLogoUrl } from './mcpLogos';
import catalogue from '@/i18n/en/mcp_catalog.generated.mjs';

describe('reviewed MCP catalogue', () => {
    it('serves every icon from a known local file with publisher attribution', () => {
        const get = (path: string) => readFileSync(new URL('../../public' + path, import.meta.url));
        const origins = get('/mcp-icons/SOURCES.md').toString('utf8');
        for (const service of [...MCP_REGISTRY, ...REMOTE_CATALOG]) {
            expect(catalogue).toHaveProperty(['mcp_catalog.' + service.id + '.description'], service.description);
            const url = bestLogoUrl(service);
            expect(url, service.name).toMatch(/^\/mcp-icons\/[a-z0-9_]+\.(?:png|ico|svg|jpg)$/);
            const bytes = get(url!);
            expect(bytes.byteLength).toBeGreaterThan(100);
            expect(origins).toContain('`' + url!.split('/').pop() + '`');
            if (url!.endsWith('.svg')) {
                expect(bytes.toString('utf8')).not.toMatch(/<(?:script|image|foreignObject|iframe|animate|set)\b|(?:href|src)="(?!#)|\son\w+=|url\((?!#)|@import|javascript:/i);
            }
        }
    });

    it('does not make the user visit registry, tracking or custom image URLs', () => {
        for (const value of ['https://example.test/a', '//example.org/x', '/mcp-icons/../secret', 'data:image/svg+xml,test', 'my.svg', 'constructor']) {
            expect(bestLogoUrl({ id: value, homepage: value, icon: value, repository: value })).toBeNull();
        }
        expect(bestLogoUrl({ id: 'github', icon: 'https://other.invalid/example' })).toMatch(/^\/mcp-icons\/github\./);
    });

    it('keeps command versions pinned and app evidence linked to secure sources', () => {
        for (const service of MCP_REGISTRY) {
            const info = appEvidence(service.id);
            if (info) expect(new URL(info.source).protocol).toBe('https:');
            if (service.transport !== 'stdio' || service.bundled) continue;
            expect(service.command, service.name).toBe('npx');
            expect(service.args?.some(arg => /@\d+\.\d+\.\d+$/.test(arg)), service.name).toBe(true);
        }
        for (const service of REMOTE_CATALOG) {
            expect(new URL(service.docsUrl).protocol).toBe('https:');
            if (appEvidence(service.id)?.kind === 'linked') expect(service.auth.style).toBe('none');
        }
        expect(appEvidence('drawio')?.kind).toBe('linked');
        expect(appEvidence('firecrawl')?.kind).toBe('resources');
        expect(appEvidence('unknown')).toBeUndefined();
    });
});
