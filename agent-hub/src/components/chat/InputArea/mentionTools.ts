// "@" in a private chat picks from the "+" menu without opening it (Tom, 2026-11-30, as in ChatGPT): type "@" and
// a few letters, and the row, the app or the knowledge base is one Enter away. Picking does what the menu's row does
// and takes the "@word" out of the text; what is switched on shows where it always does (the pills, the menu).
import { BookOpen, LayoutGrid } from 'lucide-react';
import type { ComponentType } from 'react';
import type { MentionCandidate } from '@/components/projects/workspace/chat/mentions';
import type { TranslateFn } from '@/hooks/useTranslation';
import type { ComposerTool } from './composerTools';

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
}

type Icon = ComponentType<{ className?: string }>;

function rowCandidate(row: ComposerTool, t: TranslateFn, openPlus: () => void): MentionCandidate {
    const base = { key: `tool:${row.id}`, kind: 'tool' as const, label: row.label, token: row.label, icon: typeof row.icon === 'string' ? undefined : row.icon as Icon };
    if (row.kind === 'panel') return { ...base, run: () => { row.onOpenChange?.(true); openPlus(); } };
    if (row.kind === 'toggle') return { ...base, hint: row.on ? t('chat_state.at_on', 'on') : t('chat_state.at_off', 'off'), run: () => row.onSelect?.() };
    return { ...base, run: () => row.onSelect?.() };
}

/** What "@" offers in a private chat: the rows of the menu, then the knowledge bases and the apps by name. */
export function mentionTools({ t, rows, openPlus, apps = [], isAppEnabled, toggleApp, knowledge, attachKnowledge }: MentionToolsInput): MentionCandidate[] {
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
    return [...fromRows, ...bases, ...appRows];
}
