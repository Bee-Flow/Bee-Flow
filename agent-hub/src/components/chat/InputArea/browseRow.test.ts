// @vitest-environment node
// Browse websites is a deeper way onto the internet than Search the internet, so it is never on while that one is off.
import { describe, it, expect, vi } from 'vitest';
import { buildComposerTools, foldComposerTools, type ComposerTool } from './composerTools';

const t = (_key: string | undefined, en?: unknown) => (typeof en === 'string' ? en : '');

function menu(over: Record<string, unknown> = {}) {
    const setBrowseWebEnabled = vi.fn();
    const rows = buildComposerTools({
        t, onAttachClick: () => {}, canCreateMedia: false, canPickApps: false,
        canWebSearch: true, webSearchEnabled: true, webSearchBlocked: false, setWebSearchEnabled: () => {},
        showTierSlider: false, memoryMode: 'on', changeMemoryMode: () => {},
        canBrowseWeb: true, browseWebEnabled: true, setBrowseWebEnabled,
        ...over,
    } as Parameters<typeof buildComposerTools>[0]);
    const browse = foldComposerTools(rows, t).find((r) => r.id === 'browse-web') as ComposerTool;
    return { browse, setBrowseWebEnabled };
}

describe('Browse websites follows Search the internet', () => {
    it('is off and greyed, with one line why, while Search the internet is off', () => {
        const { browse, setBrowseWebEnabled } = menu({ webSearchEnabled: false });
        expect(browse).toMatchObject({ on: false, disabled: true, note: 'Needs Search the internet on' });
        // Greyed, so a click changes nothing: Browse keeps what it was set to for when search comes back.
        expect(browse.onSelect).toBeUndefined();
        expect(setBrowseWebEnabled).not.toHaveBeenCalled();
    });

    it('comes back as it was set when Search the internet is on again', () => {
        expect(menu({ webSearchEnabled: true, browseWebEnabled: true }).browse).toMatchObject({ on: true, disabled: false });
        expect(menu({ webSearchEnabled: true, browseWebEnabled: false }).browse).toMatchObject({ on: false, disabled: false });
    });

    it('is off too while web search is blocked or refused for this chat', () => {
        expect(menu({ webSearchBlocked: true }).browse).toMatchObject({ on: false, disabled: true });
        expect(menu({ webSearchUnavailable: 'Web search is not set up on this server' }).browse).toMatchObject({ on: false, disabled: true });
    });
});
