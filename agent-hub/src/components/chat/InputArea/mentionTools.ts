// "@" in a private chat picks from the "+" menu without opening it: type "@" and
// a few letters, and the row, the app or the knowledge base is one Enter away. Picking does what the menu's row does
// and takes the "@word" out of the text; what is switched on shows where it always does (the pills, the menu).
import { BookOpen, FileText, LayoutGrid, Zap } from 'lucide-react';
import type { ComponentType } from 'react';
import type { MentionCandidate } from '@/components/projects/workspace/chat/mentions';
import type { TranslateFn } from '@/hooks/useTranslation';
import type { ComposerTool } from './composerTools';
import type { MentionDocument, MentionSkill } from './mentionSources';
import { notebookRef } from '@/pages/documents/notebookRef';

interface Named { id: string; name?: string | null }

export interface MentionToolsInput {
    t: TranslateFn;
    /** The rows of the "+" menu, flat (buildComposerTools). */
    rows: readonly (ComposerTool | false)[];
    /** Opens the "+" menu, for a row whose picker stands beside it. */
    openPlus: () => void;
    apps?: readonly { id: string; label: string }[];
    isAppEnabled?: (id: string) => boolean;
    toggleApp?: (id: string) => void;
    /** The knowledge bases this chat may attach, and the ones it has. */
    knowledge?: { options: readonly Named[]; attached: readonly Named[] } | null;
    attachKnowledge?: (ids: string[]) => void;
    /** The skills this chat may switch on (by name), the ones on, and the switch. Null: not offered here. */
    skills?: { list?: readonly MentionSkill[]; active: readonly string[]; attached: readonly string[]; toggle: (id: string) => void } | null;
    /** The person's documents (by name), and what picking one does: open it beside the chat. Null: not offered here. */
    documents?: { list?: readonly MentionDocument[]; open: (ref: string) => void } | null;
}

type Icon = ComponentType<{ className?: string }>;

function rowCandidate(row: ComposerTool, t: TranslateFn, openPlus: () => void): MentionCandidate {
    const base = { key: `tool:${row.id}`, kind: 'tool' as const, label: row.label, token: row.label, icon: typeof row.icon === 'string' ? undefined : row.icon as Icon };
    if (row.kind === 'panel') return { ...base, run: () => { row.onOpenChange?.(true); openPlus(); } };
    if (row.kind === 'toggle') return { ...base, hint: row.on ? t('chat_state.at_on', 'on') : t('chat_state.at_off', 'off'), run: () => row.onSelect?.() };
    return { ...base, run: () => row.onSelect?.() };
}

function skillCandidates(t: TranslateFn, skills: MentionToolsInput['skills']): MentionCandidate[] {
    if (!skills) return [];
    const on = new Set([...skills.active, ...skills.attached]);
    // A skill that works only through an agent is offered only where the agent attaches it (as the Skills popover does).
    return (skills.list ?? []).filter((s) => !!s.name && (s.agentOnly !== true || skills.attached.includes(s.id))).map((s): MentionCandidate => ({
        key: `skill:${s.id}`, kind: 'tool', label: s.name, token: s.name, icon: Zap,
        hint: on.has(s.id) ? t('chat_state.at_on', 'on') : t('chat_state.at_skill', 'skill'),
        // As with knowledge and apps: picking one that is on leaves it on.
        run: () => { if (!on.has(s.id)) skills.toggle(s.id); },
    }));
}

function documentCandidates(t: TranslateFn, documents: MentionToolsInput['documents']): MentionCandidate[] {
    if (!documents) return [];
    return (documents.list ?? []).filter((d) => !!d.name).map((d): MentionCandidate => ({
        key: `doc:${d.id}`, kind: 'tool', label: d.name, token: d.name, icon: FileText,
        hint: t('chat_state.at_document', 'document'),
        // A notebook is listed among the documents, under its own reference (as the document picker hands it over).
        run: () => documents.open(d.docType === 'notebook' ? notebookRef(d.id) : d.id),
    }));
}

/** What "@" offers in a private chat: the rows of the menu, then knowledge bases, skills, apps and documents by name. */
export function mentionTools({ t, rows, openPlus, apps = [], isAppEnabled, toggleApp, knowledge, attachKnowledge, skills, documents }: MentionToolsInput): MentionCandidate[] {
    const fromRows = rows
        .filter((row): row is ComposerTool => !!row && !row.disabled && row.kind !== 'menu')
        .map((row) => rowCandidate(row, t, openPlus));
    const attached = new Set((knowledge?.attached ?? []).map((kb) => kb.id));
    const bases = !attachKnowledge ? [] : (knowledge?.options ?? []).filter((kb) => !!kb.name).map((kb): MentionCandidate => ({
        key: `kb:${kb.id}`, kind: 'tool', label: kb.name as string, token: kb.name as string, icon: BookOpen,
        hint: attached.has(kb.id) ? t('chat_state.at_on', 'on') : t('chat_state.at_knowledge', 'knowledge'),
        run: () => { if (!attached.has(kb.id)) attachKnowledge([...attached, kb.id]); },
    }));
    const appRows = !toggleApp ? [] : apps.map((app): MentionCandidate => ({
        key: `app:${app.id}`, kind: 'tool', label: app.label, token: app.label, icon: LayoutGrid,
        hint: isAppEnabled?.(app.id) ? t('chat_state.at_on', 'on') : t('chat_state.at_app', 'app'),
        run: () => { if (!isAppEnabled?.(app.id)) toggleApp(app.id); },
    }));
    return [...fromRows, ...bases, ...skillCandidates(t, skills), ...appRows, ...documentCandidates(t, documents)];
}
