// The one menu of a document or notebook, the same names in the same order wherever it is listed or open: the
// library's cards, rows and templates, a project's Library, and the editor's three-dot menu. A place hands in what it
// can do (`DocumentActs`) and what this reader may (`DocumentRights`); an action shows only when both say so.

import { Archive, ArchiveRestore, Copy, FileDown, FolderInput, FolderOutput, FolderTree, Share2, SquareArrowOutUpRight, TextCursorInput, Trash2 } from 'lucide-react';
import useTranslation from '@/hooks/useTranslation';
import type { MenuItem } from '@/ui/Menu';

/** What an action needs to know of the document it is about. */
export interface DocumentRef {
    id: string;
    name: string;
    docType: string;
    kind?: string;
    userId?: string;
    projectId?: string | null;
    visibility?: string;
    /** Who it is shared with; left out where the place does not know. */
    audience?: 'private' | 'organisation' | 'restricted';
    managed?: boolean;
    sharingRole?: 'editor' | 'viewer';
    projectRole?: 'owner' | 'editor' | 'viewer';
}

export interface DocumentRights {
    me: string | null;
    /** An organisation admin also archives the organisation's team templates and text blocks. */
    orgAdmin?: boolean;
    /** May this reader start (and so copy) a spreadsheet? */
    spreadsheets?: boolean;
    /** In a project: may this reader change its documents (rename, folders)? */
    projectEditor?: boolean;
    /** In a project: may this reader take this item out of it? Its owner always may. */
    mayMoveOut?: boolean;
    archived?: boolean;
    busy?: boolean;
}

/** What a place can do with a document; what it leaves out is not in the menu. */
export interface DocumentActs<T extends DocumentRef = DocumentRef> {
    open?: (doc: T) => void;
    share?: (doc: T) => void;
    rename?: (doc: T) => void;
    copy?: (doc: T) => void;
    move?: (doc: T) => void;
    /** Put a project's document in one of the project's folders. */
    projectFolder?: (doc: T) => void;
    /** The folder and categories in one's own library. */
    file?: (doc: T) => void;
    exportFile?: (doc: T) => void;
    archive?: (doc: T) => void;
    restore?: (doc: T) => void;
    deleteForGood?: (doc: T) => void;
}

const isNotebook = (doc: DocumentRef) => doc.docType === 'notebook';
const isPlain = (doc: DocumentRef) => !doc.kind || doc.kind === 'document';

/** Archive: the owner; an organisation admin also a team template or text block. Never a template a Solution stage manages. */
function mayArchive(doc: DocumentRef, rights: DocumentRights): boolean {
    if (doc.managed) return false;
    if (doc.userId === rights.me) return true;
    return !isNotebook(doc) && rights.orgAdmin === true && doc.visibility === 'team' && !isPlain(doc);
}

/** What has no template file: these are written, not laid out with fields. */
const NO_TEMPLATE_FILE: ReadonlySet<string> = new Set(['page', 'spreadsheet', 'notebook']);

/** A notebook is not copied (its sources and chat are its own); a spreadsheet by whoever may start one. */
const mayCopy = (doc: DocumentRef, rights: DocumentRights) => !isNotebook(doc) && (doc.docType !== 'spreadsheet' || rights.spreadsheets === true);

/** Which actions this reader has on this document, before asking whether the place offers them. */
function rightsOn(doc: DocumentRef, rights: DocumentRights): Record<Exclude<keyof DocumentActs, 'restore' | 'deleteForGood'>, boolean> {
    const owner = !!rights.me && doc.userId === rights.me;
    const mine = owner && !doc.managed;
    const inProject = !!doc.projectId;
    return {
        open: true,
        share: owner || inProject,
        rename: mine || (inProject && rights.projectEditor === true),
        copy: mayCopy(doc, rights),
        move: isPlain(doc) && (mine || (inProject && rights.mayMoveOut === true)),
        projectFolder: inProject && !isNotebook(doc) && rights.projectEditor === true,
        file: mine,
        exportFile: !NO_TEMPLATE_FILE.has(doc.docType),
        archive: mayArchive(doc, rights),
    };
}

export function useDocumentMenu() {
    const { t } = useTranslation();
    return <T extends DocumentRef>(doc: T, acts: DocumentActs<T>, rights: DocumentRights): MenuItem[] => {
        const disabled = rights.busy === true;
        if (rights.archived) {
            const restore = acts.restore;
            const remove = acts.deleteForGood;
            return [
                ...(restore ? [{ id: 'restore', label: t('doc_redesign.row.restore', 'Restore'), icon: ArchiveRestore, disabled, onSelect: () => restore(doc) }] : []),
                ...(remove && doc.userId === rights.me && !doc.managed
                    ? [{ id: 'delete', label: t('doc_redesign.row.delete_for_good', 'Delete for good'), icon: Trash2, danger: true, disabled, onSelect: () => remove(doc) }] : []),
            ];
        }
        const may = rightsOn(doc, rights);
        const inProject = !!doc.projectId;
        const all: Array<Omit<MenuItem, 'onSelect'> & { id: keyof typeof may }> = [
            { id: 'open', label: t('project_frame.row.open', 'Open'), icon: SquareArrowOutUpRight },
            { id: 'share', label: t('doc_redesign.bar.share', 'Share'), icon: Share2 },
            // Rename has its own mark: the pencil is Edit's, the one AI button.
            { id: 'rename', label: t('doc_redesign.menu.rename', 'Rename'), icon: TextCursorInput },
            { id: 'copy', label: t('doc_redesign.row.copy', 'Make a copy'), icon: Copy, disabled },
            inProject
                ? { id: 'move', label: t('project_frame.move.out', 'Move out of project'), icon: FolderOutput, disabled }
                : { id: 'move', label: t('project_frame.move.to', 'Move to project…'), icon: FolderInput, disabled },
            { id: 'projectFolder', label: t('documents_library.menu.project_folder', 'Put in a project folder…'), icon: FolderTree, disabled },
            { id: 'file', label: t('documents_overview.menu.move_folder', 'Move to a folder…'), icon: FolderTree, disabled },
            { id: 'exportFile', label: t('doc_template_file.export_button', 'Template file'), title: t('doc_template_file.export_hint', 'Download as a .bftemplate file: the layout, styling and fields, to import elsewhere'), icon: FileDown, disabled },
            { id: 'archive', label: t('documents.library.archive_confirm', 'Archive'), icon: Archive, disabled },
        ];
        return all.flatMap((item) => {
            const act = acts[item.id];
            return act && may[item.id] ? [{ ...item, onSelect: () => act(doc) }] : [];
        });
    };
}
