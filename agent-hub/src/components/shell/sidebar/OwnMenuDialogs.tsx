// The two dialogs of a person's own menu: the name of a category or a submenu (a new one, or another name for one),
// and "Add to your menu", which finds anything that can be kept by name and puts it where the person says: directly
// in the menu, under Pinned, in a category or in a submenu. It offers only what this person may open: their places
// of More, projects, agents, published apps, forms and webpages, and their sections of Studio and admin pages.
import { AppWindow, Bot, Check, ClipboardList, CodeXml, CornerDownRight, FolderOpen, FolderPlus, Globe, Plus, Shield, type LucideIcon } from 'lucide-react';
import { useMemo, useState } from 'react';
import type { TranslateFn } from '@/hooks/useTranslation';
import { Button } from '@/ui/Button';
import { cx, TEXT_SM, TEXT_XS } from '@/ui/cx';
import { Dialog } from '@/ui/Dialog';
import { SearchField, Select, TextField } from '@/ui/fields';
import { PINNED, leafKey, whereIs, type MenuLeaf, type Where } from './menuLayout';
import { nameOfThing, type LinkKind, type MenuSources } from './menuView';
import { whereOptions } from './menuWhere';
import type { Naming, OwnMenu } from './useOwnMenu';

/** How many of one kind are listed at once: the search finds the rest. */
const PER_KIND = 6;

/** The words of the name dialog, by what the name is for. */
function namingTexts(t: TranslateFn, naming: Naming): { title: string; hint?: string; action: string; label: string; placeholder: string } {
    const category = { label: t('own_menu.name_label', 'Name of the category'), placeholder: t('own_menu.name_placeholder', 'For example: Handy') };
    const submenu = { label: t('own_menu.submenu_name_label', 'Name of the submenu'), placeholder: t('own_menu.submenu_name_placeholder', 'For example: Clients') };
    if (naming.mode === 'new') {
        return { ...category, title: t('own_menu.name_new_title', 'New category'), action: t('own_menu.name_create', 'Create'), hint: t('own_menu.name_new_hint', 'A category is a heading of your own in the menu. Put under it whatever you use together.') };
    }
    if (naming.mode === 'new-menu') {
        return { ...submenu, title: t('own_menu.submenu_new_title', 'New submenu'), action: t('own_menu.name_create', 'Create'), hint: t('own_menu.submenu_new_hint', 'A submenu is a row that folds open over what you put in it.') };
    }
    const save = t('ui_kit.save', 'Save');
    return naming.menu
        ? { ...submenu, title: t('own_menu.submenu_rename_title', 'Rename submenu'), action: save }
        : { ...category, title: t('own_menu.name_rename_title', 'Rename category'), action: save };
}

function NameDialog({ t, own, naming }: { t: TranslateFn; own: OwnMenu; naming: Naming }) {
    const [name, setName] = useState(naming.mode === 'rename' ? naming.label : '');
    const texts = namingTexts(t, naming);
    const close = () => own.setNaming(null);
    /** Makes what the name is for; its id, or null when nothing new was made. */
    const make = (): string | null => {
        if (naming.mode === 'new') return own.addGroup(name, naming.leaf);
        if (naming.mode === 'new-menu') return own.addSubMenu(name, naming.where, naming.leaf);
        own.rename(naming.id, name);
        return null;
    };
    const save = () => {
        if (!name.trim()) return;
        const id = make();
        // Made from "Add to your menu": what is added next goes into the new category or submenu.
        if (id && own.adding !== null) own.setAdding(id);
        close();
    };
    return (
        <Dialog open onClose={close} title={texts.title} description={texts.hint} primary={{ label: texts.action, onClick: save, disabled: !name.trim() }}>
            <TextField
                value={name}
                maxLength={60}
                onChange={(e) => setName(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); save(); } }}
                aria-label={texts.label}
                placeholder={texts.placeholder}
                className="w-full"
                data-testid="own-menu-category-name"
            />
        </Dialog>
    );
}

interface Candidate {
    leaf: MenuLeaf;
    Icon: LucideIcon;
}

interface CandidateGroup {
    id: string;
    label: string;
    items: Candidate[];
    /** Listed whole: there are only a few (the places of More). */
    all?: boolean;
}

