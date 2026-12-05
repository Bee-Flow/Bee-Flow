// The rows of a person's own menu (sidebar/menuLayout): what they keep directly in the menu, under Pinned and in
// the categories they made. One row for every kind (a place of More, a project, an agent, an app, a form, a
// webpage, a meeting): a click opens it, a place that holds many things opens their list beside the row, and the
// row's own menu (⋯, or a right-click) moves it to another part of the menu, up or down, or takes it out. On the
// rail of the shut menu the same rows are icons.
import { AppWindow, ArrowDown, ArrowUp, Bot, ChevronRight, ClipboardList, CodeXml, CornerDownRight, FolderOpen, FolderPlus, Globe, HeartOff, Mic, Pencil, PinOff, Plus, Shield, Trash2, type LucideIcon } from 'lucide-react';
import { useRef, useState, type ReactNode } from 'react';
import { projectIcon } from '@/components/projects/workspace/projectVisuals';
import type { TranslateFn } from '@/hooks/useTranslation';
import { Menu, useRowContextMenu, type MenuItem } from '@/ui/Menu';
import { focusPageHeading } from '@/ui/SkipLink';
import { DEFAULT_AGENT_EMOJI, isImageAvatar, pickAgentAvatar, resolveAvatarSrc } from '@/utils/agentAvatar';
import { PINNED, SUBMENU, isSubMenu, type Where } from './menuLayout';
import { leafOfDrawn, type DrawnGroup, type DrawnLeaf } from './menuView';
import { whereOptions } from './menuWhere';
import PlaceListPanel from './PlaceListPanel';
import RailTooltip from './RailTooltip';
import { SectionHeading, useFold } from './SectionHeading';
import type { SidebarAgent } from './sidebarConversations';
import { RAIL_ITEM, RAIL_ITEM_ACTIVE, RAIL_ITEM_IDLE, ROW, ROW_ACTIVE, ROW_IDLE } from './sidebarTokens';
import type { OwnMenu } from './useOwnMenu';

/** What every row needs from the sidebar. */
export interface OwnRowsContext {
    t: TranslateFn;
    own: OwnMenu;
    /** A phone has no room beside the menu: a place opens its page, not its list. */
    isMobile: boolean;
    /** Opens the item (the drawer of a phone closes first). */
    onOpen: (leaf: DrawnLeaf) => void;
    onNavigate: (page: string) => void;
}

/** The icon of a kind, for an item that brings none of its own. */
const KIND_ICON: Readonly<Partial<Record<DrawnLeaf['kind'], LucideIcon>>> = { app: AppWindow, form: ClipboardList, webpage: Globe, meeting: Mic, studio: CodeXml, admin: Shield };

function AgentGlyph({ agent, size }: { agent: SidebarAgent; size: string }) {
    const av = pickAgentAvatar(agent);
    return (
        <span aria-hidden="true" className={`${size} shrink-0 overflow-hidden rounded-[var(--ui-radius-sm)] flex items-center justify-center text-[13px] leading-none bg-[var(--ui-bg-subtle)]`}>
            {isImageAvatar(av) ? <img src={resolveAvatarSrc(av)} alt="" loading="lazy" className="h-full w-full object-cover" /> : (av || agent.name?.[0]?.toUpperCase() || DEFAULT_AGENT_EMOJI)}
        </span>
    );
}

/** What stands before the name: the place's or the kind's icon, the project's own, the agent's face. */
function Glyph({ leaf, rail }: { leaf: DrawnLeaf; rail: boolean }) {
    if (leaf.project) return <span aria-hidden="true" className={`${rail ? 'text-[17px]' : 'w-[18px] text-[13px]'} shrink-0 text-center leading-none`}>{projectIcon(leaf.project.icon)}</span>;
    if (leaf.agent) return <AgentGlyph agent={leaf.agent} size={rail ? 'size-6' : 'size-[18px]'} />;
    const Icon = leaf.place?.Icon ?? leaf.Icon ?? KIND_ICON[leaf.kind] ?? FolderOpen;
    if (rail) return <Icon className="size-5" strokeWidth={1.75} aria-hidden="true" />;
    return <Icon className={`size-[18px] shrink-0 ${leaf.active ? 'text-[var(--ui-text)]' : 'text-[var(--ui-text-muted)]'}`} strokeWidth={1.75} aria-hidden="true" />;
}

