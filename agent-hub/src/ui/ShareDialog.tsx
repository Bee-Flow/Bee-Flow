import { useEffect, useId, useRef, useState } from 'react';
import type React from 'react';
import { Check, FolderInput, FolderOutput, Link2, UserCog, Users, X } from 'lucide-react';
import { useTranslation } from '@/hooks/useTranslation';
import { Button } from './Button';
import { Dialog } from './Dialog';
import { homeLabel, type ItemHome } from './HomeChip';
import { IconButton } from './IconButton';
import { cx, FOCUS_RING, TEXT_SM, TEXT_XS } from './cx';

/**
 * ShareDialog: the one way to see and change who can open an item (proposal
 * 5.7.12). The same from a chat, a meeting, a document and a project. Roles by
 * name: Owner, Editor, Viewer; the role list explains itself, so the words in
 * the picker, the people list and the explanation are always the same.
 *
 * The sentence under the title always states the result ("2 people and 1
 * group can open this") and follows every change.
 *
 * CONTRACT (redesign round 2): the project-frame group owns the final dialog
 * (people picker, project move, organisation); the props stay as they are, and
 * each area passes its own load/save callbacks. The optional props below
 * (`searchPeople`, `roleChoices`, the person details) are additions.
 */
export type ShareRole = 'owner' | 'editor' | 'viewer';

export interface SharePerson {
    id: string;
    name: string;
    role: ShareRole;
    /** A group rather than one person. */
    group?: boolean;
    /** One line under the name: "12 people", "through Team Belastingen". */
    detail?: string;
    /** The signed-in person: shown as "(you)", never removable here. */
    isYou?: boolean;
    /** False: listed, but managed elsewhere (a project member on a filed meeting's list). */
    removable?: boolean;
    /** Shared with by name next to the item's home (a filed meeting's attendees): not counted as one of the project's. */
    byName?: boolean;
}

/** Somebody the picker can offer. The id is handed back to onAddPerson as is. */
export interface ShareCandidate {
    id: string;
    name: string;
    group?: boolean;
    detail?: string;
}

export interface ShareDialogProps {
    open: boolean;
    onClose: () => void;
    /** The item's name, used in the title ("Share Kantoorverhuizing"). */
    itemName: string;
    home: ItemHome;
    people: SharePerson[];
    /** Whether the person may change sharing (owners); otherwise the dialog only shows who has access. */
    canManage: boolean;
    onAddPerson?: (personId: string, role: ShareRole) => Promise<void>;
    onChangeRole?: (personId: string, role: ShareRole) => Promise<void>;
    onRemovePerson?: (personId: string) => Promise<void>;
    /** "Move to project…" / "Move out of project"; the area shows its own confirmation. */
    onMoveHome?: () => void;
    /** The area's own audience editor, for what this dialog does not change (the whole organisation, groups, one role for everyone). */
    onEditAudience?: () => void;
    /** Colleagues and groups for the picker; '' asks for suggestions (shown as soon as the field has focus). */
    searchPeople?: (query: string) => Promise<ShareCandidate[]>;
    /** The roles a person can be given here; an item that only has readers passes ['viewer']. */
    roleChoices?: readonly ShareRole[];
    /** The item's address, for "Copy link": only people who can already open it get in. Absent: no button. */
    linkUrl?: string;
    /** The area's own lines under the people list (a project: what a group grants, your colour in its chats). */
    children?: React.ReactNode;
    /** The area's own words for where the item lives, where the home alone does not say it (a reader: "Shared with you by Olivia"). */
    homeText?: string;
    /** The area's own sentence under the title, where the people list is not everyone (a reader does not see who else). */
    sentence?: string;
}

type T = ReturnType<typeof useTranslation>['t'];

const roleLabel = (t: T, r: ShareRole) => t(`ui_kit.role.${r}`, r === 'owner' ? 'Owner' : r === 'editor' ? 'Editor' : 'Viewer');

function roleHint(t: T, r: ShareRole): string {
    if (r === 'owner') return t('project_frame.share.hint_owner', 'Everything, plus members and deleting');
    if (r === 'editor') return t('project_frame.share.hint_editor', 'Can change it and add to it');
    return t('project_frame.share.hint_viewer', 'Reads everything, changes nothing');
}

