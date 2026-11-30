// The "@" menu of a composer: the people in the project, Bee, and the items
// of the project (a document, a meeting, a task). Typing `@` opens it, the
// arrow keys move, Enter or Tab picks, Escape closes. The chat's standard
// composer (components/chat/InputArea) mounts it when its page hands it
// candidates; the logic of what counts as a mention is mentions.ts.

import { Bot, BookOpen, CheckSquare, FileText, Mic, Sparkles, Wrench } from 'lucide-react';
import React, { useMemo, useState } from 'react';
import { useTranslation } from '@/hooks/useTranslation';
import { Avatar } from '../workspaceUi';
import { isImeKey } from './ime';
import { findMentionQuery, matchCandidates, type MentionCandidate, type MentionQuery } from './mentions';

export function useMentionMenu(candidates: readonly MentionCandidate[]) {
    const [query, setQuery] = useState<MentionQuery | null>(null);
    const [active, setActive] = useState(0);
    const matches = useMemo(() => (query ? matchCandidates([...candidates], query.query) : []), [candidates, query]);
    return {
        query,
        matches,
        active: Math.min(active, Math.max(0, matches.length - 1)),
        open: !!query && matches.length > 0,
        setActive,
        update: (text: string, caret: number) => { setQuery(findMentionQuery(text, caret)); setActive(0); },
        // The caret moved without the text changing (arrows, Home/End, a click):
        // the word under it is a different one, or none. Keeps the highlighted row when nothing changed.
        sync: (text: string, caret: number) => {
            const next = findMentionQuery(text, caret);
            if (next?.start === query?.start && next?.query === query?.query) return;
            setQuery(next);
            setActive(0);
        },
        close: () => setQuery(null),
    };
}

export type MentionMenuState = ReturnType<typeof useMentionMenu>;

/** Arrow keys move, Enter or Tab picks, Escape closes. True when the key was the menu's. */
export function mentionMenuKey(event: React.KeyboardEvent, menu: MentionMenuState, pick: (candidate: MentionCandidate) => void): boolean {
    if (!menu.open || isImeKey(event)) return false;
    const count = menu.matches.length;
    const pressed = event.key;
    if (pressed === 'ArrowDown' || pressed === 'ArrowUp') {
        menu.setActive((menu.active + (pressed === 'ArrowDown' ? 1 : -1) + count) % count);
    } else if (pressed === 'Enter' || pressed === 'Tab') {
        pick(menu.matches[menu.active]);
    } else if (pressed === 'Escape') {
        menu.close();
    } else {
        return false;
    }
    event.preventDefault();
    return true;
}

const KIND_ICON = { agent: Bot, document: FileText, notebook: BookOpen, meeting: Mic, task: CheckSquare, ai: Sparkles } as const;

function CandidateIcon({ candidate }: { candidate: MentionCandidate }) {
    if (candidate.kind === 'user') return <Avatar name={candidate.label} size="sm" picture={candidate.picture} />;
    const Icon = candidate.kind === 'tool' ? (candidate.icon ?? Wrench) : KIND_ICON[candidate.kind];
    return (
        <span className="inline-grid size-6 place-items-center rounded-full bg-[var(--ui-bg-subtle)] text-[var(--ui-text-muted)]" aria-hidden="true">
            <Icon className="size-3.5" />
        </span>
    );
}

/** What a row is, in a word, for everything that is not a colleague. */
function kindHint(candidate: MentionCandidate, t: ReturnType<typeof useTranslation>['t']): string {
    switch (candidate.kind) {
        case 'ai': case 'agent': return t('project_chat.mention_ai_hint', 'answers here');
        case 'document': return t('project_chat.mention_document_hint', 'document');
        case 'notebook': return t('project_chat.mention_notebook_hint', 'notebook');
        case 'meeting': return t('project_chat.mention_meeting_hint', 'meeting');
        case 'task': return t('project_chat.mention_task_hint', 'task');
        case 'tool': return candidate.hint ?? '';
        default: return '';
    }
}

export function MentionMenu({ id, menu, onPick }: { id: string; menu: MentionMenuState; onPick: (candidate: MentionCandidate) => void }) {
    const { t } = useTranslation();
    if (!menu.open) return null;
    return (
        <ul role="listbox" id={id} aria-label={t('project_chat.mention_menu', 'Mention someone')} data-testid="mention-menu"
            className="custom-scrollbar absolute bottom-full left-2 z-20 m-0 mb-1 max-h-64 w-72 list-none overflow-y-auto rounded-[var(--ui-radius-lg)] border border-[var(--ui-border)] bg-[var(--ui-bg-surface)] p-1 shadow-[var(--ui-shadow-float)]">
            {menu.matches.map((candidate, index) => {
                const { key: rowKey } = candidate;
                const hint = kindHint(candidate, t);
                return (
                    // The keyboard stays in the text box (aria-activedescendant): its arrow keys, Enter and Tab drive this list.
                    <li key={rowKey} id={`${id}-${index}`} role="option" aria-selected={index === menu.active} tabIndex={-1}
                        onMouseDown={event => event.preventDefault()} onClick={() => onPick(candidate)} onMouseEnter={() => menu.setActive(index)}
                        onKeyDown={(event) => { if (event.key === 'Enter') onPick(candidate); }}
                        className={`flex cursor-pointer items-center gap-2 rounded-[var(--ui-radius-md)] px-2 py-1.5 text-[length:var(--ui-text-sm)] text-[var(--ui-text)] ${index === menu.active ? 'bg-[var(--ui-bg-subtle)]' : ''}`}>
                        <CandidateIcon candidate={candidate} />
                        <span className="flex-1 truncate">{candidate.label}</span>
                        {hint && <span className="text-[length:var(--ui-text-xs)] text-[var(--ui-text-muted)]">{hint}</span>}
                    </li>
                );
            })}
        </ul>
    );
}
