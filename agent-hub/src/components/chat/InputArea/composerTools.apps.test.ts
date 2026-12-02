// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { buildComposerTools, type ComposerTool } from './composerTools';

/**
 * The Apps row of the composer's Tools menu is drawn for every organisation, whichever suite it works in, so
 * its hint names no provider: a person who works only in one suite must not read the names of another.
 */
const t = (_key: string, en: string) => en;

const PROVIDER_WORDS = /Google|Gmail|Drive|Outlook|Microsoft|OneDrive|Nextcloud|Fireflies/;

describe('the Apps row of the composer', () => {
    it('describes what the chat may reach without naming a provider', () => {
        const rows = buildComposerTools({
            t, onAttachClick: () => {}, canCreateMedia: false, canPickApps: true,
            canWebSearch: false, webSearchEnabled: false, webSearchBlocked: false, setWebSearchEnabled: () => {},
            showTierSlider: false, memoryMode: 'on', changeMemoryMode: () => {},
            appsOpen: false, setAppsOpen: () => {},
        } as unknown as Parameters<typeof buildComposerTools>[0]);
        const apps = rows.find((row): row is ComposerTool => !!row && row.id === 'apps');
        expect(apps?.hint).toBeTruthy();
        expect(apps?.hint).not.toMatch(PROVIDER_WORDS);
    });
});
