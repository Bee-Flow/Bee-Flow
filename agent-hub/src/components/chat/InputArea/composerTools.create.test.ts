// @vitest-environment node
import { describe, it, expect, vi } from 'vitest';
import { meetingMarkdown } from '@/api/queries/chatMeetingFile';
import { buildComposerTools, changedToolCount, foldComposerTools, splitComposerTools, type ComposerTool } from './composerTools';

const t = (_key: string | undefined, en?: unknown) => (typeof en === 'string' ? en : '');

function rows(over: Record<string, unknown> = {}) {
    return buildComposerTools({
        t, onAttachClick: () => {}, canCreateMedia: false, canPickApps: false,
        canWebSearch: true, webSearchEnabled: true, webSearchBlocked: false, setWebSearchEnabled: () => {},
        showTierSlider: true,
        memoryMode: 'on', changeMemoryMode: () => {},
        ...over,
    } as Parameters<typeof buildComposerTools>[0]);
}

describe('the "+" menu: Add and Create', () => {
    it('adds files, the page\'s rows and meetings; creates an image without asking anything first', () => {
        const onSeed = vi.fn();
        const fromDocs = vi.fn();
        const { plus, tools } = splitComposerTools(rows({
            onSeed, canCreateImage: true, canCreateFiles: true, meetingPicker: { open: false, onOpenChange: vi.fn(), node: null },
            addRows: [{ id: 'add-document', label: 'From Documents', icon: () => null, onSelect: fromDocs }],
        }));
        expect(plus.map(r => `${r.group}:${r.id}`)).toEqual([
            'add:attach', 'add:add-document', 'add:add-meeting',
            'create:create-image', 'create:create-document', 'create:create-spreadsheet', 'create:create-presentation',
        ]);
        expect(tools.map(r => r.id)).toEqual(['web-search', 'memory']);
        (plus.find(r => r.id === 'create-image') as ComposerTool).onSelect?.();
        expect(onSeed).toHaveBeenCalledWith('Create an image of ');
    });

    it('offers no image row where images are off, and no add rows in an incognito chat', () => {
        const { plus } = splitComposerTools(rows({ onSeed: vi.fn(), canCreateImage: false, meetingPicker: { open: false, onOpenChange: vi.fn(), node: null }, incognito: true }));
        expect(plus.some(r => r.id === 'create-image')).toBe(false);
        expect(plus.filter(r => r.group === 'add').every(r => r.disabled)).toBe(true);
    });
});

describe('the Tools button count', () => {
    it('counts the settings that differ from the default', () => {
        const { tools } = splitComposerTools(rows({
            webSearchEnabled: false, canPickKBs: true, kbCount: 2, canPickSkills: true, activeSkillCount: 0,
        }));
        expect(changedToolCount(tools)).toBe(2);
    });
});

describe('a meeting as a chat file', () => {
    it('carries the title, the summary, the open actions and the transcript', () => {
        const md = meetingMarkdown(
            { title: 'Overleg verhuizing', summary: 'Verhuizing op 14 april.', actionItems: [{ text: 'Offerte vragen' }, { text: 'Klaar', done: true }, {}], transcript: 'A: hallo' },
            { summary: 'Samenvatting', actions: 'Actiepunten', transcript: 'Transcript', untitled: 'Vergadering' },
        );
        expect(md).toBe('# Overleg verhuizing\n\n## Samenvatting\n\nVerhuizing op 14 april.\n\n## Actiepunten\n\n- [ ] Offerte vragen\n- [x] Klaar\n\n## Transcript\n\nA: hallo');
    });
});

describe('the "+" menu as it is shown: the switches on top, Upload files last next to the box', () => {
    const shown = (over: Record<string, unknown> = {}) => foldComposerTools(rows(over), t);

    it('from top to bottom: memory, web search, Add from Bee Flow, Create, knowledge, Upload files', () => {
        const menu = shown({
            onSeed: vi.fn(), canCreateImage: true, canCreateFiles: true, canFillTemplate: true, meetingPicker: { open: false, onOpenChange: vi.fn(), node: null },
            addRows: [{ id: 'add-document', label: 'From Documents', icon: () => null, onSelect: vi.fn() }],
            canPickKBs: true, showTierSlider: false,
        });
        expect(menu.map(r => `${r.group}:${r.id}`)).toEqual(['mode:memory', 'mode:web-search', 'reach:add-from', 'reach:create', 'reach:knowledge', 'add:attach']);
        const inside = (id: string) => menu.find(r => r.id === id)?.rows?.map(r => r.id);
        expect(inside('add-from')).toEqual(['add-document', 'add-meeting']);
        expect(inside('create')).toEqual(['create-image', 'create-document', 'create-spreadsheet', 'create-presentation', 'fill-template']);
        // The line under "Search the internet" is its tooltip now: the menu is one line a row.
        expect(menu.find(r => r.id === 'web-search')?.note).toBeUndefined();
    });

    it('Browse websites sits under Search the internet, and only then does each say in a few words how they differ', () => {
        const setBrowseWebEnabled = vi.fn();
        const menu = shown({ showTierSlider: false, canBrowseWeb: true, browseWebEnabled: true, setBrowseWebEnabled });
        expect(menu.map(r => r.id)).toEqual(['memory', 'web-search', 'browse-web', 'attach']);
        expect(menu.find(r => r.id === 'web-search')?.note).toBe('Finds pages and reads them');
        const browse = menu.find(r => r.id === 'browse-web');
        expect(browse).toMatchObject({ kind: 'toggle', on: true, label: 'Browse websites', note: 'Opens sites and clicks through them' });
        browse?.onSelect?.();
        expect(setBrowseWebEnabled).toHaveBeenCalledWith(false);
        expect(shown({ showTierSlider: false, canBrowseWeb: false, setBrowseWebEnabled }).some(r => r.id === 'browse-web')).toBe(false);
    });

    it('a fold of one row is that row; two rows make a small menu', () => {
        const menu = shown({ meetingPicker: { open: false, onOpenChange: vi.fn(), node: null }, showTierSlider: false });
        expect(menu.map(r => r.id)).toEqual(['memory', 'web-search', 'add-meeting', 'attach']);
        const folded = shown({ meetingPicker: { open: false, onOpenChange: vi.fn(), node: null }, showTierSlider: false, addRows: [{ id: 'add-document', label: 'From Documents', icon: () => null, onSelect: vi.fn() }] });
        expect(folded.find(r => r.id === 'add-from')).toMatchObject({ kind: 'menu' });
    });

    it('a row with its own picker opens it beside the menu instead of acting', () => {
        const onOpenChange = vi.fn();
        const menu = shown({ meetingPicker: { open: true, onOpenChange, node: 'picker' }, showTierSlider: false });
        expect(menu.find(r => r.id === 'add-meeting')).toMatchObject({ kind: 'panel', open: true, panel: 'picker', onOpenChange });
    });
});
