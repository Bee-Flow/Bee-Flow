// The library's folders, all of them as a tree: the chosen one is marked, opening one leaves the others in sight, and
// each has a menu to add a folder in it, rename it or delete it (after a confirmation that says its documents move up,
// not away). The first folder is made from the page's menu: the column shows once there is one. With `onDropDocument`
// a row dragged onto a folder (or onto "Not in a folder") moves there; the folder under the drag is marked.

import { Folder, FolderOpen, FolderPlus, Pencil, Trash2 } from 'lucide-react';
import { useState, type DragEvent } from 'react';
import { carriesDocument, DOCUMENT_DRAG_TYPE } from '@/components/files/rowGestures';
import useTranslation from '@/hooks/useTranslation';
import { cx, FOCUS_RING } from '@/ui/cx';
import { Dialog } from '@/ui/Dialog';
import { Menu } from '@/ui/Menu';
import type { Folder as FolderRow } from '../documentQueries';

export interface FolderSidebarProps {
    folders: FolderRow[];
    folderId: string | undefined;
    onFolder: (id: string | undefined) => void;
    onDelete: (folder: FolderRow) => Promise<unknown>;
    onRename: (folder: FolderRow) => void;
    /** A new folder inside this one. */
    onNew: (parent: FolderRow) => void;
    /** "All documents" on top (left out where the place column has its own "All"). */
    showAll?: boolean;
    /** A document dragged here: into this folder ('' for none). */
    onDropDocument?: (documentId: string, folderId: string) => void;
}

/** What makes a folder row a place to drop a dragged document: the mark while a document is over it, and the drop. */
function useDropTarget(onDrop: FolderSidebarProps['onDropDocument']) {
    const [over, setOver] = useState<string | null>(null);
    const target = (folderId: string) => (!onDrop ? {} : {
        onDragOver: (e: DragEvent<HTMLElement>) => { if (!carriesDocument(e)) return; e.preventDefault(); e.dataTransfer.dropEffect = 'move'; setOver(folderId); },
        onDragLeave: () => setOver((was) => (was === folderId ? null : was)),
        onDrop: (e: DragEvent<HTMLElement>) => {
            setOver(null);
            const id = e.dataTransfer.getData(DOCUMENT_DRAG_TYPE);
            if (!id) return;
            e.preventDefault();
            e.stopPropagation();
            onDrop(id, folderId);
        },
    });
    return { over, target };
}

const OVER = 'bg-[var(--ui-bg-selected)] outline-dashed outline-1 outline-[var(--ui-border-strong)]';

const ROW = cx('flex h-[34px] w-full min-w-0 items-center gap-2 rounded-[var(--ui-radius-md)] px-2.5 text-left text-[length:var(--ui-text-md)] text-[var(--ui-text)] hover:bg-[var(--ui-bg-hover)]', FOCUS_RING);
const ACTIVE = 'bg-[var(--ui-bg-selected)] font-medium';
const INDENT = ['', 'pl-4', 'pl-8', 'pl-12'];

interface TreeNode { folder: FolderRow; depth: number }

/** The folders in reading order, children under their parent; one whose parent is gone stands at the top. */
function folderTree(folders: FolderRow[]): TreeNode[] {
    const known = new Set(folders.map((f) => f.id));
    const seen = new Set<string>();
    const under = (parentId: string | null, depth: number): TreeNode[] => folders
        .filter((f) => (f.parentId && known.has(f.parentId) ? f.parentId : null) === parentId && !seen.has(f.id))
        .flatMap((folder) => { seen.add(folder.id); return [{ folder, depth }, ...under(folder.id, depth + 1)]; });
    return under(null, 0);
}

function FolderItem({ node, active, props, onAskDelete, drop }: { node: TreeNode; active: boolean; props: FolderSidebarProps; onAskDelete: () => void; drop: ReturnType<typeof useDropTarget> }) {
    const { t } = useTranslation();
    const { folder, depth } = node;
    const Icon = active ? FolderOpen : Folder;
    return (
        <li className={cx('group/folder relative', INDENT[Math.min(depth, INDENT.length - 1)])}>
            <button type="button" className={cx(ROW, 'pr-9', active && ACTIVE, drop.over === folder.id && OVER)} aria-current={active ? 'true' : undefined} onClick={() => props.onFolder(folder.id)} title={folder.name}
                data-testid={`folder-${folder.id}`} {...drop.target(folder.id)}>
                <Icon className="size-[15px] shrink-0" aria-hidden="true" /><span className="truncate">{folder.name}</span>
            </button>
            <span className={cx('absolute right-0.5 top-0.5 focus-within:opacity-100 group-hover/folder:opacity-100 pointer-coarse:opacity-100', !active && 'opacity-0')}>
                <Menu label={t('documents_library.folders.actions', 'Actions for folder {name}', { name: folder.name })} items={[
                    { id: 'new', label: t('documents_library.folders.new_inside', 'New folder inside'), icon: FolderPlus, onSelect: () => props.onNew(folder) },
                    { id: 'rename', label: t('doc_redesign.menu.rename', 'Rename'), icon: Pencil, onSelect: () => props.onRename(folder) },
                    { id: 'delete', label: t('documents.library.delete_folder_confirm', 'Delete folder'), icon: Trash2, danger: true, onSelect: onAskDelete },
                ]} />
            </span>
        </li>
    );
}

export default function FolderSidebar(props: FolderSidebarProps) {
    const { folders, folderId, onFolder, onDelete, showAll = true } = props;
    const { t } = useTranslation();
    const [confirming, setConfirming] = useState<FolderRow | null>(null);
    const [deleting, setDeleting] = useState(false);
    const drop = useDropTarget(props.onDropDocument);
    const remove = async (folder: FolderRow) => {
        setDeleting(true);
        // Only a folder that is gone is left; a refused delete stays where it is (the page says why).
        const deleted = await onDelete(folder).then(() => true, () => false);
        setDeleting(false);
        setConfirming(null);
        if (deleted && folderId === folder.id) onFolder(folder.parentId || undefined);
    };
    return (
        <aside className="min-w-0" aria-label={t('documents.library.folders', 'Folders')}>
            {showAll && <button type="button" className={cx(ROW, folderId === undefined && ACTIVE)} aria-current={folderId === undefined ? 'true' : undefined} onClick={() => onFolder(undefined)}>{t('documents.library.all', 'All documents')}</button>}
            <button type="button" className={cx(ROW, folderId === '' && ACTIVE, drop.over === '' && OVER)} aria-current={folderId === '' ? 'true' : undefined} onClick={() => onFolder('')}
                data-testid="folder-none" {...drop.target('')}>{t('documents.library.root', 'Not in a folder')}</button>
            <ul className="m-0 mt-1 list-none p-0">
                {folderTree(folders).map((node) => (
                    <FolderItem key={node.folder.id} node={node} active={folderId === node.folder.id} props={props} onAskDelete={() => setConfirming(node.folder)} drop={drop} />
                ))}
            </ul>
            <Dialog open={!!confirming} onClose={() => setConfirming(null)}
                title={t('documents.library.delete_folder_title', 'Delete this folder?')}
                description={t('documents.library.delete_folder_desc', 'The documents and folders in "{name}" move up one level. Nothing else is deleted.', { name: confirming?.name || '' })}
                primary={{ label: t('documents.library.delete_folder_confirm', 'Delete folder'), onClick: () => { if (confirming) void remove(confirming); }, busy: deleting, tone: 'danger' }} />
        </aside>
    );
}