/** Everything this person can keep in the menu, by kind. Meetings are kept from the Meetings list itself. */
function candidateGroups(t: TranslateFn, sources: MenuSources): CandidateGroup[] {
    const things = (kind: 'app' | 'form' | 'webpage', Icon: LucideIcon, rows: MenuSources['lists']['apps']): Candidate[] => (
        (rows ?? []).map((row) => ({ leaf: { kind, id: String(row.id), label: nameOfThing(row) }, Icon })).filter(({ leaf }) => !!leaf.label)
    );
    const links = (kind: LinkKind, fallback: LucideIcon): Candidate[] => (
        (sources.links[kind] ?? []).map((link) => ({ leaf: { kind, id: link.id, label: link.label }, Icon: link.Icon ?? fallback }))
    );
    const has = (id: string) => sources.places.some((place) => place.id === id);
    return [
        { id: 'places', all: true, label: t('own_menu.kind_places', 'Places'), items: sources.places.filter((place) => place.pinnable).map((place) => ({ leaf: { kind: 'place' as const, id: place.id, label: place.label }, Icon: place.Icon })) },
        { id: 'projects', label: t('shell.places.projects', 'Projects'), items: sources.showProjects ? sources.projects.map((project) => ({ leaf: { kind: 'project' as const, id: project.id, label: project.name }, Icon: FolderOpen })) : [] },
        { id: 'agents', label: t('shell.places.agents', 'Agents'), items: sources.agents.filter((agent) => !!agent.name).map((agent) => ({ leaf: { kind: 'agent' as const, id: agent.id, label: agent.name || '' }, Icon: Bot })) },
        { id: 'apps', label: t('toolbox.tab.apps', 'Applications'), items: has('apps') ? things('app', AppWindow, sources.lists.apps) : [] },
        { id: 'forms', label: t('toolbox.tab.forms', 'Forms'), items: has('forms') ? things('form', ClipboardList, sources.lists.forms) : [] },
        { id: 'webpages', label: t('toolbox.tab.webpages', 'Webpages'), items: has('webpages') ? things('webpage', Globe, sources.lists.webpages) : [] },
        { id: 'studio', label: t('studio.sidebar_link', 'Studio'), items: links('studio', CodeXml) },
        { id: 'admin', label: t('admin_shell.search_where', 'Admin'), items: links('admin', Shield) },
    ];
}

/** The groups with what matches the words typed (everything without words), a name that starts with them first; empty groups left out. */
export function matchingCandidates(groups: readonly CandidateGroup[], query: string): CandidateGroup[] {
    const needle = query.trim().toLowerCase();
    return groups.map((group) => {
        const hits = needle ? group.items.filter(({ leaf }) => (leaf.label || '').toLowerCase().includes(needle)) : group.items;
        const starts = ({ leaf }: Candidate) => ((leaf.label || '').toLowerCase().startsWith(needle) ? 0 : 1);
        return { ...group, items: needle ? [...hits].sort((a, b) => starts(a) - starts(b)) : hits };
    }).filter((group) => group.items.length > 0);
}

/** Where the item is in the menu now; null when it is not in it. A pinned project or a favourite agent nobody placed is under Pinned. */
function placeOf(own: OwnMenu, leaf: MenuLeaf): Where | null {
    if (!own.isKept(leaf)) return null;
    return whereIs(own.layout, leafKey(leaf)) ?? PINNED;
}

/** What the button of a candidate does: add it, move it here from another part of the menu, or take it out. */
function candidateAction(t: TranslateFn, own: OwnMenu, leaf: MenuLeaf, target: Where) {
    const at = placeOf(own, leaf);
    const name = leaf.label || '';
    if (at === null) return { text: t('own_menu.add', 'Add'), label: t('more_menu.pin', 'Keep {name} in the menu', { name }), icon: Plus, pressed: false, run: () => own.keep(leaf, target) };
    if (at !== target) return { text: t('own_menu.move_here', 'Move here'), label: t('own_menu.move_here_label', 'Move {name} here', { name }), icon: CornerDownRight, pressed: undefined, run: () => own.keep(leaf, target) };
    return { text: t('own_menu.added', 'In your menu'), label: t('more_menu.unpin', 'Remove {name} from the menu', { name }), icon: Check, pressed: true, run: () => own.remove(leaf) };
}

function CandidateRow({ t, own, candidate, target }: { t: TranslateFn; own: OwnMenu; candidate: Candidate; target: Where }) {
    const { leaf, Icon } = candidate;
    const action = candidateAction(t, own, leaf, target);
    return (
        <li className="flex items-center gap-2.5 rounded-[var(--ui-radius-md)] px-2 py-1">
            <Icon className="size-[18px] shrink-0 text-[var(--ui-text-muted)]" strokeWidth={1.75} aria-hidden="true" />
            <span className="min-w-0 flex-1 truncate">{leaf.label}</span>
            <Button variant={action.pressed ? 'ghost' : 'secondary'} size="sm" icon={action.icon} aria-pressed={action.pressed} aria-label={action.label}
                onClick={action.run} data-testid={`own-menu-add-${leaf.kind}-${leaf.id}`}>
                {action.text}
            </Button>
        </li>
    );
}