/**
 * What the row is, said after its name for a screen reader and shown as a quiet icon at its end: a project, an
 * agent, and a section of Studio or an admin page, which can wear the name of a place (`named`: the rail says it too).
 */
function kindOf(t: TranslateFn, leaf: DrawnLeaf): { label: string; icon: LucideIcon; named?: boolean } | null {
    if (leaf.kind === 'project') return { label: t('shell.pinned_kind_project', 'Project'), icon: FolderOpen };
    if (leaf.kind === 'agent') return { label: t('shell.pinned_kind_agent', 'Agent'), icon: Bot };
    if (leaf.kind === 'studio') return { label: t('studio.sidebar_link', 'Studio'), icon: CodeXml, named: true };
    if (leaf.kind === 'admin') return { label: t('admin_shell.search_where', 'Admin'), icon: Shield, named: true };
    return null;
}

function removeItem(t: TranslateFn, leaf: DrawnLeaf): Pick<MenuItem, 'label' | 'icon'> {
    if (leaf.kind === 'agent') return { label: t('shell.pinned_unfavourite', 'Remove {name} from favourite agents', { name: leaf.label }), icon: HeartOff };
    return { label: t('own_menu.remove', 'Remove from the menu'), icon: PinOff };
}

/** The row's own menu: where it is shown, its order there, and out of the menu. */
function leafMenuItems({ t, own }: OwnRowsContext, leaf: DrawnLeaf, index: number, count: number): MenuItem[] {
    const showIn = t('own_menu.show_in', 'Show in');
    const arrange = t('own_menu.arrange', 'Arrange');
    const stored = leafOfDrawn(leaf);
    const to = (id: string, label: string, where: Where): MenuItem => ({
        id, label, group: showIn, checked: leaf.where === where, onSelect: () => { if (leaf.where !== where) own.keep(stored, where); },
    });
    return [
        ...whereOptions(t, own.layout).map((option) => to(`in-${option.where}`, option.label, option.where)),
        { id: 'in-new', label: t('own_menu.new_category', 'New category…'), icon: FolderPlus, group: showIn, onSelect: () => own.setNaming({ mode: 'new', leaf: stored }) },
        ...(isSubMenu(stored) ? [] : [{ id: 'in-new-menu', label: t('own_menu.new_submenu', 'New submenu…'), icon: CornerDownRight, group: showIn, onSelect: () => own.setNaming({ mode: 'new-menu', where: leaf.where, leaf: stored }) }]),
        { id: 'up', label: t('own_menu.move_up', 'Move up'), icon: ArrowUp, group: arrange, disabled: index === 0, onSelect: () => own.shift(leaf, -1) },
        { id: 'down', label: t('own_menu.move_down', 'Move down'), icon: ArrowDown, group: arrange, disabled: index >= count - 1, onSelect: () => own.shift(leaf, 1) },
        { id: 'remove', ...removeItem(t, leaf), group: arrange, onSelect: () => own.remove(leaf) },
    ];
}

/** `nav-<place>` for a place (the tours and the tests know it by that), the kind and the id for anything else. */
const rowTestId = (leaf: DrawnLeaf): string => {
    if (leaf.kind === 'place') return `nav-${leaf.id}`;
    return leaf.kind === 'project' || leaf.kind === 'agent' ? `pinned-${leaf.kind}-${leaf.id}` : `menu-${leaf.kind}-${leaf.id}`;
};

interface OwnRowProps {
    ctx: OwnRowsContext;
    leaf: DrawnLeaf;
    /** Its position among its neighbours, for "Move up" and "Move down". */
    index: number;
    count: number;
    /** A row of the open menu; false on the rail (an icon). */
    isOpen?: boolean;
}

