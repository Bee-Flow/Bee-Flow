// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { buildComposerTools, type ComposerTool } from './composerTools';
import { webSearchUnavailableOf } from './webSearchReason';

/** A server without a search service: the switch says why and is off, so nobody waits for a search that fails. */
const t = (_key: string, en: string) => en;

function webRow(unavailable: string | null) {
    const rows = buildComposerTools({
        t, onAttachClick: () => {}, canCreateMedia: false, canPickApps: false,
        canWebSearch: true, webSearchEnabled: true, webSearchBlocked: false, webSearchUnavailable: unavailable, setWebSearchEnabled: () => {},
        memoryMode: 'on', changeMemoryMode: () => {}, showTierSlider: false,
    } as Parameters<typeof buildComposerTools>[0]);
    return rows.find((r): r is ComposerTool => !!r && r.id === 'web-search');
}

describe('web search on a server without a search service', () => {
    it('is off and disabled, with the reason as its hint', () => {
        const reason = webSearchUnavailableOf(null, false, t);
        expect(reason).toBe('Web search is not set up on this server');
        expect(webRow(reason)).toMatchObject({ on: false, disabled: true, hint: reason });
    });

    it('stays as it was when the server has one, and a reason given by the page wins', () => {
        expect(webSearchUnavailableOf(null, true, t)).toBeNull();
        expect(webSearchUnavailableOf('Not for your account', false, t)).toBe('Not for your account');
        expect(webRow(null)).toMatchObject({ on: true, disabled: false });
    });
});
