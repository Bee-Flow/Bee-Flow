import { FileText, ListTree, Plus } from 'lucide-react';
import useTranslation from '@/hooks/useTranslation';
import { Menu, type MenuItem } from '@/ui/Menu';
import { statusWord } from './sourceWords';
import type { ChatSourceItem } from './chatSources';

export interface SourcesMenuProps {
    sources: readonly ChatSourceItem[];
    /** Open the Sources drawer, at one file when given. */
    onOpen: (name?: string) => void;
    /** Add another file (the composer's file picker); no row without it. */
    onAdd?: (() => void) | null;
}

/**
 * The chat's sources as one folded list at the top right of the chat (Tom, 2026-11-28): "Sources (2)" opens the
 * files (a state only when it is not ready; no status dots); a file opens the Sources drawer at it. It replaces the bar above the composer.
 */
export default function SourcesMenu({ sources, onOpen, onAdd = null }: SourcesMenuProps) {
    const { t } = useTranslation();
    if (sources.length === 0) return null;
    const items: MenuItem[] = [
        ...sources.map((s) => ({ id: `source-${s.key}`, label: s.status === 'ready' ? s.name : `${s.name} · ${statusWord(t, s.status)}`, icon: FileText, onSelect: () => onOpen(s.name) })),
        { id: 'all', label: t('chat_state.sources_show_all', 'Show all sources'), icon: ListTree, onSelect: () => onOpen() },
        ...(onAdd ? [{ id: 'add', label: t('chat_state.sources_add', 'Add a file'), icon: Plus, onSelect: onAdd }] : []),
    ];
    return (
        <span data-testid="chat-sources-menu">
            <Menu button={{ variant: 'secondary', size: 'sm' }} label={t('chat_state.sources_count', 'Sources ({count})', { count: sources.length })} items={items} />
        </span>
    );
}