/** What the row and the rail's icon share: the button that opens the item (or its list), and the list when it is open. */
function useOwnRow(ctx: OwnRowsContext, leaf: DrawnLeaf) {
    const { t, own } = ctx;
    const anchor = useRef<HTMLButtonElement>(null);
    const [listOpen, setListOpen] = useState(false);
    const [closeList] = useState(() => () => setListOpen(false));
    const hasList = !!leaf.list && !ctx.isMobile;
    const onClick = (e: React.MouseEvent) => {
        if (hasList) { setListOpen((was) => !was); return; }
        ctx.onOpen(leaf);
        // Chosen with the keyboard (a click without a pointer): the focus goes on to the page's heading.
        if (e.detail === 0 && leaf.page) focusPageHeading();
    };
    const panel = hasList && listOpen && leaf.place && leaf.list ? (
        <PlaceListPanel t={t} place={leaf.place} list={leaf.list} lists={own.sources.lists} anchor={anchor} close={closeList}
            onNavigate={ctx.onNavigate} isKept={own.isKept} onKeep={(thing) => own.keep(thing, PINNED)} onRemove={own.remove} />
    ) : null;
    const button = {
        ref: anchor,
        type: 'button' as const,
        onClick,
        'aria-current': leaf.active ? 'page' as const : undefined,
        'aria-expanded': hasList ? listOpen : undefined,
        'aria-haspopup': hasList ? 'true' as const : undefined,
        'data-tour': leaf.kind === 'place' ? `nav-${leaf.id}` : undefined,
    };
    return { button, panel, hasList, listOpen, lit: leaf.active || listOpen };
}

/** The item as an icon of the rail (the shut menu). */
function OwnRailItem({ ctx, leaf }: Pick<OwnRowProps, 'ctx' | 'leaf'>) {
    const row = useOwnRow(ctx, leaf);
    const kind = kindOf(ctx.t, leaf);
    return (
        <>
            <button {...row.button} aria-label={kind ? `${leaf.label}, ${kind.label}` : leaf.label} data-testid={rowTestId(leaf)}
                className={`${RAIL_ITEM} ${row.lit ? RAIL_ITEM_ACTIVE : RAIL_ITEM_IDLE}`}>
                <Glyph leaf={leaf} rail />
                {!row.listOpen && <RailTooltip label={kind?.named ? `${leaf.label} · ${kind.label}` : leaf.label} />}
            </button>
            {row.panel}
        </>
    );
}

/** What stands at the end of a row: what it is (or that it opens a list) at rest; the row's menu when it is pointed at or focused. */
function RowEnd({ id, rest, restTitle, menu }: { id: string; rest: { Icon: LucideIcon; className: string } | null; restTitle?: string; menu: ReactNode }) {
    return (
        <span className="relative z-10 grid shrink-0 place-items-center">
            {rest && (
                <span title={restTitle} data-testid={`own-kind-${id}`} aria-hidden="true"
                    className="col-start-1 row-start-1 p-1 text-[var(--ui-text-subtle)] transition-opacity group-focus-within:opacity-0 group-hover:opacity-0 pointer-coarse:opacity-0">
                    <rest.Icon className={rest.className} />
                </span>
            )}
            <span className="col-start-1 row-start-1 opacity-0 transition-opacity focus-within:opacity-100 group-hover:opacity-100 has-[[aria-expanded=true]]:opacity-100 pointer-coarse:opacity-100" data-testid={`own-menu-${id}`}>
                {menu}
            </span>
        </span>
    );
}

function restMark(hasList: boolean, kind: { icon: LucideIcon } | null): { Icon: LucideIcon; className: string } | null {
    if (hasList) return { Icon: ChevronRight, className: 'size-4' };
    return kind ? { Icon: kind.icon, className: 'size-3.5' } : null;
}

function OwnRow({ ctx, leaf, index, count, isOpen = true }: OwnRowProps) {
    // The rail has no room for a name to fold under: what is in a submenu stands there as icons.
    if (leaf.kind === SUBMENU) return isOpen ? <OwnSubMenuRow ctx={ctx} leaf={leaf} index={index} count={count} /> : <OwnRowList ctx={ctx} leaves={leaf.children ?? []} isOpen={false} />;
    if (!isOpen) return <OwnRailItem ctx={ctx} leaf={leaf} />;
    return <OwnOpenRow ctx={ctx} leaf={leaf} index={index} count={count} />;
}

