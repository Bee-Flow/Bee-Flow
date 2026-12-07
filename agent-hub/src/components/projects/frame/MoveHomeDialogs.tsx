// "Move to project…" and "Move out of project" (proposal 5.7.2): an item has
// one home, private or one project, and moving it says who will see it.
// Neither is ever a copy or a second link: the item itself moves (the
// project's resources route sets its home).
//
// Kinds: whatever the project resources route moves (meeting, document,
// notebook). A chat is shared into a project through its own route.

import { useState } from 'react';
import { useAttachResource, useProjectMembersQuery, useProjectsQuery, type Project } from '@/api/queries/projects';
import useTranslation from '@/hooks/useTranslation';
import { Dialog } from '@/ui/Dialog';
import { cx, FOCUS_RING, TEXT_SM } from '@/ui/cx';
import toast from '../../shared/Toast';
import { projectErrorText } from '../workspace/projectErrorText';
import { memberCountOf } from './useProjectShare';

export type MovableKind = 'meeting' | 'document' | 'notebook';

type T = ReturnType<typeof useTranslation>['t'];

function membersSentence(t: T, project: string, count: number | undefined): string {
    if (count === undefined) return t('project_frame.move.to_unknown', 'Everyone in {project} will be able to read this.', { project });
    if (count <= 1) return t('project_frame.move.to_only_you', 'You are the only member of {project} so far; people you add later will be able to read this.', { project });
    return t('project_frame.move.to_members', 'The {count} members of {project} will be able to read this.', { count, project });
}

/** "1 person" / "2 people". */
function peopleText(t: T, count: number): string {
    return count === 1 ? t('project_frame.share.people_one', '1 person') : t('project_frame.share.people_other', '{count} people', { count });
}

/**
 * A meeting shared with people by name stays shared with them out of the project (only the project's members lose
 * it), so it does not become private: said with how many when that is known, else for whoever they are.
 */
function namedOutWords(t: T, name: string, owner: { name?: string } | undefined, named: number | 'unknown'): { body: string; done: string } {
    if (owner) {
        const who = owner.name || t('documents_library.move.its_owner', 'its owner');
        return {
            body: t('project_frame.move.out_body_owner_maybe_named', 'Members, you too, will no longer see this. It goes back to {owner}; anyone it is shared with by name keeps access.', { owner: who }),
            done: t('project_frame.move.out_done_owner_maybe_named', '"{name}" is back with {owner}. Anyone it is shared with by name keeps access.', { name, owner: who }),
        };
    }
    if (named === 'unknown') {
        return {
            body: t('project_frame.move.out_body_maybe_named', 'Project members will no longer see this. Anyone it is shared with by name keeps access.'),
            done: t('project_frame.move.out_done_maybe_named', '"{name}" is out of the project. Anyone it is shared with by name keeps access.', { name }),
        };
    }
    return {
        body: t('project_frame.move.out_body_named', 'Project members will no longer see this. It stays shared by name with {who}.', { who: peopleText(t, named) }),
        done: t('project_frame.move.out_done_named', '"{name}" is out of the project and stays shared by name with {who}.', { name, who: peopleText(t, named) }),
    };
}

/** Whose it becomes: the reader's own, or a colleague's, named when the project knows the name. */
function outWords(t: T, name: string, owner: { name?: string } | undefined, named: number | 'unknown' | undefined): { body: string; done: string } {
    if (named === 'unknown' || (named ?? 0) > 0) return namedOutWords(t, name, owner, named ?? 'unknown');
    if (!owner) {
        return {
            body: t('project_frame.move.out_body', 'Members will no longer see this. It becomes private to you.'),
            done: t('project_frame.move.out_done', '"{name}" is private to you again.', { name }),
        };
    }
    const who = owner.name || t('documents_library.move.its_owner', 'its owner');
    return {
        body: t('documents_library.move.out_body_owner', 'Members, you too, will no longer see this. It goes back to {owner} and becomes private.', { owner: who }),
        done: t('documents_library.move.out_done_owner', '"{name}" is private to {owner} again.', { name, owner: who }),
    };
}

