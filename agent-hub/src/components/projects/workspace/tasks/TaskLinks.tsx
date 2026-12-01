// What a task is about, as one "Links" list in the task drawer: the
// documents, meetings, chats and other tasks it points at, and the tasks that
// point at it. One "+ Link…" picker adds any of them. A link to a task can
// say "depends on", which the planning timeline draws.

import { Plus, Search, X } from 'lucide-react';
import { useRef, useState } from 'react';
import { linkKey, type ProjectTask, type TaskLink } from '@/api/queries/projectTasks';
import { useTranslation } from '@/hooks/useTranslation';
import { SelectField } from '../workspaceUi';
import { LINK_ICON, useTaskLinks, type LinkOption } from './taskLinks';
import { ROW, TaskTitle } from './TaskRelations';
import { GHOST_ACTION, ICON_BUTTON, MENU_ITEM, MENU_LABEL, MENU_SEARCH, Popover, REVEAL } from './taskDialogParts';

/** A task can hold at most this many links of all kinds together (the server's cap). */
const MAX_LINKS = 25;

const ROW_TITLE = 'flex-1 min-w-0 flex items-center gap-2 text-left text-[13px] text-[var(--text-primary)] disabled:cursor-default';

type PickerKind = 'document' | 'notebook' | 'meeting' | 'chat' | 'task';

/** The one picker: the project's documents, notebooks, meetings, chats and tasks, grouped by kind. */
function LinkPicker({ open, onClose, anchorRef, label, options, onPick }: {
    open: boolean; onClose: () => void; anchorRef: React.RefObject<HTMLButtonElement | null>; label: string; options: LinkOption[]; onPick: (link: TaskLink) => void;
}) {
    const { t } = useTranslation();
    const [search, setSearch] = useState('');
    const query = search.trim().toLocaleLowerCase();
    const addable = query ? options.filter(o => o.label.toLocaleLowerCase().includes(query)) : options;
    const groups: [PickerKind, string][] = [
        ['document', t('project_tasks.link_documents', 'Documents')],
        ['notebook', t('project_tasks.link_notebooks', 'Notebooks')],
        ['meeting', t('project_tasks.link_meetings', 'Meetings')],
        ['chat', t('project_tasks.link_chats', 'Chats')],
        ['task', t('project_tasks.title', 'Tasks')],
    ];
    return (
        <Popover open={open} onClose={() => { setSearch(''); onClose(); }} anchorRef={anchorRef} align="left" width={320} label={label} testId="task-link-picker">
            {options.length > 8 && (
                <div className="relative">
                    <Search className="absolute left-2.5 top-2 w-3.5 h-3.5 text-[var(--text-tertiary)] pointer-events-none" aria-hidden="true" />
                    <input type="search" value={search} onChange={event => setSearch(event.target.value)} placeholder={t('project_tasks.search_links', 'Search…')}
                        aria-label={t('project_tasks.search_links', 'Search…')} className={`${MENU_SEARCH} pl-8`} />
                </div>
            )}
            {groups.map(([kind, name]) => {
                const of = addable.filter(o => o.link.kind === kind).slice(0, 50);
                if (!of.length) return null;
                const Icon = LINK_ICON[kind];
                return (
                    <div key={kind} role="group" aria-label={name}>
                        <div className={MENU_LABEL} aria-hidden="true">{name}</div>
                        {of.map(o => (
                            <button key={linkKey(o.link)} type="button" className={`${MENU_ITEM} !h-auto min-h-8 py-1`} onClick={() => { setSearch(''); onPick(o.link); }}>
                                <Icon className="w-3.5 h-3.5 flex-none text-[var(--text-tertiary)]" aria-hidden="true" />
                                <span className="min-w-0 wrap-anywhere">{o.label}</span>
                            </button>
                        ))}
                    </div>
                );
            })}
            {!addable.length && <p className="m-0 px-2.5 py-3 text-center text-[12.5px] text-[var(--text-tertiary)]">{t('project_tasks.nothing_to_link', 'Nothing left to link')}</p>}
        </Popover>
    );
}

interface RowsProps {
    task: ProjectTask;
    tasks: ProjectTask[];
    links: TaskLink[];
    labelOf: (link: TaskLink) => string;
    onChange: (links: TaskLink[]) => void;
    onOpen?: (link: TaskLink) => void;
    disabled: boolean;
}

function RemoveLink({ name, onRemove }: { name: string; onRemove: () => void }) {
    const { t } = useTranslation();
    return (
        <button type="button" onClick={onRemove}
            aria-label={t('project_work.tasks.remove_link', 'Remove the link to {name}', { name })} title={t('project_tasks.remove_link', 'Remove link')}
            className={`${ICON_BUTTON} !w-6 !h-6 hover:!text-[var(--error-ink)] ${REVEAL}`}>
            <X className="w-3.5 h-3.5" aria-hidden="true" />
        </button>
    );
}

