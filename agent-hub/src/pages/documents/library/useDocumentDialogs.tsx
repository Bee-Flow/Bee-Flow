// What every action of the document menu does (documentMenu.ts), with its dialog: the same for the library, a
// project's Library and the open editor. Archiving one's own private document happens at once, with Undo; when other
// people can open it, it says first who will no longer see it.

import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { projectKeys, useProjectQuery } from '@/api/queries/projects';
import { MoveOutDialog, MoveToProjectDialog, type MovableKind } from '@/components/projects/frame/MoveHomeDialogs';
import { projectErrorText } from '@/components/projects/workspace/projectErrorText';
import toast from '@/components/shared/Toast';
import useTranslation from '@/hooks/useTranslation';
import { messageOf } from '@/utils/caughtError';
import { cx, TEXT_SM } from '@/ui/cx';
import { Dialog } from '@/ui/Dialog';
import { TextField } from '@/ui/fields';
import { announceMoved } from '../documentEvents';
import DocumentSharingDialog from './DocumentSharingDialog';
import type { DocumentRef } from './documentMenu';
import ProjectFolderDialog from './ProjectFolderDialog';
import ProjectShareDialog from './ProjectShareDialog';
import { useLibraryActions } from './useLibrary';

type What = 'share' | 'rename' | 'move' | 'projectFolder' | 'archive' | 'delete';
interface Asked { what: What; doc: DocumentRef }

const isNotebook = (doc: DocumentRef) => doc.docType === 'notebook';
const movableKind = (doc: DocumentRef): MovableKind => (isNotebook(doc) ? 'notebook' : 'document');
/** Can anybody else open it now? Then archiving it is not only this person's business. */
const isSeenByOthers = (doc: DocumentRef) => !!doc.projectId || (doc.audience ? doc.audience !== 'private' : doc.visibility === 'team');

function RenameDialog({ doc, onSave, onClose }: { doc: DocumentRef; onSave: (name: string) => Promise<unknown>; onClose: () => void }) {
    const { t } = useTranslation();
    const [name, setName] = useState(doc.name);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const next = name.trim();
    const save = async () => {
        if (!next || next === doc.name) { onClose(); return; }
        setBusy(true);
        setError(null);
        try { await onSave(next); onClose(); } catch (e) {
            setError(projectErrorText(t, e) || messageOf(e, t('documents.library.action_failed', 'That did not work. Please try again.')));
        } finally { setBusy(false); }
    };
    return (
        <Dialog open onClose={onClose} title={t('doc_redesign.rename.title', 'Rename')}
            primary={{ label: t('doc_redesign.rename.save', 'Save'), onClick: () => void save(), busy, disabled: !next }}>
            <form onSubmit={(e) => { e.preventDefault(); void save(); }}>
                <TextField value={name} onChange={(e) => setName(e.target.value)} maxLength={200} aria-label={t('documents.name', 'Document name')} data-testid="rename-input" className="w-full" />
            </form>
            {error && <p role="alert" className={cx('m-0 mt-2 text-[var(--ui-danger)]', TEXT_SM)}>{error}</p>}
        </Dialog>
    );
}

function MoveOut({ doc, projectId, projectName, me, ownerName, onClose, onMoved }: {
    doc: DocumentRef; projectId: string; projectName?: string; me: string | null; ownerName?: string; onClose: () => void; onMoved: () => void;
}) {
    const { t } = useTranslation();
    const project = useProjectQuery(projectName ? null : projectId);
    return (
        <MoveOutDialog projectId={projectId} projectName={projectName || project.data?.name || t('documents_library.move.the_project', 'the project')} kind={movableKind(doc)} id={doc.id} name={doc.name}
            owner={doc.userId && doc.userId !== me ? { name: ownerName } : undefined} onClose={onClose} onMoved={onMoved} />
    );
}

