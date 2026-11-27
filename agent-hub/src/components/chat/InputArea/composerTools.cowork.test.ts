// @vitest-environment node
import { describe, it, expect, vi } from 'vitest';
import { buildComposerTools, splitComposerTools, teamChatTools, toolsTriggerOf, type ComposerTool } from './composerTools';

/**
 * Cowork from the composer (LOSS-AUDIT section 4: the Chat ⇄ Cowork toggle):
 * a chat with Bee and a chat with an agent both hand a brief to Cowork from
 * the Tools menu. And the Tools trigger names the knowledge base the chat is
 * grounded on (section 4: KB pills behind "Tools").
 */
const t = (_key: string, en: string, params?: Record<string, unknown>) => en.replace(/\{(\w+)\}/g, (_m, name: string) => String(params?.[name] ?? ''));

function rowsWith(over: Record<string, unknown>) {
    return buildComposerTools({
        t, onAttachClick: () => {}, canCreateMedia: false, canPickApps: false,
        canWebSearch: true, webSearchEnabled: true, webSearchBlocked: false, setWebSearchEnabled: () => {},
        showTierSlider: true, voiceReady: false, voiceMode: false, setVoiceMode: () => {},
        memoryMode: 'on', changeMemoryMode: () => {},
        ...over,
    } as Parameters<typeof buildComposerTools>[0]);
}

const find = (rows: ReturnType<typeof rowsWith>, id: string) => rows.find((row): row is ComposerTool => !!row && row.id === id);

describe('"Hand it to Cowork" in the Tools menu', () => {
    it('is offered only where the composer hands it over', () => {
        expect(find(rowsWith({}), 'cowork')).toBeUndefined();
    });

    it('is a Tools row that switches the box to Cowork', () => {
        const onStartCowork = vi.fn();
        const row = find(rowsWith({ onStartCowork }), 'cowork') as ComposerTool;
        expect(row.label).toBe('Hand it to Cowork');
        expect(splitComposerTools([row]).tools).toEqual([row]);
        row.onSelect?.();
        expect(onStartCowork).toHaveBeenCalledTimes(1);
    });

    it('is not offered in a team chat', () => {
        const rows = teamChatTools(rowsWith({ onStartCowork: () => {} }), { t, onMention: () => {} });
        expect(rows.some(r => r.id === 'cowork')).toBe(false);
    });
});

describe('the Tools trigger', () => {
    const tools = (over: Record<string, unknown>) => splitComposerTools(rowsWith(over)).tools;

    it('is "Tools" with nothing changed', () => {
        expect(toolsTriggerOf(tools({ canPickKBs: true, kbCount: 0 }), t)).toEqual({ label: 'Tools', count: 0, detail: null });
    });

    it('names the one knowledge base the chat is grounded on, and does not count it again', () => {
        expect(toolsTriggerOf(tools({ canPickKBs: true, kbCount: 1, kbLabel: 'Handbook' }), t)).toEqual({ label: 'Tools', count: 0, detail: 'Handbook' });
        expect(toolsTriggerOf(tools({ canPickKBs: true, kbCount: 1, kbLabel: 'Handbook', webSearchEnabled: false }), t)).toEqual({ label: 'Tools', count: 1, detail: 'Handbook' });
    });

    it('says how many bases there are when there are several, and names them for a reader who may not pick', () => {
        expect(toolsTriggerOf(tools({ canPickKBs: true, kbCount: 3 }), t).detail).toBe('3 knowledge bases');
        expect(toolsTriggerOf(tools({ kbStatementOnly: true, kbCount: 1, kbLabel: 'Handbook' }), t).detail).toBe('Handbook');
    });
});
