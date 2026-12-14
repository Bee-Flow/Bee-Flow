/**
 * Mail drafts per label (./mailDraftSetupModel.ts): what a label task looks like, whether its agent can draft, and
 * the warning when two labels would read the same knowledge for different mailboxes.
 */
import { describe, expect, it } from 'vitest';
import type { TranslateFn } from '@/hooks/useTranslation';
import type { CoworkItem } from '@/api/cowork.types';
import { isDraftAgent, copyOf, emptySetup, isSetupReady, labelOverlaps, setupPayload, type SetupAgent } from './mailDraftSetupModel';

const t = ((key: string, fallback?: string, vars?: Record<string, unknown>) =>
    (fallback ?? key).replace(/\{(\w+)\}/g, (_, k) => String(vars?.[k] ?? ''))) as TranslateFn;

const agents: SetupAgent[] = [
    { id: 'A', name: 'Brand A', config: { knowledge_base_ids: ['kbA', 'kbShared'], tools: { outlook: { mailAccess: 'draft' } } } },
    { id: 'B', name: 'Brand B', config: { knowledgeBaseIds: ['kbB'], tools: { outlook: { mailAccess: 'read' } } } },
    { id: 'C', name: 'Brand C', config: { knowledge_base_ids: ['kbShared'] } },
];
const item = (id: string, agentId: string, mailbox: string): CoworkItem =>
    ({ id, title: `Task ${id}`, prompt: 'p', agentId, triggerKind: 'app_event', trigger: { provider: 'msgraph', event: 'mail.new', filter: { mailbox } } }) as unknown as CoworkItem;

describe('mail drafts per label', () => {
    it('starts on Outlook, with the "Bee" category, and instructions that never send', () => {
        const s = emptySetup(t);
        expect(s.trigger).toEqual({ provider: 'msgraph', event: 'mail.new', filter: { category: 'Bee' } });
        expect(s.instructions).toMatch(/Never send anything/);
        expect(s.instructions).not.toMatch(/outlook_create_draft|replyToMessageId/);
        expect(isSetupReady(s)).toBe(false);
        expect(isSetupReady({ ...s, title: 'Brand A', agentId: 'A' })).toBe(true);
        expect(isSetupReady({ ...s, title: 'Brand A', agentId: 'A', trigger: { ...s.trigger, filter: { category: ' ' } } })).toBe(false);
    });

    it('saves an agent task that starts on a mail', () => {
        const p = setupPayload({ ...emptySetup(t), title: ' Brand A ', agentId: 'A' }, 'Europe/Amsterdam');
        expect(p).toMatchObject({ title: 'Brand A', agentId: 'A', triggerKind: 'app_event', repeatInterval: null, trigger: { provider: 'msgraph', filter: { category: 'Bee' } } });
    });

    it('requires an agent configured for drafts and human review', () => {
        expect(isDraftAgent(agents[0])).toBe(true);
        expect(isDraftAgent(agents[1])).toBe(false);
        expect(isDraftAgent({ id: 'reply', config: { tools: { outlook: { mailAccess: 'send_reply' } } } })).toBe(false);
        expect(isDraftAgent(undefined)).toBe(false);
    });

    it('warns when another mailbox is answered with an agent that reads the same knowledge base', () => {
        const setup = { ...emptySetup(t), title: 'A', agentId: 'A', trigger: { provider: 'msgraph' as const, event: 'mail.new' as const, filter: { mailbox: 'a@x.nl' } } };
        const items = [item('1', 'C', 'c@x.nl'), item('2', 'B', 'b@x.nl'), item('3', 'C', 'A@x.nl')];
        expect(labelOverlaps(setup, items, agents).map(i => i.id)).toEqual(['1']);
        // The same agent on another mailbox reads the same knowledge too: that is asked as well.
        expect(labelOverlaps({ ...setup, agentId: 'B' }, items, agents).map(i => i.id)).toEqual(['2']);
        expect(labelOverlaps({ ...setup, agentId: 'B' }, [item('1', 'C', 'c@x.nl')], agents)).toEqual([]);
    });

    it('copies a task for the next label', () => {
        const copy = copyOf({ title: 'Brand A', agentId: 'A', prompt: 'Tone A', trigger: { provider: 'msgraph', event: 'mail.new', filter: { folder: 'Bee' } } }, t);
        expect(copy).toEqual({ title: 'Brand A (copy)', agentId: 'A', instructions: 'Tone A', trigger: { provider: 'msgraph', event: 'mail.new', filter: { folder: 'Bee' } } });
    });
});