/** Move out: the item becomes private to its owner again (a meeting: but for whoever it is shared with by name); nothing is deleted. */
export function MoveOutDialog({ projectId, projectName, kind, id, name, owner, namedReaders, onClose, onMoved }: {
    projectId: string; projectName: string; kind: MovableKind; id: string; name: string;
    /** The colleague whose item it is; left out when it is the reader's own. */
    owner?: { name?: string };
    /** A meeting: how many people it is shared with by name, or 'unknown' where the caller does not know. */
    namedReaders?: number | 'unknown';
    onClose: () => void; onMoved?: () => void;
}) {
    const { t } = useTranslation();
    const attach = useAttachResource(projectId);
    const [error, setError] = useState<string | null>(null);
    const words = outWords(t, name, owner, namedReaders);
    const run = async () => {
        setError(null);
        try {
            await attach.mutateAsync({ kind, id, attach: false });
            toast.success(words.done);
            onMoved?.();
            onClose();
        } catch (e) {
            setError(projectErrorText(t, e, t('project_content.remove_failed', 'Could not remove it from the project')));
        }
    };
    return (
        <Dialog open onClose={onClose} title={t('project_frame.move.out_title', 'Move "{name}" out of {project}?', { name, project: projectName })}
            description={words.body}
            primary={{ label: t('project_frame.move.out', 'Move out of project'), onClick: () => void run(), busy: attach.isPending }}>
            {error && <p role="alert" className={cx('m-0 text-[var(--ui-danger)]', TEXT_SM)}>{error}</p>}
        </Dialog>
    );
}

function ProjectChoice({ project, checked, onPick }: { project: Project; checked: boolean; onPick: () => void }) {
    return (
        <label className={cx('flex cursor-pointer items-center gap-2 rounded-[var(--ui-radius-md)] px-2 py-1.5 hover:bg-[var(--ui-bg-subtle)]', TEXT_SM)}>
            <input type="radio" name="move-target" checked={checked} onChange={onPick} className={cx('accent-[var(--ui-primary)]', FOCUS_RING)} />
            <span className="truncate">{project.name}</span>
        </label>
    );
}

/** Move to project: pick one of my projects; the dialog says who will be able to read the item there. */
export function MoveToProjectDialog({ kind, id, name, currentProjectId = null, onClose, onMoved }: {
    kind: MovableKind; id: string; name: string; currentProjectId?: string | null;
    onClose: () => void; onMoved?: (project: Project) => void;
}) {
    const { t } = useTranslation();
    const projects = useProjectsQuery('workspace');
    const targets = (projects.data || []).filter((p) => p.id !== currentProjectId && !p.archivedAt
        && (p.permission === 'owner' || p.permission === 'editor' || p.role === 'owner' || p.role === 'editor'));
    const [picked, setPicked] = useState<string | null>(null);
    const target = targets.find((p) => p.id === picked) || null;
    const members = useProjectMembersQuery(target?.id);
    const attach = useAttachResource(target?.id || '');
    const [error, setError] = useState<string | null>(null);
    const run = async () => {
        if (!target) return;
        setError(null);
        try {
            await attach.mutateAsync({ kind, id, attach: true });
            toast.success(t('project_frame.move.to_done', '"{name}" now lives in {project}.', { name, project: target.name }));
            onMoved?.(target);
            onClose();
        } catch (e) {
            setError(projectErrorText(t, e, t('project_frame.move.to_failed', 'Could not move it. Try again.')));
        }
    };
    return (
        <Dialog open onClose={onClose} title={t('project_frame.move.to_title', 'Move "{name}" to a project', { name })}
            description={target ? membersSentence(t, target.name, memberCountOf(members.data)) : t('project_frame.move.to_pick', 'Pick the project it belongs to. It moves there: it is not copied.')}
            primary={{ label: t('project_frame.move.to_confirm', 'Move'), onClick: () => void run(), busy: attach.isPending, disabled: !target }}>
            {projects.isPending && <p className={cx('m-0 text-[var(--ui-text-muted)]', TEXT_SM)}>{t('project_home.loading', 'Loading…')}</p>}
            {!projects.isPending && targets.length === 0 && (
                <p className={cx('m-0 text-[var(--ui-text-muted)]', TEXT_SM)}>{t('project_frame.move.no_projects', 'You are not an editor of any project yet.')}</p>
            )}
            {targets.length > 0 && (
                <fieldset className="m-0 flex max-h-64 flex-col overflow-y-auto border-0 p-0" data-testid="move-targets">
                    <legend className="sr-only">{t('project_frame.move.to_legend', 'Projects')}</legend>
                    {targets.map((p) => <ProjectChoice key={p.id} project={p} checked={picked === p.id} onPick={() => setPicked(p.id)} />)}
                </fieldset>
            )}
            {error && <p role="alert" className={cx('m-0 mt-2 text-[var(--ui-danger)]', TEXT_SM)}>{error}</p>}
        </Dialog>
    );
}