/** "2 people and 1 group" — who the people list adds up to. */
function whoText(t: T, people: SharePerson[]): string {
    const groups = people.filter((p) => p.group).length;
    const persons = people.length - groups;
    const p = persons === 1 ? t('project_frame.share.people_one', '1 person') : t('project_frame.share.people_other', '{count} people', { count: persons });
    const g = groups === 1 ? t('project_frame.share.groups_one', '1 group') : t('project_frame.share.groups_other', '{count} groups', { count: groups });
    if (groups === 0) return p;
    if (persons === 0) return g;
    return t('project_frame.share.people_and_groups', '{people} and {groups}', { people: p, groups: g });
}

/** The one sentence under the title: the result, in plain words. */
function shareSentence(t: T, home: ItemHome, people: SharePerson[]): string {
    if (home.kind === 'organisation') return t('project_frame.share.sentence_org', 'Everyone in your organisation can open this.');
    const others = people.filter((p) => !p.isYou);
    if (home.kind === 'private' && others.length === 0) return t('project_frame.share.sentence_private', 'Only you can open this.');
    if (people.length === 0) return t('project_frame.share.sentence_unknown', 'Who can open this is shown below.');
    if (home.kind === 'project') {
        const named = people.filter((p) => p.byName);
        const inProject = t('project_frame.share.sentence_project', '{who} in {project} can open this.', { who: whoText(t, people.filter((p) => !p.byName)), project: home.projectName });
        if (named.length === 0) return inProject;
        return `${inProject} ${t('project_frame.share.sentence_also_named', 'Also shared by name with {who}.', { who: whoText(t, named) })}`;
    }
    return t('project_frame.share.sentence_people', '{who} can open this.', { who: whoText(t, people) });
}

/** "Copy link": the address of the item; opening it still needs access. */
function CopyLink({ url }: { url: string }) {
    const { t } = useTranslation();
    const [copied, setCopied] = useState(false);
    const [failed, setFailed] = useState(false);
    const copy = async () => {
        try {
            await navigator.clipboard.writeText(url);
            setFailed(false);
            setCopied(true);
            setTimeout(() => setCopied(false), 2000);
        } catch { setFailed(true); }
    };
    return (
        <div className="flex flex-col gap-1">
            <Button variant="secondary" size="sm" icon={copied ? Check : Link2} onClick={() => void copy()} className="self-start" data-testid="share-copy-link">
                {copied ? t('ui_kit.share.link_copied', 'Link copied') : t('ui_kit.share.copy_link', 'Copy link')}
            </Button>
            {failed && <p role="alert" className={cx('m-0 text-[var(--ui-danger)]', TEXT_XS)}>{t('ui_kit.share.link_failed', 'Could not copy. Select the address in your browser instead.')}</p>}
        </div>
    );
}

function RoleSelect({ value, choices, onChange, label, disabled }: {
    value: ShareRole; choices: readonly ShareRole[]; onChange: (r: ShareRole) => void; label: string; disabled?: boolean;
}) {
    const { t } = useTranslation();
    return (
        <select
            value={value}
            aria-label={label}
            disabled={disabled}
            onChange={(e) => onChange(e.target.value as ShareRole)}
            className={cx('h-[var(--ui-height-control-sm)] rounded-[var(--ui-radius-md)] border border-[var(--ui-border-strong)] bg-[var(--ui-bg-surface)] px-2 text-[var(--ui-text)]', TEXT_SM, FOCUS_RING)}
        >
            {choices.map((r) => <option key={r} value={r}>{roleLabel(t, r)}</option>)}
        </select>
    );
}

function RoleExplanation({ choices }: { choices: readonly ShareRole[] }) {
    const { t } = useTranslation();
    return (
        <dl className={cx('m-0 grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-[var(--ui-text-muted)]', TEXT_XS)} data-testid="share-roles">
            {(['owner', ...choices.filter((r) => r !== 'owner')] as ShareRole[]).map((r) => (
                <div key={r} className="contents">
                    <dt className="font-medium text-[var(--ui-text)]">{roleLabel(t, r)}</dt>
                    <dd className="m-0">{roleHint(t, r)}</dd>
                </div>
            ))}
        </dl>
    );
}

