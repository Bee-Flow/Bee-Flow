/**
 * Everything the composer can do besides typing, as DATA.
 *
 * Two menus render these rows (ComposerToolsMenu), split by group:
 *
 *   "+"      Add      what goes INTO this chat     (files, a document, a meeting)
 *            Create   what Bee should make         (image, document, template, media)
 *   Tools    Reach    what Bee may draw ON          (knowledge, skills, apps)
 *            Mode     how the next turn behaves     (web search, memory, voice, Cowork)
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
    AtSign, BookOpen, Brain, Ellipsis, FilePen, FolderOpen, FolderInput, FileSpreadsheet, FileText, Globe, Handshake, ImagePlus, LayoutGrid, Mic, Paperclip, Phone, Presentation, Sparkles, Zap,
} from 'lucide-react';

import { nextMemoryMode } from '@/utils/memoryMode';
import scopedStorage from '@/utils/scopedStorage';
import { memoryHint } from '../memory/memoryModeCopy';
import type { ComponentType } from 'react';
import type { TranslateFn } from '@/hooks/useTranslation';
import type { MemoryLock, MemoryMode } from '@/utils/memoryMode';

/** A row the page adds to the "Add" group (From Documents, a webpage): it knows where those live. */
export interface ComposerAddRow {
    id: string;
    label: string;
    icon: ComponentType<{ size?: number }>;
    onSelect: () => void;
    hint?: string;
}

export interface ComposerToolsProps {
    t: TranslateFn;
    onAttachClick: () => void;
    /** An incognito chat takes no attachments: the row stays, inert, and says why. */
    incognito?: boolean;
    /** Rows the page adds under "Add". */
    addRows?: readonly ComposerAddRow[];
    /** "From Meetings": pick a meeting and add its notes as a file. */
    onAddMeeting?: (() => void) | null;
    /** "Create": an image, a document, a spreadsheet, a presentation — each starts the request in the box. */
    canCreateImage?: boolean;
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
    /** "Use a project": this private chat draws on what one of my projects knows. Null: not offered here. */
    useProject?: { name: string | null; onToggle: () => void } | null;
    canPickSkills?: boolean;
    activeSkillCount?: number;
    skillsOpen?: boolean;
    setSkillsOpen?: (open: boolean) => void;
    canPickApps: boolean;
    appsOpen?: boolean;
    setAppsOpen?: (open: boolean) => void;
    canWebSearch: boolean;
    webSearchEnabled: boolean;
    webSearchBlocked: boolean;
    webSearchUnavailable?: string | null;
    setWebSearchEnabled: (on: boolean) => void;
    simpleMode?: boolean;
    showTierSlider: boolean;
    memoryMode: MemoryMode;
    changeMemoryMode: (mode: MemoryMode) => void;
    memoryLock?: MemoryLock;
    voiceReady: boolean;
    voiceMode: boolean;
    setVoiceMode: (on: boolean) => void;
    /** "Hand to Cowork": the box becomes the Cowork brief (direct and agent chat alike, before the first message). */
    onStartCowork?: (() => void) | null;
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
    dot?: boolean;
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
}

/**
 * The rows as the "+" menu shows them (Tom, 2026-11-30: sixteen rows under three headings scrolled, and the row
 * someone came for was somewhere in it). What is used on most messages stays one click away: upload, search the
 * internet, knowledge, skills, apps, a project, Cowork. The rest folds into three small menus beside it: where to
 * add from, what to create, and the rare switches. A fold of one row is that row.
 */
export function foldComposerTools(rows: readonly (ComposerTool | false)[], t: TranslateFn): ComposerTool[] {
    const real = rows.filter((r): r is ComposerTool => !!r);
    const ids = (wanted: (row: ComposerTool) => boolean) => real.filter(wanted);
    const fold = (id: string, group: string, icon: ComposerTool['icon'], label: string, inner: ComposerTool[]): ComposerTool[] => (inner.length < 2
        ? inner.map((row) => ({ ...row, group }))
        : [{ id, group, kind: 'menu', icon, label, rows: inner, dot: inner.some((r) => r.dot), changed: inner.some((r) => r.changed), badge: undefined }]);
    const kept = new Set(['attach', 'mention-item']);
    const addFrom = ids((r) => r.group === 'add' && !kept.has(r.id));
    const create = ids((r) => r.group === 'create');
    const rare = ids((r) => r.id === 'memory' || r.id === 'voice');
    const web = ids((r) => r.id === 'web-search').map((r) => ({ ...r, group: 'reach', note: undefined }));
    return [
        ...ids((r) => r.group === 'add' && kept.has(r.id)),
        ...fold('add-from', 'add', FolderInput, t('chat_state.menu_add_from', 'Add from Bee Flow'), addFrom),
        ...fold('create', 'add', Sparkles, t('chat_state.menu_create', 'Create'), create),
        ...web,
        ...ids((r) => r.group === 'reach'),
        ...ids((r) => r.group === 'mode' && r.id !== 'web-search' && r.id !== 'memory' && r.id !== 'voice'),
        ...fold('more', 'mode', Ellipsis, t('chat_state.menu_more', 'More'), rare),
    ];
}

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
            ...incognitoAttach(t, incognito), onSelect: row.onSelect,
        })),
        !!p.onAddMeeting && {
            id: 'add-meeting', group: 'add', kind: 'action', icon: Mic,
            label: t('chat_state.add_meeting', 'From Meetings'),
            hint: t('chat_state.add_meeting_hint', 'Add the notes of a meeting to this chat'),
            ...incognitoAttach(t, incognito),
            onSelect: p.onAddMeeting,
        },
    ];
}