function OwnOpenRow({ ctx, leaf, index, count }: OwnRowProps) {
    const { t } = ctx;
    const row = useOwnRow(ctx, leaf);
    const items = leafMenuItems(ctx, leaf, index, count);
    const context = useRowContextMenu(items);
    const kind = kindOf(t, leaf);
    const testId = rowTestId(leaf);
    const isPlace = leaf.kind === 'place';
    return (
        <div
            className={`group ${ROW} ${row.lit ? ROW_ACTIVE : ROW_IDLE} pr-1 has-[>button:focus-visible]:outline-2 has-[>button:focus-visible]:outline-offset-[-2px] has-[>button:focus-visible]:outline-[var(--ui-focus)]`}
            data-testid={isPlace ? `menu-place-${leaf.id}` : testId}
            data-menu-row=""
            onContextMenu={context.onContextMenu}
        >
            <button {...row.button} data-testid={isPlace ? testId : `${testId}-open`}
                className={`flex min-w-0 flex-1 items-center gap-2.5 text-left text-[length:var(--ui-text-md)] text-[var(--ui-text)] ${leaf.active ? 'font-medium' : ''} after:absolute after:inset-0 after:content-[''] focus-visible:outline-none`}>
                <Glyph leaf={leaf} rail={false} />
                <span className="truncate">{leaf.label}</span>
                {kind && <span className="sr-only">, {kind.label}</span>}
            </button>
            <RowEnd id={`${leaf.kind}-${leaf.id}`} rest={restMark(row.hasList, kind)} restTitle={kind?.label}
                menu={<Menu items={items} size="sm" label={t('own_menu.row_menu', 'Options for {name}', { name: leaf.label })} />} />
            {context.menu}
            {row.panel}
        </div>
    );
}

/** A run of rows: what is kept directly in the menu, or under Pinned. */
/** The invitation in a category or a submenu that holds nothing yet. */
function AddHere({ ctx, where }: { ctx: OwnRowsContext; where: Where }) {
    return (
        <button type="button" onClick={() => ctx.own.setAdding(where)} data-testid={`sidebar-category-add-${where}`}
            className={`${ROW} ${ROW_IDLE} text-[length:var(--ui-text-sm)] text-[var(--ui-text-muted)]`}>
            <Plus className="size-4 shrink-0" strokeWidth={1.75} aria-hidden="true" />
            {ctx.t('own_menu.category_empty', 'Add something')}
        </button>
    );
}

/** The menu of a submenu's own row: add to it, rename it, show it in another part of the menu, move it, delete it. */
function subMenuItems({ t, own }: OwnRowsContext, leaf: DrawnLeaf, index: number, count: number): MenuItem[] {
    const showIn = t('own_menu.show_in', 'Show in');
    const arrange = t('own_menu.arrange', 'Arrange');
    const stored = leafOfDrawn(leaf);
    return [
        { id: 'add', label: t('own_menu.add_to_submenu', 'Add to this submenu…'), icon: Plus, onSelect: () => own.setAdding(leaf.id) },
        { id: 'rename', label: t('own_menu.rename', 'Rename…'), icon: Pencil, onSelect: () => own.setNaming({ mode: 'rename', id: leaf.id, label: leaf.label, menu: true }) },
        // A submenu sits in a part of the menu, never in another submenu.
        ...whereOptions(t, own.layout).filter((option) => !option.sub).map((option): MenuItem => ({
            id: `in-${option.where}`, label: option.label, group: showIn, checked: leaf.where === option.where,
            onSelect: () => { if (leaf.where !== option.where) own.keep(stored, option.where); },
        })),
        { id: 'up', label: t('own_menu.move_up', 'Move up'), icon: ArrowUp, group: arrange, disabled: index === 0, onSelect: () => own.shift(leaf, -1) },
        { id: 'down', label: t('own_menu.move_down', 'Move down'), icon: ArrowDown, group: arrange, disabled: index >= count - 1, onSelect: () => own.shift(leaf, 1) },
        { id: 'remove', label: t('own_menu.delete_submenu', 'Delete submenu'), icon: Trash2, title: t('own_menu.delete_submenu_hint', 'What is in it stays in the menu.'), group: arrange, onSelect: () => own.remove(leaf) },
    ];
}

