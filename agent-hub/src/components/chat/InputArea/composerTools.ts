/**
 * Everything the composer can do besides typing, as DATA.
 *
 * Two menus render these rows (ComposerToolsMenu), split by group:
 *
 *   "+"      Add      what goes INTO this chat     (files, a document, a meeting)
 *            Create   what Bee should make         (image, document, template, media)
 *   Tools    Reach    what Bee may draw ON          (knowledge, skills, apps)
 *            Mode     how the next turn behaves     (web search, memory)
 *
 * Each condition is applied here, next to the row it gates, rather than inside
 * the menu — so a row and the panel it hands off to can never disagree about
 * whether they exist. The FLAGS themselves come from the composer, which
 * derives them once. A falsy entry is simply dropped by the menu, which is why
 * the `flag && { … }` shape is used instead of a filter afterwards.
 *
 * Every open-state has exactly one owner: the Knowledge and Skills rows own
 * `showKBPicker` and `skillsOpen` outright (their pills are gone). Two owners
 * flipping one state is the "the picker will not open" bug — one opens it, the
 * other closes it inside the same click.
 */
import {
    AtSign, BookOpen, Brain, Ellipsis, FilePen, FolderOpen, FolderInput, FileSpreadsheet, FileText, Globe, ImagePlus, LayoutGrid, Mic, Paperclip, Presentation, Sparkles, Zap,
} from 'lucide-react';
import { browseRow } from './browseRow';

import { nextMemoryMode } from '@/utils/memoryMode';
import scopedStorage from '@/utils/scopedStorage';
import { memoryHint } from '../memory/memoryModeCopy';
import type { ComponentType, ReactNode } from 'react';
import type { TranslateFn } from '@/hooks/useTranslation';
import type { MemoryLock, MemoryMode } from '@/utils/memoryMode';

/** A row the page adds to the "Add" group (From Documents, a webpage): it knows where those live. */
export interface ComposerAddRow {
    id: string;
    label: string;
    icon: ComponentType<{ size?: number }>;
    onSelect: () => void;
    hint?: string;
    /** A picker that opens beside the menu instead of an action (search and choose, the menu stays where it is). */
    picker?: ComposerPicker | null;
}

/** A picker a row opens beside the "+" menu: its open state, owned by the page, and the picker itself. */
export interface ComposerPicker {
    open: boolean;
    onOpenChange: (open: boolean) => void;
    node: ReactNode;
}

export interface ComposerToolsProps {
    t: TranslateFn;
    onAttachClick: () => void;
    /** An incognito chat takes no attachments: the row stays, inert, and says why. */
    incognito?: boolean;
    /** Rows the page adds under "Add". */
    addRows?: readonly ComposerAddRow[];
    /** "From Meetings": pick a meeting and add its notes as a file, in a picker beside the menu. */
    meetingPicker?: ComposerPicker | null;
    /** "Create": an image, a document, a spreadsheet, a presentation — each starts the request in the box. */
    canCreateImage?: boolean;
    /** Image as a switch: on, what is typed is sent as the description of an image (the box stays empty). */
    imageMode?: boolean;
    setImageMode?: ((on: boolean) => void) | null;
    canCreateFiles?: boolean;
    onSeed?: ((text: string) => void) | null;
    canCreateMedia: boolean;
    mediaMenuOpen?: boolean;
    setMediaMenuOpen?: (open: boolean) => void;
    /** "Fill in a template": pick a template and fill it in with Bee (useTemplateFill). */
    canFillTemplate?: boolean;
    templatesOpen?: boolean;
    setTemplatesOpen?: (open: boolean) => void;
    /** Knowledge: pick the knowledge bases (a picker), or only read which ones apply (a statement). */
    canPickKBs?: boolean;
    kbStatementOnly?: boolean;
    kbLabel?: string;
    kbTitle?: string;
    kbCount?: number;
    showKBPicker?: boolean;
    setShowKBPicker?: (open: boolean) => void;
    /** The project this private chat draws on (its name) and the switch that stops it. Null, or no name: no row. */
    useProject?: { name: string | null; onToggle: () => void } | null;
    canPickSkills?: boolean;
    activeSkillCount?: number;
    skillsOpen?: boolean;
    setSkillsOpen?: (open: boolean) => void;
    canPickApps: boolean;
    appsOpen?: boolean;
    setAppsOpen?: (open: boolean) => void;
    canWebSearch: boolean;
    /** A OneSpace page turn always excludes search, browsing and memory. */
    sharedPage?: boolean;
    webSearchEnabled: boolean;
    webSearchBlocked: boolean;
    webSearchUnavailable?: string | null;
    setWebSearchEnabled: (on: boolean) => void;
    /** Browse websites: Bee may open sites in a browser (browse_web), a switch of its own beside Search the internet. */
    canBrowseWeb?: boolean;
    browseWebEnabled?: boolean;
    setBrowseWebEnabled?: (on: boolean) => void;
    simpleMode?: boolean;
    showTierSlider: boolean;
    memoryMode: MemoryMode;
    changeMemoryMode: (mode: MemoryMode) => void;
    memoryLock?: MemoryLock;
    /** A team chat: its own short menus instead (teamChatTools). */
    team?: { onMention: () => void; toolRows?: readonly ComposerAddRow[] } | null;
}