/** A "Create" row that starts the request in the box: Bee asks nothing first. */
function seedRow(p: ComposerToolsProps, id: string, icon: ComponentType<{ size?: number }>, label: string, seed: string): ComposerTool | false {
    const { onSeed } = p;
    return !!onSeed && { id, group: 'create', kind: 'action', icon, label, onSelect: () => onSeed(seed) };
}

/** The "Create" group. */
function createRowsOf(p: ComposerToolsProps): (ComposerTool | false)[] {
    const { t } = p;
    return [
        !!p.canCreateImage && seedRow(p, 'create-image', ImagePlus, t('chat_state.create_image', 'Image'), t('chat_state.seed_image', 'Create an image of ')),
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
        // The chat stays private; Bee uses the project's instructions, knowledge and memory, and the source bar says so.
        !!p.useProject && {
            id: 'use-project', group: 'reach', kind: 'toggle', icon: FolderOpen,
            label: p.useProject.name
                ? t('project_work.use_project.on', 'Use a project: {name}', { name: p.useProject.name })
                : t('project_work.use_project.off', 'Use a project'),
            hint: p.useProject.name
                ? t('project_work.use_project.on_hint', 'Bee uses what this project knows. The chat stays private.')
                : t('project_work.use_project.off_hint', 'Let Bee use what one of your projects knows. The chat stays private.'),
            on: !!p.useProject.name, dot: !!p.useProject.name, changed: !!p.useProject.name,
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
            hint: t('chat.composer.tools_apps_hint', 'What this chat may reach — Drive, Gmail, and the rest'),
            open: p.appsOpen, onOpenChange: p.setAppsOpen,
        },
    ];
}

/** Web search, memory and voice: how the next turn behaves. */
function modeRowsOf(p: ComposerToolsProps): (ComposerTool | false)[] {
    const { t, webSearchEnabled, webSearchBlocked, webSearchUnavailable = null, memoryMode, memoryLock = null } = p;
    const webOn = webSearchEnabled && !webSearchBlocked && !webSearchUnavailable;
    return [
        p.canWebSearch && {
            id: 'web-search', group: 'mode', kind: 'toggle', icon: Globe,
            label: t('chat_state.tools_web_search', 'Search the internet'),
            on: webOn,
            dot: webOn,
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
        // In direct mode the memory switch rides in the model choice's panel —
        // both answer "how much does Bee bring to the next turn?". This is the
        // agent-chat fallback, where no model choice is rendered.
        !p.simpleMode && !p.showTierSlider && {
            id: 'memory', group: 'mode', kind: 'toggle', icon: Brain,
            label: t('chat.composer.tools_memory', 'Memory'),
            on: memoryMode === 'on' && !memoryLock,
            dot: memoryMode !== 'on' || !!memoryLock,
            changed: memoryMode !== 'on' && !memoryLock,
            disabled: !!memoryLock,
            hint: memoryHint(t, memoryMode, memoryLock),
            onSelect: () => p.changeMemoryMode(nextMemoryMode(memoryMode)),
        },
        // Cowork lives in the composer, the same in a chat with Bee and with an
        // agent: the box becomes the brief, and the Cowork box has "Back to chat".
        !!p.onStartCowork && {
            id: 'cowork', group: 'mode', kind: 'action', icon: Handshake,
            label: t('chat.composer.tools_cowork', 'Hand it to Cowork'),
            hint: t('chat.composer.tools_cowork_hint', 'Bee does the work as an assignment, now or on a schedule, and reports back'),
            onSelect: p.onStartCowork,
        },
        !p.simpleMode && p.voiceReady && {
            id: 'voice', group: 'mode', kind: 'toggle', icon: Phone,
            label: t('chat.composer.tools_voice', 'Voice mode'), beta: true,
            on: p.voiceMode,
            dot: p.voiceMode,
            changed: p.voiceMode,
            hint: t('chat.composer.tools_voice_hint', 'Talk with your assistant instead of typing'),
            onSelect: () => p.setVoiceMode(!p.voiceMode),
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