function CandidateSection({ t, own, group, target }: { t: TranslateFn; own: OwnMenu; group: CandidateGroup; target: Where }) {
    const shown = group.all ? group.items : group.items.slice(0, PER_KIND);
    return (
        <section aria-label={group.label} className="pb-2">
            <div className={cx('px-2 pb-1 pt-1.5 font-medium text-[var(--ui-text-subtle)]', TEXT_XS)} aria-hidden="true">{group.label}</div>
            <ul className="m-0 list-none p-0">
                {shown.map((candidate) => <CandidateRow key={leafKey(candidate.leaf)} t={t} own={own} candidate={candidate} target={target} />)}
            </ul>
            {group.items.length > shown.length && (
                <p className={cx('m-0 px-2 pt-1 text-[var(--ui-text-subtle)]', TEXT_XS)}>
                    {t('own_menu.add_more', '{count} more. Type a name to find one.', { count: group.items.length - shown.length })}
                </p>
            )}
        </section>
    );
}

function AddDialog({ t, own, where }: { t: TranslateFn; own: OwnMenu; where: Where }) {
    const [query, setQuery] = useState('');
    const groups = useMemo(() => candidateGroups(t, own.sources), [t, own.sources]);
    const shown = matchingCandidates(groups, query);
    const options = whereOptions(t, own.layout);
    // The category or submenu it was opened for may be gone (deleted meanwhile): then Pinned.
    const target = options.some((option) => option.where === where) ? where : PINNED;
    return (
        <Dialog open onClose={() => own.setAdding(null)} cancelLabel={t('ui_kit.close', 'Close')}
            title={t('own_menu.add_title', 'Add to your menu')}
            description={t('own_menu.add_hint', 'Keep what you use often one click away: directly in the menu, under Pinned, in a category of your own or in a submenu.')}>
            <div className="flex flex-col gap-3" data-testid="own-menu-add-dialog">
                {/* First in the dialog, so it has the focus when the dialog opens: typing finds at once. */}
                <SearchField value={query} onChange={setQuery} label={t('own_menu.add_search', 'Search by name')} data-testid="own-menu-add-search" />
                <div className="flex flex-col gap-1.5">
                    <div className="flex items-center gap-2">
                        <label className={cx('shrink-0 text-[var(--ui-text-muted)]', TEXT_SM)} htmlFor="own-menu-target">{t('own_menu.add_to', 'Add to')}</label>
                        <Select id="own-menu-target" value={target} onChange={(e) => own.setAdding(e.target.value)} wrapperClassName="flex-1" data-testid="own-menu-target">
                            {options.map((option) => <option key={option.where} value={option.where}>{option.label}</option>)}
                        </Select>
                    </div>
                    <div className="flex items-center justify-end gap-1.5">
                        <Button variant="ghost" size="sm" icon={FolderPlus} onClick={() => own.setNaming({ mode: 'new' })} data-testid="own-menu-new-category">
                            {t('own_menu.new_category_button', 'New category')}
                        </Button>
                        <Button variant="ghost" size="sm" icon={CornerDownRight} onClick={() => own.setNaming({ mode: 'new-menu', where: target })} data-testid="own-menu-new-submenu">
                            {t('own_menu.new_submenu_button', 'New submenu')}
                        </Button>
                    </div>
                </div>
                <div className="custom-scrollbar -mx-2 max-h-[46vh] min-h-32 overflow-y-auto px-2">
                    {shown.length === 0 && <p className={cx('m-0 py-2 text-[var(--ui-text-muted)]', TEXT_SM)} role="status">{t('own_menu.list_no_match', 'Nothing matches.')}</p>}
                    {shown.map((group) => <CandidateSection key={group.id} t={t} own={own} group={group} target={target} />)}
                </div>
            </div>
        </Dialog>
    );
}

/** The dialogs of the person's own menu, drawn once by the sidebar. The name dialog opens above the other. */
export default function OwnMenuDialogs({ t, own }: { t: TranslateFn; own: OwnMenu }) {
    return (
        <>
            {own.adding !== null && <AddDialog t={t} own={own} where={own.adding} />}
            {own.naming && <NameDialog key={own.naming.mode === 'rename' ? own.naming.id : own.naming.mode} t={t} own={own} naming={own.naming} />}
        </>
    );
}