/** The words of the two confirmations: archiving what others can open, and deleting for good. */
function useConfirmWords() {
    const { t } = useTranslation();
    return ({ what, doc }: Asked): { title: string; description: string; confirm: string } => {
        const { name } = doc;
        if (what === 'archive') {
            return {
                title: t('documents_library.archive.title', 'Archive "{name}"?', { name }),
                description: doc.projectId
                    ? t('documents_library.archive.in_project', 'It leaves the project, and its members can no longer open it. You can restore it from Archived.')
                    : t('documents_library.archive.shared', 'The people you shared it with can no longer open it. You can restore it from Archived.'),
                confirm: t('documents.library.archive_confirm', 'Archive'),
            };
        }
        return {
            title: t('documents_library.delete.title', 'Delete "{name}" for good?', { name }),
            description: isNotebook(doc)
                ? t('documents_library.delete.notebook', 'Its text, sources, chat and versions are deleted. This cannot be undone.')
                : doc.docType === 'spreadsheet'
                    ? t('documents_library.delete.sheet', 'Its cells and versions are deleted, and apps and automations that read it stop working. This cannot be undone.')
                    : t('documents_library.delete.document', 'Its text and versions are deleted, and apps and automations that use it stop working. This cannot be undone.'),
            confirm: t('doc_redesign.row.delete_for_good', 'Delete for good'),
        };
    };
}

export interface DocumentDialogsOptions {
    me: string | null;
    /** The project this place is, where it is one; else its name is read when it is needed. */
    projectName?: string;
    /** The name of somebody in the project, for "becomes private to …". */
    nameOf?: (userId: string | undefined) => string;
    /** After a rename, a move, a sharing change or a restore. */
    onChanged?: (doc: DocumentRef) => void;
    /** After archiving or deleting: it is not in this list any more (the editor closes). */
    onGone?: (doc: DocumentRef) => void;
    onCopied?: (copy: { id: string }, doc: DocumentRef) => void;
}

/** A private document's archive happens now; its Undo brings it back. */
function useArchive(actions: ReturnType<typeof useLibraryActions>, refresh: (doc: DocumentRef) => void, fail: (e: unknown) => void, onGone?: (doc: DocumentRef) => void) {
    const { t } = useTranslation();
    const restoreOne = (doc: DocumentRef) => (isNotebook(doc) ? actions.unarchiveNotebook : actions.unarchive).mutateAsync(doc.id);
    const archiveOne = (doc: DocumentRef) => (isNotebook(doc) ? actions.archiveNotebook : actions.archive).mutateAsync(doc.id);
    const run = async (docs: DocumentRef[]) => {
        const results = await Promise.allSettled(docs.map(archiveOne));
        const done = docs.filter((_, i) => results[i].status === 'fulfilled');
        const refused = results.find((r): r is PromiseRejectedResult => r.status === 'rejected');
        if (refused) fail(refused.reason);
        if (!done.length) return;
        done.forEach((doc) => { refresh(doc); onGone?.(doc); });
        toast.undoable({
            message: done.length === 1
                ? t('documents_library.archive.done', '"{name}" is in the archive.', { name: done[0].name })
                : t('documents_library.archive.done_many', '{count} documents are in the archive.', { count: done.length }),
            undoLabel: t('project_home.undo', 'Undo'),
            onUndo: () => { Promise.all(done.map(restoreOne)).then(() => done.forEach(refresh), fail); },
            onExpire: () => undefined,
        });
    };
    const restore = (doc: DocumentRef) => restoreOne(doc).then(() => {
        refresh(doc);
        toast.success(t('documents_library.archive.restored', '"{name}" is back in your documents.', { name: doc.name }));
    }, fail);
    return { run, restore };
}