/** A link to another task: its title, whether this one depends on it, and the way to take it off. */
function TaskLinkRow({ item, depends, onRelation, onRemove, onOpen, disabled }: {
    item: ProjectTask; depends: boolean; onRelation: (relation: string) => void; onRemove: () => void; onOpen?: (link: TaskLink) => void; disabled: boolean;
}) {
    const { t } = useTranslation();
    const relationLabel = t('project_tasks.relationship_with', 'Relationship with {title}', { title: item.title });
    return (
        <li className={ROW}>
            <TaskTitle item={item} onOpen={onOpen} />
            {disabled
                ? depends && <span className="flex-none text-[11.5px] text-[var(--info-ink)]">{t('project_tasks.relation_depends_on', 'Depends on')}</span>
                : (
                    <SelectField aria-label={relationLabel} title={relationLabel} value={depends ? 'depends_on' : 'related'}
                        onChange={event => onRelation(event.target.value)}
                        bare wrapperClassName="relative inline-block flex-none" className={`h-7 px-1.5 rounded-md border-0 bg-transparent text-[12px] cursor-pointer hover:bg-[var(--bg-tertiary)] [&>option]:bg-[var(--bg-card)] [&>option]:text-[var(--text-primary)] ${depends ? 'text-[var(--info-ink)]' : 'text-[var(--text-tertiary)]'}`}>
                        <option value="related">{t('project_tasks.relation_related', 'Related')}</option>
                        <option value="depends_on">{t('project_tasks.relation_depends_on', 'Depends on')}</option>
                    </SelectField>
                )}
            {!disabled && <RemoveLink name={item.title} onRemove={onRemove} />}
        </li>
    );
}

/** The rows: documents, meetings and chats first, then tasks, then the tasks that link here. */
function LinkRows({ task, tasks, links, labelOf, onChange, onOpen, disabled }: RowsProps) {
    const { t } = useTranslation();
    const byId = new Map(tasks.map(item => [item.id, item]));
    const held = new Set(links.map(linkKey));
    const incoming = tasks.filter(item => item.id !== task.id && !held.has(`task:${item.id}`) && item.links.some(link => link.kind === 'task' && link.id === task.id));
    const remove = (gone: TaskLink) => onChange(links.filter(link => linkKey(link) !== linkKey(gone)));
    const setRelation = (id: string, relation: string) => onChange(links.map(link => (link.kind === 'task' && link.id === id
        ? { kind: 'task' as const, id, ...(relation === 'depends_on' ? { relation: 'depends_on' as const } : {}) }
        : link)));
    if (!links.length && !incoming.length) return null;
    return (
        <ul className="list-none m-0 mt-1 p-0">
            {links.filter(link => link.kind !== 'task').map((link) => {
                const Icon = LINK_ICON[link.kind];
                const name = labelOf(link);
                return (
                    <li key={linkKey(link)} className={ROW}>
                        <button type="button" onClick={() => onOpen?.(link)} disabled={!onOpen} className={ROW_TITLE}>
                            <Icon className="w-3.5 h-3.5 flex-none text-[var(--text-tertiary)]" aria-hidden="true" />
                            <span className="min-w-0 wrap-anywhere">{name}</span>
                        </button>
                        {!disabled && <RemoveLink name={name} onRemove={() => remove(link)} />}
                    </li>
                );
            })}
            {links.map((link) => {
                const item = link.kind === 'task' ? byId.get(link.id) : undefined;
                if (link.kind !== 'task' || !item) return null;
                return <TaskLinkRow key={linkKey(link)} item={item} depends={link.relation === 'depends_on'} disabled={disabled} onOpen={onOpen}
                    onRelation={relation => setRelation(item.id, relation)} onRemove={() => remove(link)} />;
            })}
            {incoming.map(item => (
                <li key={item.id} className={ROW}>
                    <TaskTitle item={item} onOpen={onOpen} />
                    <span className="flex-none text-[11.5px] text-[var(--text-tertiary)]">{t('project_tasks.links_here', 'links here')}</span>
                </li>
            ))}
        </ul>
    );
}

export default function TaskLinks({ projectId, task, tasks, links, onChange, onOpen, disabled }: Omit<RowsProps, 'labelOf'> & { projectId: string }) {
    const { t } = useTranslation();
    const anchor = useRef<HTMLButtonElement>(null);
    const [open, setOpen] = useState(false);
    const { options, labelOf } = useTaskLinks(projectId);
    const held = new Set(links.map(linkKey));
    const pickable: LinkOption[] = [
        ...options.filter(o => !held.has(linkKey(o.link))),
        ...tasks.filter(item => item.id !== task.id && !item.unreadable && item.title.trim() && !held.has(`task:${item.id}`))
            .map(item => ({ link: { kind: 'task' as const, id: item.id }, label: item.title })),
    ];
    const full = links.length >= MAX_LINKS;
    const linkedHere = tasks.some(item => item.id !== task.id && item.links.some(link => link.kind === 'task' && link.id === task.id));
    if (disabled && !links.length && !linkedHere) return null;
    const addLabel = t('project_work.tasks.add_link', 'Link a document, meeting, chat or task');
    return (
        <section aria-labelledby={`task-links-${task.id}`} data-testid="task-links">
            <h3 id={`task-links-${task.id}`} className="m-0 text-[length:var(--ui-text-sm)] font-semibold text-[var(--ui-text)]">{t('project_work.tasks.links', 'Links')}</h3>
            <LinkRows task={task} tasks={tasks} links={links} labelOf={labelOf} onChange={onChange} onOpen={onOpen} disabled={disabled} />
            {!disabled && (
                <button type="button" ref={anchor} className={`${GHOST_ACTION} -ml-1.5 mt-1`} onClick={() => setOpen(o => !o)} disabled={full} aria-haspopup="dialog" aria-expanded={open}
                    title={full ? t('project_tasks.max_links', 'Maximum 25 links') : undefined} data-testid="task-add-link">
                    <Plus className="w-3.5 h-3.5" aria-hidden="true" />{addLabel}
                </button>
            )}
            <LinkPicker open={open} onClose={() => setOpen(false)} anchorRef={anchor} label={addLabel} options={pickable}
                onPick={(link) => { onChange([...links, link]); setOpen(false); anchor.current?.focus(); }} />
        </section>
    );
}