export interface ComposerTool {
    id: string;
    group: string;
    kind: string;
    icon: ComponentType<{ size?: number }> | string;
    label: string;
    hint?: string;
    /** One muted line under the label (what the row sends where). */
    note?: string;
    beta?: boolean;
    on?: boolean;
    /** A count chip (attached knowledge bases, active skills). */
    badge?: number;
    /** Differs from the default: the Tools button counts it. */
    changed?: boolean;
    disabled?: boolean;
    open?: boolean;
    onOpenChange?: (open: boolean) => void;
    onSelect?: () => void;
    /** kind 'menu': the rows of a small menu beside this one (foldComposerTools). */
    rows?: ComposerTool[];
    /** kind 'panel': the picker that opens beside the menu, when the row brings its own (ComposerPills mounts it). */
    panel?: ReactNode;
}

/**
 * The rows as the "+" menu shows them (sixteen rows under three headings scrolled, and the row
 * someone came for was somewhere in it). What is used on most messages stays one click away. The rest folds into
 * small menus beside it: where to add from, what to create, and the rare switches. A fold of one row is that row.
 *
 * From top to bottom, in three groups (PLUS_MENU_ORDER): the switches (memory, web search, image), then what Bee may draw
 * on or make (Add from Bee Flow, Create, knowledge, skills, apps), and last, right above the box, Upload files.
 */
export function foldComposerTools(rows: readonly (ComposerTool | false)[], t: TranslateFn): ComposerTool[] {
    const real = rows.filter((r): r is ComposerTool => !!r);
    const ids = (wanted: (row: ComposerTool) => boolean) => real.filter(wanted);
    const fold = (id: string, group: string, icon: ComposerTool['icon'], label: string, inner: ComposerTool[]): ComposerTool[] => (inner.length < 2
        ? inner.map((row) => ({ ...row, group }))
        : [{ id, group, kind: 'menu', icon, label, rows: inner, changed: inner.some((r) => r.changed), badge: undefined }]);
    const kept = new Set(['attach', 'mention-item']);
    const addFrom = ids((r) => r.group === 'add' && !kept.has(r.id));
    const create = ids((r) => r.group === 'create');
    const rare = ids((r) => r.id === 'memory');
    // One line a row; only when both ways onto the internet are there does each say in a few words how it differs.
    const browse = ids((r) => r.id === 'browse-web');
    const web = [
        ...ids((r) => r.id === 'web-search').map((r) => ({ ...r, note: browse.length > 0 ? t('chat_state.web_search_short', 'Finds pages and reads them') : undefined })),
        ...browse.map((r) => ({ ...r, note: r.note ?? t('chat_state.browse_web_short', 'Opens sites and clicks through them') })),
    ];
    return [
        ...fold('more', 'mode', Ellipsis, t('chat_state.menu_more', 'More'), rare),
        ...web,
        // The other switches (Image) right under it, as plain as it is: the menu names them, the pill says when one is on.
        ...ids((r) => r.group === 'mode' && r.id !== 'web-search' && r.id !== 'browse-web' && r.id !== 'memory').map((r) => (r.kind === 'toggle' ? { ...r, note: undefined } : r)),
        ...fold('add-from', 'reach', FolderInput, t('chat_state.menu_add_from', 'Add from Bee Flow'), addFrom),
        ...fold('create', 'reach', Sparkles, t('chat_state.menu_create', 'Create'), create),
        ...ids((r) => r.group === 'reach'),
        ...ids((r) => r.group === 'add' && kept.has(r.id)),
    ];
}

