// @vitest-environment node
import { describe, it, expect, vi } from 'vitest';
import { buildComposerTools, splitComposerTools, teamChatTools, type ComposerTool } from './composerTools';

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

describe('"Use a project" in the Tools menu of a private chat', () => {
    it('is not offered where the page does not hand it over', () => {
        expect(find(rowsWith({}), 'use-project')).toBeUndefined();
    });

    it('is a row of the Tools menu that says which project is in use, and counts as a changed tool', () => {
        const onToggle = vi.fn();
        const off = find(rowsWith({ useProject: { name: null, onToggle } }), 'use-project') as ComposerTool;
        expect(off.label).toBe('Use a project');
        expect(off.on).toBe(false);
        expect(off.changed).toBe(false);
        const on = find(rowsWith({ useProject: { name: 'Kantoorverhuizing', onToggle } }), 'use-project') as ComposerTool;
        expect(on.label).toBe('Use a project: Kantoorverhuizing');
        expect(on.on).toBe(true);
        expect(on.changed).toBe(true);
        expect(splitComposerTools([on]).tools).toHaveLength(1);
        on.onSelect?.();
        expect(onToggle).toHaveBeenCalledTimes(1);
    });
});

describe('the menus of a team chat', () => {
    it('keep "From this project", "Fill in a template" and the chat\'s own rows, and drop files, web search and memory', () => {
        const onMention = vi.fn();
        const standard = rowsWith({ canFillTemplate: true, setTemplatesOpen: () => {}, showTierSlider: false });
        const rows = teamChatTools(standard, { t, onMention, toolRows: [{ id: 'bee-answers', label: 'Bee answers: when mentioned', icon: () => null, onSelect: () => {} }] });
        expect(rows.map(row => row.id)).toEqual(['mention-item', 'fill-template', 'bee-answers']);
        const { plus, tools } = splitComposerTools(rows);
        expect(plus.map(row => row.id)).toEqual(['mention-item', 'fill-template']);
        expect(tools.map(row => row.id)).toEqual(['bee-answers']);
        rows[0].onSelect?.();
        expect(onMention).toHaveBeenCalled();
    });
});
