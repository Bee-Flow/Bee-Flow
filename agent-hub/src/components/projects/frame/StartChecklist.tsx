// The start checklist on a new project's Overview (proposal 5.7.4): invite
// colleagues, tell Bee what the project is about, start the first chat. Each
// line is a link and ticks itself off from what the project already holds; the
// card goes away when all three are done or when it is dismissed (remembered
// in this browser only: it is a convenience, not a setting).

import { Check, X } from 'lucide-react';
import { useId, useState } from 'react';
import { useProjectChatsQuery } from '@/api/queries/projectChats';
import { useProjectMembersQuery, useProjectThreadsQuery, type Project, type ProjectRole } from '@/api/queries/projects';
import useTranslation from '@/hooks/useTranslation';
import { IconButton } from '@/ui/IconButton';
import { cx, FOCUS_RING, TEXT_SM } from '@/ui/cx';
import { logger } from '@/utils/logger';
import { canEditProject } from '../workspace/types';

/** A project counts as new for this long after it was made; an older one never shows the card. */
const NEW_FOR_MS = 30 * 24 * 60 * 60 * 1000;
const storageKey = (projectId: string) => `beeflow.projectChecklist.dismissed.${projectId}`;

function readDismissed(projectId: string): boolean {
    try { return window.localStorage.getItem(storageKey(projectId)) === '1'; } catch { return false; }
}

function writeDismissed(projectId: string): void {
    // A private window keeps no memory: the card simply comes back next time.
    try { window.localStorage.setItem(storageKey(projectId), '1'); } catch (err) { logger.debug('project checklist: dismissal not remembered', err); }
}

interface Step { id: string; label: string; done: boolean; onOpen: () => void }

export default function StartChecklist({ project, role, onInvite, onInstructions, onFirstChat }: {
    project: Project; role: ProjectRole; onInvite: () => void; onInstructions: () => void; onFirstChat: () => void;
}) {
    const { t } = useTranslation();
    const [dismissed, setDismissed] = useState(() => readDismissed(project.id));
    const [openedAt] = useState(() => Date.now());
    const titleId = useId();
    const members = useProjectMembersQuery(project.id);
    const chats = useProjectChatsQuery(project.id);
    const threads = useProjectThreadsQuery(project.id);
    const created = Date.parse(project.createdAt || '');
    const isNew = !Number.isNaN(created) && openedAt - created < NEW_FOR_MS;
    if (dismissed || !isNew || project.archivedAt || !canEditProject(role)) return null;
    if (!members.data || !chats.data || !threads.data) return null;
    const steps: Step[] = [
        { id: 'invite', label: t('project_frame.checklist.invite', 'Invite colleagues'), done: members.data.members.length > 0, onOpen: onInvite },
        { id: 'instructions', label: t('project_frame.checklist.instructions', 'Tell Bee what this project is about'), done: !!project.customInstructions?.trim(), onOpen: onInstructions },
        { id: 'chat', label: t('project_frame.checklist.chat', 'Start the first chat'), done: chats.data.chats.length + threads.data.length > 0, onOpen: onFirstChat },
    ];
    if (steps.every((s) => s.done)) return null;
    const dismiss = () => { writeDismissed(project.id); setDismissed(true); };
    return (
        <section className="rounded-[var(--ui-radius-lg)] border border-[var(--ui-border)] bg-[var(--ui-bg-surface)] p-4" data-testid="start-checklist"
            aria-labelledby={titleId}>
            <div className="flex items-center justify-between gap-2">
                <h2 id={titleId} className={cx('m-0 font-semibold text-[var(--ui-text)]', TEXT_SM)}>
                    {t('project_frame.checklist.title', 'Get this project going')}
                </h2>
                <IconButton icon={X} size="sm" label={t('project_frame.checklist.dismiss', 'Hide this list')} onClick={dismiss} />
            </div>
            <ol className="m-0 mt-2 flex list-none flex-col gap-1 p-0">
                {steps.map((s, i) => (
                    <li key={s.id} data-testid={`checklist-${s.id}`} data-done={s.done || undefined}>
                        <button type="button" onClick={s.onOpen} disabled={s.done}
                            className={cx('flex w-full items-center gap-2 rounded px-1 py-1 text-left enabled:hover:bg-[var(--ui-bg-subtle)]', TEXT_SM, FOCUS_RING)}>
                            <span aria-hidden="true" className={cx('grid size-5 shrink-0 place-items-center rounded-full border text-[11px]',
                                s.done ? 'border-[var(--ui-success)] bg-[var(--ui-success)] text-[var(--ui-on-primary)]' : 'border-[var(--ui-border-strong)] text-[var(--ui-text-muted)]')}>
                                {s.done ? <Check className="size-3" /> : i + 1}
                            </span>
                            <span className={cx(s.done ? 'text-[var(--ui-text-muted)] line-through' : 'text-[var(--ui-text)]')}>{s.label}</span>
                            {s.done && <span className="sr-only">{t('project_frame.checklist.done', 'Done')}</span>}
                        </button>
                    </li>
                ))}
            </ol>
        </section>
    );
}