function Suggestions({ id, items, busy, onPick }: { id: string; items: ShareCandidate[]; busy: boolean; onPick: (c: ShareCandidate) => void }) {
    const { t } = useTranslation();
    return (
        <ul id={id} role="listbox" aria-label={t('project_frame.share.suggestions', 'Suggestions')}
            className="m-0 flex max-h-48 list-none flex-col overflow-y-auto rounded-[var(--ui-radius-md)] border border-[var(--ui-border)] p-1">
            {items.slice(0, 8).map((c) => (
                <li key={c.id} role="option" aria-selected={false}>
                    <button type="button" disabled={busy} onClick={() => onPick(c)}
                        className={cx('flex w-full items-center gap-2 rounded-[var(--ui-radius-sm,6px)] px-2 py-1.5 text-left hover:bg-[var(--ui-bg-subtle)]', TEXT_SM, FOCUS_RING)}>
                        {c.group && <Users className="size-4 shrink-0 text-[var(--ui-text-muted)]" aria-hidden="true" />}
                        <span className="min-w-0 flex-1 truncate">{c.name}</span>
                        {c.detail && <span className={cx('shrink-0 text-[var(--ui-text-muted)]', TEXT_XS)}>{c.detail}</span>}
                    </button>
                </li>
            ))}
        </ul>
    );
}

/** The search field with its suggestion list. Suggestions come as soon as the field has focus. */
function PeoplePicker({ searchPeople, existing, choices, onAdd }: {
    searchPeople: (q: string) => Promise<ShareCandidate[]>;
    existing: Set<string>;
    choices: readonly ShareRole[];
    onAdd: (c: ShareCandidate, role: ShareRole) => Promise<void>;
}) {
    const { t } = useTranslation();
    const listId = useId();
    const [query, setQuery] = useState('');
    const [focused, setFocused] = useState(false);
    const [role, setRole] = useState<ShareRole>(choices.includes('editor') ? 'editor' : choices[0] ?? 'viewer');
    const [results, setResults] = useState<ShareCandidate[]>([]);
    const [error, setError] = useState<string | null>(null);
    const [busy, setBusy] = useState(false);
    const seq = useRef(0);

    useEffect(() => {
        if (!focused) return;
        const mine = ++seq.current;
        const timer = setTimeout(() => {
            searchPeople(query.trim()).then((found) => {
                if (mine === seq.current) setResults(found);
            }, () => { if (mine === seq.current) setResults([]); });
        }, query ? 200 : 0);
        return () => clearTimeout(timer);
    }, [focused, query, searchPeople]);

    const offered = results.filter((c) => !existing.has(c.id));
    const add = async (c: ShareCandidate) => {
        setBusy(true);
        setError(null);
        try {
            await onAdd(c, role);
            setQuery('');
        } catch (e) {
            setError(e instanceof Error && e.message ? e.message : t('project_frame.share.add_failed', 'Could not add this person. Try again.'));
        } finally {
            setBusy(false);
        }
    };

    return (
        <div className="flex flex-col gap-2" data-testid="share-picker">
            <div className="flex items-center gap-2">
                <input
                    type="search"
                    role="combobox"
                    aria-expanded={focused && offered.length > 0}
                    aria-controls={listId}
                    aria-autocomplete="list"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    onFocus={() => setFocused(true)}
                    placeholder={t('project_frame.share.add_placeholder', 'Add people or groups…')}
                    aria-label={t('project_frame.share.add_placeholder', 'Add people or groups…')}
                    className={cx('h-[var(--ui-height-control)] min-w-0 flex-1 rounded-[var(--ui-radius-md)] border border-[var(--ui-border-strong)] bg-[var(--ui-bg-surface)] px-3 text-[var(--ui-text)]', TEXT_SM, FOCUS_RING)}
                />
                {choices.length > 1 && <RoleSelect value={role} choices={choices} onChange={setRole} label={t('project_frame.share.new_role', 'Role for the people you add')} />}
            </div>
            {choices.length > 1 && <RoleExplanation choices={choices} />}
            {focused && offered.length > 0 && <Suggestions id={listId} items={offered} busy={busy} onPick={(c) => void add(c)} />}
            {error && <p role="alert" className={cx('m-0 text-[var(--ui-danger)]', TEXT_SM)}>{error}</p>}
        </div>
    );
}

