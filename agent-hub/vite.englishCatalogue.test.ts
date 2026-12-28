// @vitest-environment node
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { shareEnglishNamespaces } from './vite.englishCatalogue.mjs';

describe('production English fallback', () => {
    const plugin = shareEnglishNamespaces();
    const id = import.meta.dirname + '/src/i18n/en-defaults.js';
    it('reuses the large namespaces without changing any key, value or order', () => {
        const source = readFileSync(id, 'utf8');
        let output = plugin.transform(source, id)?.code;
        expect(output).toBeDefined();
        const rows = (text: string) => text.split('\n').filter(line => line.startsWith('    "'));
        expect(rows(output!).length).toBeLessThan(rows(source).length);
        for (const ns of ['learn', 'automations', 'compliance', 'cms_site', 'server_settings', 'admin', 'studio_apps_edit',
        'studio_files', 'studio_tests', 'studio_warehouse', 'studio_workspace', 'studio_apps_panels', 'studio_apps_bi', 'studio_apps_insp', 'studio_apps_runtime']) {
            const path = `./en/${ns}.generated.mjs`;
            const chunk = readFileSync(`${import.meta.dirname}/src/i18n/${path}`, 'utf8');
            expect(output).toContain(`import ${ns} from '${path}'`);
            expect(output).toContain(`    ...${ns},`);
            output = output!.replace(`    ...${ns},`, () => rows(chunk).join('\n'));
        }
        expect(rows(output!)).toEqual(rows(source));
    });
    it('shares only namespaces actually present and matches the entire prefix', () => {
        const input = '    "automations.open": "Open",\n    "automations_other.more": "More",';
        const code = plugin.transform(input, id)?.code;
        expect(code).toContain('    ...automations,');
        expect(code).toContain('    "automations_other.more": "More",');
        expect(code).not.toContain('import learn');
    });
    it('leaves other files and catalogues without shared namespaces untouched', () => {
        expect(plugin.apply).toBe('build');
        expect(plugin.transform('    "learn.example": "Lesson",', '/other.js')).toBeNull();
        expect(plugin.transform('    "learning.example": "Sample",', id)).toBeNull();
    });
});
