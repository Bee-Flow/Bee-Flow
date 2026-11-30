// @vitest-environment node
import { describe, it, expect, vi } from 'vitest';
import { buildComposerTools, splitComposerTools, toolsTriggerOf, type ComposerTool } from './composerTools';

/**
 * Cowork is not in the composer's menu (it starts from Cowork in the main menu). And the Tools trigger names
 * the knowledge base the chat is grounded on (section 4: KB pills behind "Tools").
 */
const t = (_key: string, en: string, params?: Record<string, unknown>) => en.replace(/\{(\w+)\}/g, (_m, name: string) => String(params?.[name] ?? ''));

function rowsWith(over: Record<string, unknown>) {
    return buildComposerTools({
        t, onAttachClick: () => {}, canCreateMedia: false, canPickApps: false,
        canWebSearch: true, webSearchEnabled: true, webSearchBlocked: false, setWebSearchEnabled: () => {},
        showTierSlider: true,
        memoryMode: 'on', changeMemoryMode: () => {},
        ...over,
    } as Parameters<typeof buildComposerTools>[0]);
}

const find = (rows: ReturnType<typeof rowsWith>, id: string) => rows.find((row): row is ComposerTool => !!row && row.id === id);

describe('Cowork in the composer menu', () => {
    it('is not a row of it: a Cowork assignment is started from Cowork in the main menu', () => {
        expect(find(rowsWith({ onStartCowork: vi.fn() }), 'cowork')).toBeUndefined();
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
