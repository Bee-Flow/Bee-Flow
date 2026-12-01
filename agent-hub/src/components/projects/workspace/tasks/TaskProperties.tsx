// Property controls of the task drawer: the member picker behind "Assigned
// to" (faces on a quiet button instead of a wall of chips), and the rows only
// advanced planning shows (work item type, story points, parent, sprint).

import { Check } from 'lucide-react';
import React, { useRef, useState } from 'react';
import type { ProjectTask, TaskLink } from '@/api/queries/projectTasks';
import { useTranslation } from '@/hooks/useTranslation';
import { Avatar, SelectField } from '../workspaceUi';
import { TypeIcon, typeLabel } from './TaskFields';
import { workItemType, WORK_ITEM_TYPES, type WorkItemType } from './taskPlanning';
import { MENU_ITEM, MENU_SEARCH, Popover, PROPERTY_CONTROL } from './taskDialogParts';

const STORY_POINTS = [1, 2, 3, 5, 8, 13, 21];

type Person = { id: string; name: string; avatar?: { type: 'emoji' | 'image' | 'url'; value: string }; color?: string };

const LABEL = 'max-w-[7.5rem] text-[12px] text-[var(--text-tertiary)] truncate';

function Row({ label, htmlFor, children, top = false }: { label: string; htmlFor?: string; children: React.ReactNode; top?: boolean }) {
    return (
        <>
            <div className={`${LABEL} ${top ? 'self-start pt-2' : ''}`} title={label}>{htmlFor ? <label htmlFor={htmlFor}>{label}</label> : label}</div>
            <div className="min-w-0">{children}</div>
        </>
    );
}

/** Who has the task: their faces on a quiet button, and a member list with ticks behind it. */
export function AssigneeField({ people, value, onChange, disabled }: { people: Person[]; value: string[]; onChange: (ids: string[]) => void; disabled: boolean }) {
    const { t } = useTranslation();
    const anchor = useRef<HTMLButtonElement>(null);
    const [open, setOpen] = useState(false);
    const [search, setSearch] = useState('');
    const chosen = value.map(id => people.find(p => p.id === id)).filter((p): p is Person => !!p);
    const query = search.trim().toLocaleLowerCase();
    const shown = query ? people.filter(p => p.name.toLocaleLowerCase().includes(query)) : people;
    const label = t('project_tasks.assignees', 'Assigned to');
    if (!people.length && !chosen.length) return <span className="block px-2 text-[12.5px] text-[var(--text-tertiary)]">{t('project_tasks.no_people', 'Nobody to give this to yet.')}</span>;
    return (
        <>
            <button ref={anchor} type="button" onClick={() => setOpen(o => !o)} disabled={disabled} aria-haspopup="dialog" aria-expanded={open}
                aria-label={`${label}: ${chosen.length ? chosen.map(p => p.name).join(', ') : t('project_tasks.not_assigned', 'Not assigned')}`}
                className={`${PROPERTY_CONTROL} flex items-center gap-2 text-left`}>
                {chosen.length ? (
                    <>
                        <span className="flex -space-x-1.5 flex-none">
                            {chosen.slice(0, 3).map(p => <Avatar key={p.id} name={p.name} size="sm" picture={p.avatar} color={p.color} className="!w-5 !h-5 !text-[9px] !ring-[var(--bg-card)]" />)}
                        </span>
                        <span className="truncate">{chosen.length === 1 ? chosen[0].name : `${chosen[0].name} +${chosen.length - 1}`}</span>
                    </>
                ) : <span className="text-[var(--text-tertiary)]">{t('project_tasks.not_assigned', 'Not assigned')}</span>}
            </button>
            <Popover open={open} onClose={() => { setOpen(false); setSearch(''); }} anchorRef={anchor} width={248} label={label}>
                {people.length > 8 && (
                    <input type="search" value={search} onChange={e => setSearch(e.target.value)} placeholder={t('project_tasks.search_people', 'Search people')}
                        aria-label={t('project_tasks.search_people', 'Search people')} className={MENU_SEARCH} />
                )}
                <div role="group" aria-label={label}>
                    {shown.map((p) => {
                        const on = value.includes(p.id);
                        return (
                            <button key={p.id} type="button" aria-pressed={on} className={MENU_ITEM}
                                onClick={() => onChange(on ? value.filter(id => id !== p.id) : [...value, p.id])}>
                                <Avatar name={p.name} size="sm" picture={p.avatar} color={p.color} className="!w-5 !h-5 !text-[9px] ring-0" />
                                <span className="flex-1 truncate">{p.name}</span>
                                {on && <Check className="w-3.5 h-3.5 flex-none text-[var(--accent-primary)]" aria-hidden="true" />}
                            </button>
                        );
                    })}
                </div>
            </Popover>
        </>
    );
}