/** The groups of the folded "+" menu from top to bottom: what goes into the message sits last, next to the box. */
export const PLUS_MENU_ORDER: readonly string[] = ['mode', 'reach', 'add'];

/** The groups of the "+" menu; the rest is the Tools menu. */
const PLUS_GROUPS = new Set(['add', 'create']);

/** The rows of each menu, in order. */
export function splitComposerTools(rows: readonly (ComposerTool | false)[]): { plus: ComposerTool[]; tools: ComposerTool[] } {
    const real = rows.filter((r): r is ComposerTool => !!r);
    return { plus: real.filter(r => PLUS_GROUPS.has(r.group)), tools: real.filter(r => !PLUS_GROUPS.has(r.group)) };
}

/** How many Tools settings differ from the default: "Tools · 2". */
export function changedToolCount(rows: readonly ComposerTool[]): number {
    return rows.filter(r => r.changed).length;
}

/**
 * The Tools trigger's words: "Tools", with how many settings differ from the
 * default ("Tools · 2"), and the knowledge base the chat is grounded on by
 * name ("Tools · Handbook", "Tools · 3 knowledge bases"), so what grounds the
 * answers is legible without opening the menu. The base is then not counted.
 */
export function toolsTriggerOf(rows: readonly ComposerTool[], t: TranslateFn): { label: string; count: number; detail: string | null } {
    const kb = rows.find(r => r.id === 'knowledge' && (r.changed || r.disabled));
    const detail = kb ? (Number(kb.badge) > 1 ? t('chat.composer.tools_kb_count', '{count} knowledge bases', { count: Number(kb.badge) }) : kb.label) : null;
    const count = changedToolCount(rows) - (kb?.changed ? 1 : 0);
    return { label: t('chat_state.tools', 'Tools'), count, detail };
}

/** An incognito chat keeps the add rows, inert, with the reason as their hint. */
function incognitoAttach(t: TranslateFn, incognito: boolean): Partial<ComposerTool> {
    if (!incognito) return {};
    return { disabled: true, hint: t('incognito.attachments_off', 'Attachments are off in an incognito chat: a file would have to be stored to be read.') };
}

/** "Fill in a template" (useTemplateFill), or false where the composer may not offer it. */
function fillTemplateRow(t: TranslateFn, { canFillTemplate, templatesOpen, setTemplatesOpen }: Pick<ComposerToolsProps, 'canFillTemplate' | 'templatesOpen' | 'setTemplatesOpen'>): ComposerTool | false {
    return !!canFillTemplate && {
        id: 'fill-template', group: 'create', kind: 'panel', icon: FilePen,
        label: t('chat_templates.menu_label', 'Fill in a template'),
        hint: t('chat_templates.menu_hint', 'Pick one of your templates and fill it in together with the assistant'),
        open: templatesOpen, onOpenChange: setTemplatesOpen,
    };
}

/** The "Add" group: files from this computer, then what the page and the meetings add. */
function addRowsOf(p: ComposerToolsProps): (ComposerTool | false)[] {
    const { t, incognito = false } = p;
    return [
        {
            id: 'attach', group: 'add', kind: 'action', icon: Paperclip,
            label: t('chat_state.add_files', 'Upload files'),
            ...incognitoAttach(t, incognito),
            onSelect: p.onAttachClick,
        },
        ...(p.addRows ?? []).map((row): ComposerTool => ({
            id: row.id, group: 'add', kind: 'action', icon: row.icon, label: row.label, hint: row.hint,
            ...incognitoAttach(t, incognito), onSelect: row.onSelect, ...pickerOf(row.picker),
        })),
        !!p.meetingPicker && {
            id: 'add-meeting', group: 'add', kind: 'action', icon: Mic,
            label: t('chat_state.add_meeting', 'From Meetings'),
            hint: t('chat_state.add_meeting_hint', 'Add the notes of a meeting to this chat'),
            ...incognitoAttach(t, incognito),
            ...pickerOf(p.meetingPicker),
        },
    ];
}

