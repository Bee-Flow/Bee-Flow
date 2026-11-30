import { describe, expect, it, vi } from 'vitest';
import { mentionTools } from './mentionTools';
import type { ComposerTool } from './composerTools';

/** What "@" offers in a private chat: the rows of the "+" menu, the knowledge bases and the apps. */
const t = (_key: string | undefined, en?: unknown) => (typeof en === 'string' ? en : '');
const row = (over: Partial<ComposerTool>): ComposerTool => ({ id: 'x', group: 'add', kind: 'action', icon: () => null, label: 'X', ...over });

describe('mentionTools', () => {
    it('offers every row that can be used, and running one does what the row does', () => {
        const onSelect = vi.fn();
        const openPlus = vi.fn();
        const onOpenChange = vi.fn();
        const list = mentionTools({
            t, openPlus,
            rows: [
                row({ id: 'attach', label: 'Upload files', onSelect }),
                row({ id: 'web-search', label: 'Search the internet', kind: 'toggle', on: true, onSelect }),
                row({ id: 'skills', label: 'Skills', kind: 'panel', onOpenChange }),
                row({ id: 'voice', label: 'Voice mode', disabled: true }),
                false,
            ],
        });
        expect(list.map((c) => c.label)).toEqual(['Upload files', 'Search the internet', 'Skills']);
        expect(list[1].hint).toBe('on');
        list[0].run?.();
        expect(onSelect).toHaveBeenCalledTimes(1);
        // A picker stands beside the menu: the menu opens with it.
        list[2].run?.();
        expect(onOpenChange).toHaveBeenCalledWith(true);
        expect(openPlus).toHaveBeenCalledTimes(1);
    });

    it('offers the knowledge bases and the apps by name; one that is on is not switched off by picking it', () => {
        const attachKnowledge = vi.fn();
        const toggleApp = vi.fn();
        const list = mentionTools({
            t, rows: [], openPlus: () => {},
            knowledge: { options: [{ id: 'k1', name: 'Handbook' }, { id: 'k2', name: 'Contracts' }], attached: [{ id: 'k1', name: 'Handbook' }] },
            attachKnowledge,
            apps: [{ id: 'gmail', label: 'Gmail' }, { id: 'drive', label: 'Google Drive' }], isAppEnabled: (id) => id === 'gmail', toggleApp,
        });
        expect(list.map((c) => `${c.label}:${c.hint}`)).toEqual(['Handbook:on', 'Contracts:knowledge', 'Gmail:on', 'Google Drive:app']);
        list[0].run?.();
        list[2].run?.();
        expect(attachKnowledge).not.toHaveBeenCalled();
        expect(toggleApp).not.toHaveBeenCalled();
        list[1].run?.();
        expect(attachKnowledge).toHaveBeenCalledWith(['k1', 'k2']);
        list[3].run?.();
        expect(toggleApp).toHaveBeenCalledWith('drive');
    });

    it('offers skills and documents by name: a skill switches on, a document opens beside the chat', () => {
        const toggle = vi.fn();
        const open = vi.fn();
        const list = mentionTools({
            t, rows: [], openPlus: () => {},
            skills: {
                list: [{ id: 's1', name: 'Plain language' }, { id: 's2', name: 'Payroll', agentOnly: true }, { id: 's3', name: 'Tone' }],
                active: ['s3'], attached: [], toggle,
            },
            documents: { list: [{ id: 'd1', name: 'Offer', docType: 'document' }, { id: 'n1', name: 'Research', docType: 'notebook' }], open },
        });
        // A skill that works only through an agent is not offered on its own.
        expect(list.map((c) => `${c.label}:${c.hint}`)).toEqual(['Plain language:skill', 'Tone:on', 'Offer:document', 'Research:document']);
        list[0].run?.();
        expect(toggle).toHaveBeenCalledWith('s1');
        list[1].run?.();
        expect(toggle).toHaveBeenCalledTimes(1);
        list[2].run?.();
        expect(open).toHaveBeenCalledWith('d1');
        list[3].run?.();
        expect(open).toHaveBeenLastCalledWith(expect.stringContaining('n1'));
    });
});