export interface PlanningRowsProps {
    ids: string;
    locked: boolean;
    itemType: WorkItemType; onItemType: (type: WorkItemType) => void;
    points: number | null; onPoints: (p: number | null) => void;
    parentTaskId: string | null; parentOptions: ProjectTask[]; parent: ProjectTask | null; onParent: (id: string | null) => void;
    sprint: string | null;
    onOpen?: (link: TaskLink) => void;
}

/** Where it sits in the plan: type, estimate, parent and sprint. */
export function PlanningRows(p: PlanningRowsProps) {
    const { t } = useTranslation();
    const { ids, locked } = p;
    const epic = p.itemType === 'epic';
    const parentLabel = t('project_tasks.parent_work_item', 'Parent work item');
    const parent = p.parent;
    return (
        <div className="grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-3 gap-y-1" data-testid="task-planning-fields">
            <Row label={t('project_tasks.work_item_type', 'Work item type')} htmlFor={`${ids}-type`}>
                <SelectField id={`${ids}-type`} bare wrapperClassName="relative block" className={PROPERTY_CONTROL} value={p.itemType} disabled={locked} onChange={e => p.onItemType(e.target.value as WorkItemType)}>
                    {WORK_ITEM_TYPES.map(type => <option key={type} value={type}>{typeLabel(t, type)}</option>)}
                </SelectField>
            </Row>
            <Row label={t('project_tasks.story_points', 'Story points')} htmlFor={`${ids}-points`}>
                <SelectField id={`${ids}-points`} bare wrapperClassName="relative block" className={`${PROPERTY_CONTROL} tabular-nums ${p.points == null ? 'text-[var(--text-tertiary)]' : ''}`} value={p.points ?? ''} disabled={locked}
                    onChange={e => p.onPoints(e.target.value ? Number(e.target.value) : null)}>
                    <option value="">{t('project_tasks.not_estimated', 'Not estimated')}</option>
                    {STORY_POINTS.map(point => <option key={point} value={point}>{point}</option>)}
                </SelectField>
            </Row>
            <Row label={t('project_tasks.parent', 'Parent')} htmlFor={locked ? undefined : `${ids}-parent`}>
                {locked ? (
                    parent ? (
                        <button type="button" onClick={() => p.onOpen?.({ kind: 'task', id: parent.id })} disabled={!p.onOpen}
                            className={`${PROPERTY_CONTROL} !h-auto min-h-8 !cursor-pointer flex items-center gap-1.5 py-1 text-left disabled:!cursor-default`}>
                            <TypeIcon type={workItemType(parent)} /><span className="min-w-0 wrap-anywhere">{parent.title}</span>
                        </button>
                    ) : <span className="block px-2 text-[13px] text-[var(--text-tertiary)]">—</span>
                ) : (
                    <SelectField id={`${ids}-parent`} aria-label={parentLabel} bare wrapperClassName="relative block" className={`${PROPERTY_CONTROL} ${p.parentTaskId ? '' : 'text-[var(--text-tertiary)]'}`}
                        value={p.parentTaskId || ''} disabled={epic}
                        title={epic ? t('project_tasks.epics_top_level', 'Epics are top-level') : t('project_tasks.parent_hint', 'Epics contain stories; stories can contain tasks.')}
                        onChange={e => p.onParent(e.target.value || null)}>
                        <option value="">{epic ? t('project_tasks.epics_top_level', 'Epics are top-level') : t('project_tasks.no_parent', 'No parent')}</option>
                        {p.parentOptions.map(option => <option key={option.id} value={option.id}>{option.title} · {typeLabel(t, workItemType(option))}</option>)}
                    </SelectField>
                )}
            </Row>
            {p.sprint && (
                <Row label={t('project_tasks.sprint_label', 'Sprint')}>
                    <span className="block px-2 text-[13px] text-[var(--text-primary)] truncate">{p.sprint}</span>
                </Row>
            )}
        </div>
    );
}
