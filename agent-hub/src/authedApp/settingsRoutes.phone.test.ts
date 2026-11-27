import { describe, expect, it } from 'vitest';
import { settingsPathNamesSection } from './settingsRoutes';

/**
 * On a phone, Settings is a list first and a section's page second. An address
 * that names a section opens that page; it used to show the list with the row
 * highlighted and no page at all.
 */
describe('settingsPathNamesSection', () => {
    it.each([
        '/app/settings/appearance',
        '/app/settings/memory/',
        '/app/settings/organisation/compliance',
        '/app/settings/account/license',
    ])('%s names a section', (path) => {
        expect(settingsPathNamesSection(path)).toBe(true);
    });

    it.each(['/app/settings', '/app/settings/', '/app', '/app/documents/settings', ''])('%s does not', (path) => {
        expect(settingsPathNamesSection(path)).toBe(false);
    });
});
