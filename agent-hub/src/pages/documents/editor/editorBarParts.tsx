// What the editor bar opens, the same for every kind of document: the home
// chip (who can open the document, in the one Share dialog, with its move to
// or out of a project), Share (the owner's audience: private, some people or
// groups, the whole organisation), Rename and the actions its card in the
// library has too (copy, move, folder, archive) and the way to its project
// from the three-dot menu.

import { FolderKanban, PencilLine } from 'lucide-react';
import { useState } from 'react';
import { useProjectQuery } from '@/api/queries/projects';
import ItemHomeControl, { type HomeOverlay } from '@/components/projects/frame/ItemHomeControl';
import useTranslation from '@/hooks/useTranslation';
import { Dialog } from '@/ui/Dialog';
import { HomeChip } from '@/ui/HomeChip';
import { projectRoutePath } from '@/utils/projectRoutes';
import { announceMoved, announceUpdated } from '../documentEvents';
import { useSessionUser, type StudioDocument } from '../documentQueries';
import { openLibraryDocument } from '@/components/chat/MessageItem/openLibraryDocument';
import { useDocumentMenu, type DocumentRef } from '../library/documentMenu';
import useDocumentDialogs from '../library/useDocumentDialogs';
import DocumentSharingDialog from '../library/DocumentSharingDialog';
import { homeOf, type EditorBarProps, type EditorMenuItem } from './EditorBar';
import { useDocumentPlace } from './documentPlace';
import { useAudiencePeople } from './useAudiencePeople';

type ShareDoc = Pick<StudioDocument, 'id' | 'name' | 'docType' | 'kind' | 'userId' | 'sharing' | 'projectId' | 'projectRole'>;

/**
 * The home chip of an open document. For its owner and inside a project it opens the one Share dialog: who
 * can open the document (by name, for one shared with some people or groups), its audience (`onEditAudience`)
 * and its move ("Move to project…" is the document's own filing, `onMove`). A reader of somebody else's
 * document outside a project sees where it lives as a label.
 */
function DocumentHome({ doc, currentUserId, onMove, onEditAudience, overlay, setOverlay }: {
    doc: ShareDoc; currentUserId: string | null; onMove?: () => void; onEditAudience: () => void;
    overlay: HomeOverlay; setOverlay: (next: HomeOverlay) => void;
}) {
    const { t } = useTranslation();
    const owner = !!currentUserId && doc.userId === currentUserId;
    const projectId = doc.projectId || null;
    const project = useProjectQuery(projectId);
    const projectName = project.data?.name || t('doc_redesign.home.project', 'In a project');
    const listed = owner && !projectId && overlay === 'share';
    const me = useSessionUser(listed).data;
    const people = useAudiencePeople(doc, { id: currentUserId, name: me?.name }, listed);
    const home = homeOf(doc, projectName);
    if (!owner && !projectId) return <HomeChip home={home} />;
    return (
        <ItemHomeControl
            kind="document" id={doc.id} name={doc.name}
            project={projectId ? { id: projectId, name: projectName } : null}
            isOwner={owner} me={currentUserId} meName={me?.name}
            home={home} people={people}
            onMove={onMove} onEditAudience={onEditAudience}
            overlay={overlay} onOverlayChange={setOverlay}
            onChanged={(change) => (change.projectId !== undefined ? announceMoved(doc.id) : announceUpdated(doc.id))}
        />
    );
}

/** Share's tooltip: who can open the document now, or why this reader cannot change that. */
function shareHint(t: ReturnType<typeof useTranslation>['t'], audience: string, owner: boolean, inProject: boolean): string {
    if (inProject) return t('documents_library.share.in_project', 'Everyone in the project can open it');
    if (!owner) return t('doc_redesign.bar.share_owner_only', 'Only the owner can change who can open this');
    if (audience === 'organisation') return t('doc_members.share_state_organisation', 'Everyone in your organisation can open it');
    if (audience === 'restricted') return t('doc_members.share_state_restricted', 'Shared with some people');
    return t('doc_members.share_state_private', 'Private: only you can open it');
}

/** Share and the home chip of the bar, and the owner's audience dialog both lead to. `onMove` is the document's own filing. */
export function useEditorShare(doc: ShareDoc, currentUserId: string | null, onMove?: () => void) {
    const { t } = useTranslation();
    const [open, setOpen] = useState(false);
    const [overlay, setOverlay] = useState<HomeOverlay>(null);
    const owner = !!currentUserId && doc.userId === currentUserId;
    const inProject = !!doc.projectId;
    const bar: Pick<EditorBarProps, 'home' | 'share'> = {
        home: <DocumentHome doc={doc} currentUserId={currentUserId} onMove={onMove} onEditAudience={() => setOpen(true)} overlay={overlay} setOverlay={setOverlay} />,
        // In a project its members are who can open it: Share shows the same dialog as the home chip, to every reader.
        share: {
            onClick: () => { if (inProject) setOverlay('share'); else setOpen(true); },
            disabled: !owner && !inProject, hint: shareHint(t, doc.sharing?.audience || 'private', owner, inProject),
        },
    };
    const dialog = open && owner
        ? <DocumentSharingDialog row={{ id: doc.id, name: doc.name, docType: doc.docType, userId: doc.userId }} onClose={() => setOpen(false)} />
        : null;
    return { bar, dialog };
}

