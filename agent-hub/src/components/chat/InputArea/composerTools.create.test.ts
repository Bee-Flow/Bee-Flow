// @vitest-environment node
import { describe, it, expect, vi } from 'vitest';
import { meetingMarkdown } from '@/api/queries/chatMeetingFile';
import { buildComposerTools, changedToolCount, foldComposerTools, splitComposerTools, type ComposerTool } from './composerTools';

const t = (_key: string | undefined, en?: unknown) => (typeof en === 'string' ? en : '');

function rows(over: Record<string, unknown> = {}) {
    return buildComposerTools({
        t, onAttachClick: () => {}, canCreateMedia: false, canPickApps: false,
        canWebSearch: true, webSearchEnabled: true, webSearchBlocked: false, setWebSearchEnabled: () => {},
        showTierSlider: true, voiceReady: false, voiceMode: false, setVoiceMode: () => {},
        memoryMode: 'on', changeMemoryMode: () => {},
        ...over,
    } as Parameters<typeof buildComposerTools>[0]);
}

describe('the "+" menu: Add and Create', () => {
    it('adds files, the page\'s rows and meetings; creates an image without asking anything first', () => {
        const onSeed = vi.fn();
        const fromDocs = vi.fn();
        const { plus, tools } = splitComposerTools(rows({
            onSeed, canCreateImage: true, canCreateFiles: true, onAddMeeting: vi.fn(),
            addRows: [{ id: 'add-document', label: 'From Documents', icon: () => null, onSelect: fromDocs }],
        }));
        expect(plus.map(r => `${r.group}:${r.id}`)).toEqual([
            'add:attach', 'add:add-document', 'add:add-meeting',
            'create:create-image', 'create:create-document', 'create:create-spreadsheet', 'create:create-presentation',
        ]);
        expect(tools.map(r => r.id)).toEqual(['web-search']);
        (plus.find(r => r.id === 'create-image') as ComposerTool).onSelect?.();
        expect(onSeed).toHaveBeenCalledWith('Create an image of ');
    });

    it('offers no image row where images are off, and no add rows in an incognito chat', () => {
        const { plus } = splitComposerTools(rows({ onSeed: vi.fn(), canCreateImage: false, onAddMeeting: vi.fn(), incognito: true }));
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

describe('the "+" menu as it is shown: what is used most first, the rest in three small menus', () => {
    const shown = (over: Record<string, unknown> = {}) => foldComposerTools(rows(over), t);

    it('keeps upload, search, knowledge and Cowork one click deep and folds the rest', () => {
        const menu = shown({
            onSeed: vi.fn(), canCreateImage: true, canCreateFiles: true, canFillTemplate: true, onAddMeeting: vi.fn(),
            addRows: [{ id: 'add-document', label: 'From Documents', icon: () => null, onSelect: vi.fn() }],
            canPickKBs: true, onStartCowork: vi.fn(), showTierSlider: false, voiceReady: true,
        });
        expect(menu.map(r => `${r.group}:${r.id}`)).toEqual(['add:attach', 'add:add-from', 'add:create', 'reach:web-search', 'reach:knowledge', 'mode:cowork', 'mode:more']);
        const inside = (id: string) => menu.find(r => r.id === id)?.rows?.map(r => r.id);
        expect(inside('add-from')).toEqual(['add-document', 'add-meeting']);
        expect(inside('create')).toEqual(['create-image', 'create-document', 'create-spreadsheet', 'create-presentation', 'fill-template']);
        expect(inside('more')).toEqual(['memory', 'voice']);
        // The line under "Search the internet" is its tooltip now: the menu is one line a row.
        expect(menu.find(r => r.id === 'web-search')?.note).toBeUndefined();
    });

    it('a fold of one row is that row, and a small menu shows what is switched on inside it', () => {
        const menu = shown({ onAddMeeting: vi.fn(), showTierSlider: false, voiceReady: true, voiceMode: true });
        expect(menu.map(r => r.id)).toEqual(['attach', 'add-meeting', 'web-search', 'more']);
        expect(menu.find(r => r.id === 'more')).toMatchObject({ kind: 'menu', dot: true, changed: true });
    });
});