function PersonRow({ person, canManage, choices, onChangeRole, onRemove }: {
    person: SharePerson; canManage: boolean; choices: readonly ShareRole[];
    onChangeRole?: (r: ShareRole) => void; onRemove?: () => void;
}) {
    const { t } = useTranslation();
    const editable = canManage && person.role !== 'owner' && !person.isYou && person.removable !== false;
    return (
        <li className="flex min-h-10 items-center gap-3" data-testid={`share-person-${person.id}`}>
            <span className="flex min-w-0 flex-1 flex-col">
                <span className="truncate">
                    {person.name}{person.isYou ? ` ${t('project_frame.share.you', '(you)')}` : ''}
                </span>
                {person.detail && <span className={cx('truncate text-[var(--ui-text-muted)]', TEXT_XS)}>{person.detail}</span>}
            </span>
            {editable && onChangeRole && choices.length > 1 ? (
                <RoleSelect value={person.role} choices={choices} onChange={onChangeRole} label={t('project_frame.share.role_of', 'Role of {name}', { name: person.name })} />
            ) : (
                <span className="text-[var(--ui-text-muted)]">{roleLabel(t, person.role)}</span>
            )}
            {editable && onRemove && (
                <IconButton icon={X} size="sm" label={t('project_frame.share.remove', 'Remove {name}', { name: person.name })} onClick={onRemove} />
            )}
        </li>
    );
}

export function ShareDialog({
    open, onClose, itemName, home, people, canManage, onAddPerson, onChangeRole, onRemovePerson, onMoveHome, onEditAudience, searchPeople, linkUrl,
    roleChoices = ['editor', 'viewer'], children, homeText, sentence,
}: ShareDialogProps) {
    const { t } = useTranslation();
    const headingId = useId();
    const [error, setError] = useState<string | null>(null);
    const run = async (work: () => Promise<void>) => {
        setError(null);
        try { await work(); } catch (e) {
            setError(e instanceof Error && e.message ? e.message : t('project_frame.share.change_failed', 'The change could not be saved. Try again.'));
        }
    };
    const existing = new Set(people.map((p) => p.id));
    const movingOut = home.kind === 'project';
    return (
        <Dialog open={open} onClose={onClose} title={t('ui_kit.share.title', 'Share {name}', { name: itemName })}
            description={sentence || shareSentence(t, home, people)} cancelLabel={t('project_frame.share.done', 'Done')}>
            <div className="flex flex-col gap-4">
                {canManage && onAddPerson && searchPeople && (
                    <PeoplePicker searchPeople={searchPeople} existing={existing} choices={roleChoices}
                        onAdd={(c, role) => onAddPerson(c.id, role)} />
                )}
                <section aria-labelledby={headingId} className="flex flex-col gap-1">
                    <h3 id={headingId} className={cx('m-0 font-semibold text-[var(--ui-text)]', TEXT_SM)}>
                        {t('project_frame.share.with_access', 'People with access')}
                    </h3>
                    <p className={cx('m-0 text-[var(--ui-text-muted)]', TEXT_XS)} data-testid="share-home">{homeText || homeLabel(home, t)}</p>
                    <ul className="m-0 flex list-none flex-col p-0" data-testid="share-people">
                        {people.map((p) => (
                            <PersonRow key={p.id} person={p} canManage={canManage} choices={roleChoices}
                                onChangeRole={onChangeRole ? (r) => void run(() => onChangeRole(p.id, r)) : undefined}
                                onRemove={onRemovePerson ? () => void run(() => onRemovePerson(p.id)) : undefined} />
                        ))}
                    </ul>
                    {children}
                </section>
                {error && <p role="alert" className={cx('m-0 text-[var(--ui-danger)]', TEXT_SM)}>{error}</p>}
                {linkUrl && <CopyLink url={linkUrl} />}
                {(onEditAudience || onMoveHome) && (
                    <div className="flex flex-wrap gap-2 border-t border-[var(--ui-border)] pt-3">
                        {onEditAudience && (
                            <Button variant="ghost" size="sm" icon={UserCog} onClick={onEditAudience} data-testid="share-edit-audience">
                                {t('ui_kit.share.edit_audience', 'Change who can open this…')}
                            </Button>
                        )}
                        {onMoveHome && (
                            <Button variant="ghost" size="sm" icon={movingOut ? FolderOutput : FolderInput} onClick={onMoveHome}>
                                {movingOut ? t('project_frame.move.out', 'Move out of project') : t('project_frame.move.to', 'Move to project…')}
                            </Button>
                        )}
                    </div>
                )}
            </div>
        </Dialog>
    );
}