/** A row that brings a picker becomes a `panel` row: choosing it opens the picker beside the menu. */
function pickerOf(picker: ComposerPicker | null | undefined): Partial<ComposerTool> {
    return picker ? { kind: 'panel', open: picker.open, onOpenChange: picker.onOpenChange, panel: picker.node, onSelect: undefined } : {};
}

/** A "Create" row that starts the request in the box: Bee asks nothing first. */
function seedRow(p: ComposerToolsProps, id: string, icon: ComponentType<{ size?: number }>, label: string, seed: string): ComposerTool | false {
    const { onSeed } = p;
    return !!onSeed && { id, group: 'create', kind: 'action', icon, label, onSelect: () => onSeed(seed) };
}

/**
 * Image: a switch where the composer offers one (what is typed becomes the image's description), with the other
 * switches at the top of the menu, under Search the internet; else a start of the request under Create.
 */
function imageRow(p: ComposerToolsProps): ComposerTool | false {
    const { t, imageMode = false, setImageMode } = p;
    if (!setImageMode) return seedRow(p, 'create-image', ImagePlus, t('chat_state.create_image', 'Image'), t('chat_state.seed_image', 'Create an image of '));
    return {
        id: 'create-image', group: 'mode', kind: 'toggle', icon: ImagePlus,
        label: t('chat_state.create_image', 'Image'),
        on: imageMode,
        note: t('chat_state.image_note', 'Bee makes an image of what you type.'),
        onSelect: () => setImageMode(!imageMode),
    };
}

/** The "Create" group. */
function createRowsOf(p: ComposerToolsProps): (ComposerTool | false)[] {
    const { t } = p;
    return [
        !!p.canCreateImage && imageRow(p),
        !!p.canCreateFiles && seedRow(p, 'create-document', FileText, t('chat_state.create_document', 'Document'), t('chat_state.seed_document', 'Write a document about ')),
        !!p.canCreateFiles && seedRow(p, 'create-spreadsheet', FileSpreadsheet, t('chat_state.create_spreadsheet', 'Spreadsheet'), t('chat_state.seed_spreadsheet', 'Make a spreadsheet of ')),
        !!p.canCreateFiles && seedRow(p, 'create-presentation', Presentation, t('chat_state.create_presentation', 'Presentation'), t('chat_state.seed_presentation', 'Make a presentation about ')),
        fillTemplateRow(t, p),
        p.canCreateMedia && {
            id: 'media', group: 'create', kind: 'panel', icon: '🎨',
            // Images are asked for in the chat itself; this row opens music and video.
            label: t('image_gen.media_menu', 'Create music or video'),
            open: p.mediaMenuOpen, onOpenChange: p.setMediaMenuOpen,
        },
    ];
}

/** Knowledge and Skills: the pickers that used to be pills under the box. */
function reachRowsOf(p: ComposerToolsProps): (ComposerTool | false)[] {
    const { t } = p;
    const kbCount = p.kbCount ?? 0;
    const skills = p.activeSkillCount ?? 0;
    return [
        // Named after the one base it is grounded on, counted once there is no room to name them.
        !!p.canPickKBs && {
            id: 'knowledge', group: 'reach', kind: 'panel', icon: BookOpen,
            label: p.kbLabel || t('chat_state.tools_knowledge', 'Knowledge'), hint: p.kbTitle,
            badge: kbCount > 1 ? kbCount : 0, changed: kbCount > 0,
            open: p.showKBPicker, onOpenChange: p.setShowKBPicker,
        },
        // Someone who may not pick still learns what the chat is grounded on.
        !p.canPickKBs && !!p.kbStatementOnly && {
            id: 'knowledge', group: 'reach', kind: 'action', icon: BookOpen,
            label: p.kbLabel || t('chat_state.tools_knowledge', 'Knowledge'), hint: p.kbTitle,
            badge: kbCount > 1 ? kbCount : 0, disabled: true,
        },
        // Not an option of the menu any more. A chat that already draws on a project keeps the row, as its way to stop.
        !!p.useProject?.name && {
            id: 'use-project', group: 'reach', kind: 'toggle', icon: FolderOpen,
            label: t('project_work.use_project.on', 'Use a project: {name}', { name: p.useProject.name }),
            hint: t('project_work.use_project.on_hint', 'Bee uses what this project knows. The chat stays private.'),
            on: true, changed: true,
            onSelect: p.useProject.onToggle,
        },
        !!p.canPickSkills && {
            id: 'skills', group: 'reach', kind: 'panel', icon: Zap,
            label: t('chat.composer.skills', 'Skills'),
            hint: t('chat.composer.skills_hint', 'Reusable instruction packs for this chat'),
            badge: skills, changed: skills > 0,
            open: p.skillsOpen, onOpenChange: p.setSkillsOpen,
        },
        p.canPickApps && {
            id: 'apps', group: 'reach', kind: 'panel', icon: LayoutGrid,
            label: t('chat.composer.tools_apps', 'Apps'),
            hint: t('chat.composer.tools_apps_reach_hint', 'What this chat may reach: your files, mail and other apps'),
            open: p.appsOpen, onOpenChange: p.setAppsOpen,
        },
    ];
}

