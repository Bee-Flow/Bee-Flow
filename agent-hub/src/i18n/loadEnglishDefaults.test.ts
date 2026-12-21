// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import { namespacesForDemo } from '../demo/demoNamespaces';
import EN_DEFAULTS from './en-defaults';
import { loadEnNamespaces } from './enNamespaces';
import { loadEnglishDefaults } from './loadEnglishDefaults';

describe('English fallback for the current page', () => {
    afterEach(() => vi.unstubAllGlobals());

    it('loads the full dictionary for the app, even after viewing a scoped demo', async () => {
        vi.stubGlobal('window', { location: { pathname: '/__demo__/support' } });
        const demo = await loadEnglishDefaults();
        expect(Object.keys(demo).length).toBeGreaterThan(0);
        expect(demo).toEqual(await loadEnNamespaces(namespacesForDemo('support')!));
        expect(Object.keys(demo).length).toBeLessThan(Object.keys(EN_DEFAULTS).length);
        vi.stubGlobal('window', { location: { pathname: '/app/settings' } });
        expect(await loadEnglishDefaults()).toBe(EN_DEFAULTS);
    });
});