export default function useDocumentDialogs({ me, projectName, nameOf, onChanged, onGone, onCopied }: DocumentDialogsOptions) {
    const { t } = useTranslation();
    const qc = useQueryClient();
    const actions = useLibraryActions();
    const words = useConfirmWords();
    const [asked, setAsked] = useState<Asked | null>(null);
    const close = () => setAsked(null);
    const fail = (e: unknown) => { toast.error(projectErrorText(t, e) || messageOf(e, t('documents.library.action_failed', 'That did not work. Please try again.'))); };
    const refresh = (doc: DocumentRef) => { if (doc.projectId) qc.invalidateQueries({ queryKey: projectKeys.resources(doc.projectId) }); };
    const changed = (doc: DocumentRef) => { refresh(doc); onChanged?.(doc); };
    const archive = useArchive(actions, refresh, fail, onGone);
    const ask = (what: What) => (doc: DocumentRef) => setAsked({ what, doc });

    const deleteForGood = (doc: DocumentRef) => (isNotebook(doc) ? actions.deleteNotebook : actions.deleteForGood).mutateAsync(doc.id)
        .then(() => { toast.success(t('documents_library.delete.done', '"{name}" is deleted.', { name: doc.name })); onGone?.(doc); });
    const confirm = ({ what, doc }: Asked) => (what === 'archive' ? archive.run([doc]) : deleteForGood(doc)).catch(fail).finally(close);
    const pending = actions.archive.isPending || actions.archiveNotebook.isPending || actions.deleteForGood.isPending || actions.deleteNotebook.isPending;

    const acts = {
        share: ask('share'),
        rename: ask('rename'),
        move: ask('move'),
        projectFolder: ask('projectFolder'),
        archive: (doc: DocumentRef) => { if (isSeenByOthers(doc)) ask('archive')(doc); else void archive.run([doc]); },
        restore: (doc: DocumentRef) => { void archive.restore(doc).then(() => onChanged?.(doc)); },
        deleteForGood: ask('delete'),
        copy: (doc: DocumentRef) => {
            actions.duplicate.mutateAsync(doc.id).then((copy) => {
                toast.success(t('documents_library.copy.done', 'The copy is in your documents.'));
                onCopied?.(copy, doc);
            }, fail);
        },
    };
    return {
        acts,
        /** Archive several at once (the bulk bar); all of them, with one Undo. */
        archiveAll: (docs: DocumentRef[]) => archive.run(docs),
        busy: pending || actions.duplicate.isPending,
        dialogs: asked && renderDialog(),
    };

    function renderDialog() {
        const { what, doc } = asked!;
        const key = `${what}:${doc.id}`;
        switch (what) {
            case 'share':
                return doc.projectId
                    ? <ProjectShareDialog key={key} doc={doc} projectId={doc.projectId} me={me} onMove={() => ask('move')(doc)} onClose={close} />
                    : <DocumentSharingDialog key={key} row={doc} onClose={() => { close(); onChanged?.(doc); }} />;
            case 'rename':
                return <RenameDialog key={key} doc={doc} onClose={close} onSave={(name) => actions.rename.mutateAsync({ doc, name }).then(() => changed(doc))} />;
            case 'move':
                return doc.projectId
                    ? <MoveOut key={key} doc={doc} projectId={doc.projectId} projectName={projectName} me={me} ownerName={nameOf?.(doc.userId)} onClose={close} onMoved={() => { announceMoved(doc.id); changed(doc); }} />
                    : <MoveToProjectDialog key={key} kind={movableKind(doc)} id={doc.id} name={doc.name} onClose={close} onMoved={() => { announceMoved(doc.id); changed(doc); }} />;
            case 'projectFolder':
                return doc.projectId ? <ProjectFolderDialog key={key} projectId={doc.projectId} doc={doc} onClose={close} /> : null;
            default: {
                const text = words(asked!);
                return (
                    <Dialog key={key} open onClose={close} title={text.title} description={text.description}
                        primary={{ label: text.confirm, onClick: () => void confirm(asked!), busy: pending, tone: what === 'delete' ? 'danger' : 'primary' }} />
                );
            }
        }
    }
}
