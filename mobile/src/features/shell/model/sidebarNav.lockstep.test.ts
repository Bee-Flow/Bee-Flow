/**
 * The drawer's fixed rows, held to the web sidebar (textual lockstep).
 *
 * agent-hub/src/components/shell/sidebar/SidebarNavigation.tsx draws New chat and
 * Search using icons from SidebarChrome.tsx; sidebar/sidebarNav.tsx builds the places
 * (`buildPlaces`: Agents, Cowork, Documents, Projects). The drawer's spec has
 * the same rows in the same order with the same keys and glyphs (model/nav.ts).
 * The files are read as TEXT.
 *
 * When this fails the web sidebar changed: move nav.ts (and the drawer) with
 * it. Don't loosen the test.
 */

import fs from 'node:fs';
import path from 'node:path';

import { CLIENT_DICT, SERVER_DICT, readDict } from '@/core/i18n/dictionaryText';

import { CORE_NAV, SECONDARY_NAV } from './nav';

const SIDEBAR = path.resolve(__dirname, '../../../../../agent-hub/src/components/shell/sidebar');
const navSrc = fs.readFileSync(path.join(SIDEBAR, 'sidebarNav.tsx'), 'utf8');
const chromeSrc = fs.readFileSync(path.join(SIDEBAR, 'SidebarChrome.tsx'), 'utf8');

const navigationSrc = fs.readFileSync(path.join(SIDEBAR, 'SidebarNavigation.tsx'), 'utf8');

interface WebRow {
    key: string;
    labelKey: string;
    icon: string;
}

/** The source of one top-level `function <name>(` up to its closing brace. */
function bodyOf(src: string, name: string): string {
    const start = src.indexOf(`function ${name}(`);
    if (start < 0) return '';
    const end = src.indexOf('\n}\n', start);
    return src.slice(start, end < 0 ? undefined : end);
}

/** `place('agents', t('shell.places.agents', 'Agents'), Bot, …)`, in order. */
const secondary: WebRow[] = [...bodyOf(navSrc, 'buildPlaces').matchAll(/place\('([a-z-]+)', t\('([^']+)'[^)]*\), (\w+),/g)].map((m) => ({
    key: m[1] as string,
    labelKey: m[2] as string,
    icon: m[3] as string,
}));

/** SidebarActions' two rows: New chat (`newChat`, the pen) and Search (`search`, the glass), in the order drawn. */
const icons = bodyOf(chromeSrc, 'SidebarActions');
const actions = bodyOf(navigationSrc, 'actionButtons');
const label = (name: string) => new RegExp(`const ${name} = t\\('([^']+)'`).exec(actions)?.[1] ?? '';
const core: WebRow[] = [
    { key: 'new-chat', labelKey: label('newChat'), icon: 'PenLine' },
    { key: 'search', labelKey: label('search'), icon: 'Search' },
].filter((row) => row.labelKey && icons.includes(`<${row.icon} id={prefix + '${row.key}'}`)
    && actions.includes(`IconUse({ id: prefix + '${row.key}'`));

describe('the web sidebar is readable at all', () => {
    it('found both lists', () => {
        expect(core.length).toBe(2);
        expect(icons).toContain('actionButtons(');
        expect([...actions.matchAll(/data-testid="sidebar-([a-z-]+)"/g)].map((match) => match[1])).toEqual(['new-chat', 'search']);
        expect(secondary.length).toBe(4);
    });
});

describe('the drawer against the web sidebar', () => {
    it('pins the same core rows, in order, with the same keys and glyphs', () => {
        expect(CORE_NAV.map(({ key, labelKey, icon }) => ({ key, labelKey, icon }))).toEqual(core);
    });

    it('lists the same secondary rows, in order, with the same keys and glyphs', () => {
        expect(SECONDARY_NAV.map(({ key, labelKey, icon }) => ({ key, labelKey, icon }))).toEqual(secondary);
    });
});

describe('the labels the drawer borrows', () => {
    const client = readDict(CLIENT_DICT);
    const server = readDict(SERVER_DICT);

    it.each([...CORE_NAV, ...SECONDARY_NAV].map((row) => [row.labelKey, row.labelFallback]))(
        '%s is in both dictionaries, and its English is the fallback',
        (key, fallback) => {
            expect({ client: client.has(key), server: server.has(key) }).toEqual({ client: true, server: true });
            expect(server.get(key)).toBe(fallback);
        },
    );
});