/** A submenu: a row with a name that folds open over its own items, one level deep. */
function OwnSubMenuRow({ ctx, leaf, index, count }: OwnRowProps) {
    const [open, toggle] = useFold(`menu_sub_${leaf.id}`);
    const items = subMenuItems(ctx, leaf, index, count);
    const context = useRowContextMenu(items);
    const children = leaf.children ?? [];
    const listId = `sidebar-sub-${leaf.id}`;
    // Folded over the page on screen: the row itself says where you are.
    const lit = !open && children.some((child) => child.active);
    return (
        <>
            <div
                className={`group ${ROW} ${lit ? ROW_ACTIVE : ROW_IDLE} pr-1 has-[>button:focus-visible]:outline-2 has-[>button:focus-visible]:outline-offset-[-2px] has-[>button:focus-visible]:outline-[var(--ui-focus)]`}
                data-testid={`menu-sub-${leaf.id}`} data-menu-row="" onContextMenu={context.onContextMenu}
            >
                <button type="button" onClick={toggle} aria-expanded={open} aria-controls={listId} data-testid={`menu-sub-${leaf.id}-toggle`}
                    className="flex min-w-0 flex-1 items-center gap-2.5 text-left text-[length:var(--ui-text-md)] text-[var(--ui-text)] after:absolute after:inset-0 after:content-[''] focus-visible:outline-none">
                    <ChevronRight className={`size-[18px] shrink-0 text-[var(--ui-text-muted)] transition-transform ${open ? 'rotate-90' : ''}`} strokeWidth={1.75} aria-hidden="true" />
                    <span className="truncate">{leaf.label}</span>
                </button>
                <RowEnd id={`${leaf.kind}-${leaf.id}`} rest={null}
                    menu={<Menu items={items} size="sm" label={ctx.t('own_menu.row_menu', 'Options for {name}', { name: leaf.label })} />} />
                {context.menu}
            </div>
            {open && (
                <div id={listId} role="group" aria-label={leaf.label} className="ml-[19px] space-y-px border-l border-[var(--ui-border)] pl-1.5">
                    <OwnRowList ctx={ctx} leaves={children} />
                    {children.length === 0 && <AddHere ctx={ctx} where={leaf.id} />}
                </div>
            )}
        </>
    );
}

export function OwnRowList({ ctx, leaves, isOpen = true }: { ctx: OwnRowsContext; leaves: readonly DrawnLeaf[]; isOpen?: boolean }) {
    return <>{leaves.map((leaf, index) => <OwnRow key={leaf.key} ctx={ctx} leaf={leaf} index={index} count={leaves.length} isOpen={isOpen} />)}</>;
}

function groupMenuItems({ t, own }: OwnRowsContext, group: DrawnGroup, index: number, count: number): MenuItem[] {
    return [
        { id: 'add', label: t('own_menu.add_here', 'Add to this category…'), icon: Plus, onSelect: () => own.setAdding(group.id) },
        { id: 'new-menu', label: t('own_menu.new_submenu', 'New submenu…'), icon: CornerDownRight, onSelect: () => own.setNaming({ mode: 'new-menu', where: group.id }) },
        { id: 'rename', label: t('own_menu.rename', 'Rename…'), icon: Pencil, onSelect: () => own.setNaming({ mode: 'rename', id: group.id, label: group.label }) },
        { id: 'up', label: t('own_menu.move_up', 'Move up'), icon: ArrowUp, disabled: index === 0, onSelect: () => own.shiftGroup(group.id, -1) },
        { id: 'down', label: t('own_menu.move_down', 'Move down'), icon: ArrowDown, disabled: index >= count - 1, onSelect: () => own.shiftGroup(group.id, 1) },
        { id: 'delete', label: t('own_menu.delete_category', 'Delete category'), icon: Trash2, title: t('own_menu.delete_category_hint', 'What is in it moves to Pinned.'), onSelect: () => own.removeGroup(group.id) },
    ];
}

function OwnSection({ ctx, group, index, count }: { ctx: OwnRowsContext; group: DrawnGroup; index: number; count: number }) {
    const { t } = ctx;
    const [open, toggle] = useFold(`menu_group_${group.id}`);
    const listId = `sidebar-own-${group.id}`;
    return (
        <section aria-label={group.label} data-testid={`sidebar-category-${group.id}`}>
            <SectionHeading id={listId} label={group.label} open={open} onToggle={toggle}
                trailing={<Menu items={groupMenuItems(ctx, group, index, count)} size="sm" label={t('own_menu.category_menu', 'Options for {name}', { name: group.label })} />} />
            {open && (
                <div id={listId} className="space-y-px">
                    <OwnRowList ctx={ctx} leaves={group.items} />
                    {group.items.length === 0 && <AddHere ctx={ctx} where={group.id} />}
                </div>
            )}
        </section>
    );
}

/** The person's own categories, each under its name; and how many rows they take (the menu scrolls a long one). */
export function ownSections(ctx: OwnRowsContext): { sections: ReactNode; count: number } | null {
    const { groups } = ctx.own.view;
    if (groups.length === 0) return null;
    return {
        sections: groups.map((group, index) => <OwnSection key={group.id} ctx={ctx} group={group} index={index} count={groups.length} />),
        count: groups.reduce((sum, group) => sum + 1 + Math.max(1, group.items.length), 0),
    };
}