/** Web search and memory: how the next turn behaves. */
function modeRowsOf(p: ComposerToolsProps): (ComposerTool | false)[] {
    if (p.sharedPage) return [];
    const { t, webSearchEnabled, webSearchBlocked, webSearchUnavailable = null, memoryMode, memoryLock = null } = p;
    const webOn = webSearchEnabled && !webSearchBlocked && !webSearchUnavailable;
    return [
        p.canWebSearch && {
            id: 'web-search', group: 'mode', kind: 'toggle', icon: Globe,
            label: t('chat_state.tools_web_search', 'Search the internet'),
            on: webOn,
            changed: !webSearchEnabled,
            note: webOn
                ? t('chat.composer.tools_web_search_note_org', 'Search terms go to the internet. Your organisation turned this on.')
                : t('chat.composer.tools_web_search_note', 'Search terms go to the internet.'),
            disabled: webSearchBlocked || !!webSearchUnavailable,
            // The server's reason wins: it is the one that actually refused.
            hint: webSearchUnavailable || t(
                webSearchBlocked ? 'chat.composer.tools_web_search_blocked' : 'chat.composer.tools_web_search_hint',
                webSearchBlocked
                    ? 'Web search disabled by organisation policy (files attached)'
                    : 'Let this turn look things up online',
            ),
            onSelect: () => {
                const next = !webSearchEnabled;
                p.setWebSearchEnabled(next);
                scopedStorage.setItem('webSearchEnabled', String(next));
            },
        },
        browseRow(p),
        // Memory is a row here in every private chat; the model choice holds only the model.
        !p.simpleMode && {
            id: 'memory', group: 'mode', kind: 'toggle', icon: Brain,
            label: t('chat.composer.tools_memory', 'Memory'),
            on: memoryMode === 'on' && !memoryLock,
            changed: memoryMode !== 'on' && !memoryLock,
            disabled: !!memoryLock,
            hint: memoryHint(t, memoryMode, memoryLock),
            onSelect: () => p.changeMemoryMode(nextMemoryMode(memoryMode)),
        },
    ];
}

export function buildComposerTools(p: ComposerToolsProps): (ComposerTool | false)[] {
    const rows = [...addRowsOf(p), ...createRowsOf(p), ...reachRowsOf(p), ...modeRowsOf(p)];
    return p.team ? teamChatTools(rows, { t: p.t, ...p.team }) : rows;
}

/**
 * The menus of a team chat's composer. A message there carries text only and
 * goes to the members first, so of the standard rows only "Fill in a template"
 * stays; "From this project" starts a mention (the mentioned document, meeting
 * or task becomes a source), and the page's own rows ("Bee answers…") make up
 * the Tools menu.
 */
export function teamChatTools(rows: readonly (ComposerTool | false)[], { t, onMention, toolRows = [] }: {
    t: TranslateFn; onMention: () => void; toolRows?: readonly ComposerAddRow[];
}): ComposerTool[] {
    return [
        {
            id: 'mention-item', group: 'add', kind: 'action', icon: AtSign,
            label: t('project_work.chats.add_from_project', 'From this project'),
            hint: t('project_work.chats.add_from_project_hint', 'Mention a document, a meeting or a task: Bee reads it for this message'),
            onSelect: onMention,
        },
        ...rows.filter((row): row is ComposerTool => !!row && row.id === 'fill-template'),
        ...toolRows.map((row): ComposerTool => ({ id: row.id, group: 'mode', kind: 'action', icon: row.icon, label: row.label, hint: row.hint, onSelect: row.onSelect })),
    ];
}
