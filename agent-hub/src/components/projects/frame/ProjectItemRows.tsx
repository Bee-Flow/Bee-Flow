// The rows of the project's Meetings and Documents tabs: the standard list
// row (ui/ListRow) the global places use, a meta line "kind · people · date",
// and a row menu. Nothing on a row looks like delete unless it is delete:
// "Move out of project" replaces the bare X and asks first, saying who will
// no longer see the item.

import { FileText, FolderOutput, Mic, NotebookPen, Pin, Presentation, Sheet, SquareArrowOutUpRight } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import type React from 'react';
import useRelativeTime from '@/hooks/useRelativeTime';
import useTranslation from '@/hooks/useTranslation';
import { ListRow } from '@/ui/ListRow';
import { Menu, type MenuItem } from '@/ui/Menu';
import type { ItemPin } from './useItemPin';

export interface RowItem {
    id: string;
    kind: 'meeting' | 'document' | 'notebook';
    title: string;
    /** A document's type (document, spreadsheet, presentation, page). */
    docType?: string;
    /** The rest of the meta line after the kind: length, action items, owner. */
    details: string[];
    at?: string | null;
    /** Somebody else changed it since the reader last looked. */
    unread?: boolean;
    /** May the reader move it out (its owner, or an owner of the project)? */
    movable: boolean;
    /** More on the right: who is looking at it, the folder button. */
    trailing?: React.ReactNode;
}

const DOC_ICONS: Record<string, LucideIcon> = { presentation: Presentation, spreadsheet: Sheet, page: NotebookPen };

function iconOf(item: RowItem): LucideIcon {
    if (item.kind === 'meeting') return Mic;
    if (item.kind === 'notebook') return NotebookPen;
    return (item.docType && DOC_ICONS[item.docType]) || FileText;
}

/** A row's menu: Open, pin for everyone (editors and owners), and Move out of project for who may. */
export function useRowMenuItems() {
    const { t } = useTranslation();
    return (item: RowItem, onOpen: (item: RowItem) => void, onMoveOut?: (item: RowItem) => void, pin?: ItemPin) => [
        { id: 'open', label: t('project_frame.row.open', 'Open'), icon: SquareArrowOutUpRight, onSelect: () => onOpen(item) },
        ...(pin ? pin.menuItems(item.kind, item.id, item.title) : []),
        ...(item.movable && onMoveOut ? [{ id: 'move-out', label: t('project_frame.move.out', 'Move out of project'), icon: FolderOutput, onSelect: () => onMoveOut(item) }] : []),
    ];
}

export default function ProjectItemRows({ items, kindLabel, onOpen, onMoveOut, pin, testId, menuOf }: {
    items: RowItem[];
    kindLabel: (item: RowItem) => string;
    onOpen: (item: RowItem) => void;
    onMoveOut?: (item: RowItem) => void;
    /** "Pin for everyone" / "Unpin" in the row menu (editors and owners). */
    pin?: ItemPin;
    testId: string;
    /** The row's menu where the kind has its own (documents: pages/documents/library/documentMenu); else Open, pin and Move out. */
    menuOf?: (item: RowItem) => MenuItem[];
}) {
    const { t } = useTranslation();
    const rel = useRelativeTime();
    const menuFor = useRowMenuItems();
    return (
        <div className="-mx-3 flex flex-col" data-testid={testId} role="list">
            {items.map((item) => {
                const meta = [kindLabel(item), ...item.details, item.at ? rel(item.at) : ''].filter(Boolean).join(' · ');
                const pinned = pin?.isPinned(item.kind, item.id) === true;
                const menuItems = menuOf ? menuOf(item) : menuFor(item, onOpen, onMoveOut, pin);
                return (
                    <div role="listitem" key={`${item.kind}-${item.id}`} data-testid={`project-${item.kind}-${item.id}`}>
                        <ListRow
                            icon={iconOf(item)}
                            title={item.title}
                            meta={meta}
                            onOpen={() => onOpen(item)}
                            trailing={(item.unread || item.trailing || pinned) ? (
                                <>
                                    {pinned && <Pin className="size-3.5 text-[var(--ui-text-muted)]" role="img" aria-label={t('project_home.pinned', 'Pinned for everyone')} data-testid={`project-${item.kind}-pinned-${item.id}`} />}
                                    {item.trailing}
                                    {item.unread && (
                                        <span className="size-2 rounded-full bg-[var(--ui-accent)]" data-testid={`project-${item.kind}-unread-${item.id}`}>
                                            <span className="sr-only">{t('documents.project.unread', 'Changed since you last looked')}</span>
                                        </span>
                                    )}
                                </>
                            ) : undefined}
                            menu={<Menu items={menuItems} label={t('project_frame.row.menu', 'Actions for {name}', { name: item.title })} />}
                        />
                    </div>
                );
            })}
        </div>
    );
}