/** "Rename" in the three-dot menu, beside the header's own title that is edited where it stands. */
export function useRenameItem(name: string, canRename: boolean, onRename: (name: string) => unknown) {
    const { t } = useTranslation();
    const [draft, setDraft] = useState<string | null>(null);
    const item: EditorMenuItem | null = canRename
        ? { id: 'rename', label: t('doc_redesign.menu.rename', 'Rename'), icon: PencilLine, onSelect: () => setDraft(name) }
        : null;
    const save = () => {
        const next = (draft || '').trim();
        setDraft(null);
        if (next && next !== name) void Promise.resolve(onRename(next));
    };
    const dialog = (
        <Dialog open={draft !== null} onClose={() => setDraft(null)} title={t('doc_redesign.rename.title', 'Rename')}
            primary={{ label: t('doc_redesign.rename.save', 'Save'), onClick: save, disabled: !(draft || '').trim() }}>
            <label className="flex flex-col gap-1.5">
                <span className="text-[var(--ui-text-muted)]">{t('documents.name', 'Document name')}</span>
                <input value={draft ?? ''} onChange={(e) => setDraft(e.target.value)} maxLength={200} data-testid="rename-input"
                    onKeyDown={(e) => { if (e.key === 'Enter') save(); }}
                    className="h-[var(--ui-height-control)] rounded-[var(--ui-radius-md)] border border-[var(--ui-border-strong)] bg-[var(--ui-bg-surface)] px-3 text-[var(--ui-text)]" />
            </label>
        </Dialog>
    );
    return { item, dialog };
}

/**
 * The actions an open document or notebook shares with its card in the library (documentMenu.ts): a copy, moving it into
 * or out of a project, its folder there, archiving; in the archive, restoring it or deleting it for good. `open` is the move, for the home chip's Share dialog. Renaming and sharing
 * have their own places in the bar.
 */
export function useFilingItem(doc: ShareDoc & { editable?: boolean; archived?: boolean; managed?: unknown }, currentUserId: string | null, { isPanel = false, onLeave, onChanged }: { isPanel?: boolean; onLeave?: () => void; onChanged?: () => void } = {}) {
    const menu = useDocumentMenu();
    const documents = useDocumentDialogs({
        me: currentUserId,
        onGone: () => onLeave?.(),
        onChanged: () => onChanged?.(),
        // Beside a chat the copy stays in the library: opening it would take the chat away.
        onCopied: (copy) => { if (!isPanel) openLibraryDocument(copy.id); },
    });
    const { copy, move, projectFolder, archive, restore, deleteForGood } = documents.acts;
    const ref: DocumentRef = { ...doc, managed: !!doc.managed, audience: doc.sharing?.audience ?? 'private' };
    const may = !!currentUserId && (doc.userId === currentUserId || (!!doc.projectId && doc.projectRole === 'owner'));
    const items = menu(ref, { copy, move, projectFolder, archive, restore, deleteForGood }, {
        me: currentUserId, archived: doc.archived === true, projectEditor: doc.editable !== false, mayMoveOut: may, spreadsheets: doc.userId === currentUserId, busy: documents.busy,
    });
    return { items, dialog: documents.dialogs, open: may && !doc.projectId ? () => move(ref) : undefined };
}

/** Open the project's Library inside the app (the app routes on the URL, like the back button). */
function openProjectLibrary(projectId: string) {
    window.history.pushState({ page: 'projects' }, '', projectRoutePath(projectId, 'documents'));
    window.dispatchEvent(new PopStateEvent('popstate'));
}

/** "Open the project" for a project's document opened from outside it (the library, a search, a link). */
export function useProjectItem(projectId: string | null | undefined, isPanel: boolean, onOpen: (projectId: string) => void = openProjectLibrary): EditorMenuItem[] {
    const { t } = useTranslation();
    const place = useDocumentPlace();
    if (!projectId || isPanel || place === 'project') return [];
    return [{ id: 'project', label: t('documents_editor.menu.open_project', 'Open the project'), icon: FolderKanban, onSelect: () => onOpen(projectId) }];
}

/** Beside a chat that chat is where Bee answers: "Ask Bee" puts the cursor in it. */
export function focusChatComposer(): void {
    document.querySelector<HTMLElement>('[data-testid="composer-column"] textarea')?.focus();
}
