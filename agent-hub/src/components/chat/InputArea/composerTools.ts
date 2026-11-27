/**
 * Everything the composer can do besides typing, as DATA.
 *
 * The row of loose icons this replaced had grown to eight glyphs;
 * ComposerToolsMenu renders these as named rows behind one "+", grouped by
 * what they act on (add / reach / mode).
 *
 * Each condition is applied here, next to the row it gates, rather than inside
 * the menu — so a row and the panel it hands off to can never disagree about
 * whether they exist. The FLAGS themselves come from the composer, which
 * derives them once for both these rows and the pills beside them. A falsy
 * entry is simply dropped by the menu, which is why the `flag && { … }` shape
 * is used instead of a filter afterwards.
 *
 * Two rows that used to be here are deliberately gone, and both for the same
 * reason: knowledge bases and Skills are PILLS now, and an open-state may have
 * exactly one owner. A row and a pill both flipping it is the "the picker will
 * not open" bug — one opens it, the other closes it inside the same click.
 */
import { Brain, FilePen, Globe, LayoutGrid, Paperclip, Phone } from 'lucide-react';

import { nextMemoryMode } from '@/utils/memoryMode';
import scopedStorage from '@/utils/scopedStorage';
import { memoryHint } from '../memory/memoryModeCopy';
import type { ComponentType } from 'react';
import type { TranslateFn } from '@/hooks/useTranslation';
import type { MemoryLock, MemoryMode } from '@/utils/memoryMode';

export interface ComposerToolsProps {
    t: TranslateFn;
    onAttachClick: () => void;
    /** An incognito chat takes no attachments: the row stays, inert, and says why. */
    incognito?: boolean;
    canCreateMedia: boolean;
    mediaMenuOpen?: boolean;
    setMediaMenuOpen?: (open: boolean) => void;
    /** "Fill in a template": pick a template and fill it in with the assistant (useTemplateFill). */
    canFillTemplate?: boolean;
    templatesOpen?: boolean;
    setTemplatesOpen?: (open: boolean) => void;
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
}

export interface ComposerTool {
    id: string;
    group: string;
    kind: string;
    icon: ComponentType<{ size?: number }> | string;
    label: string;
    hint?: string;
    beta?: boolean;
    on?: boolean;
    dot?: boolean;
    disabled?: boolean;
    open?: boolean;
    onOpenChange?: (open: boolean) => void;
    onSelect?: () => void;
}

/** An incognito chat keeps the attach row, inert, with the reason as its hint. */
function incognitoAttach(t: TranslateFn, incognito: boolean): Partial<ComposerTool> {
    if (!incognito) return {};
    return { disabled: true, hint: t('incognito.attachments_off', 'Attachments are off in an incognito chat: a file would have to be stored to be read.') };
}

/** "Fill in a template" (useTemplateFill), or false where the composer may not offer it. */
function fillTemplateRow(t: TranslateFn, { canFillTemplate, templatesOpen, setTemplatesOpen }: Pick<ComposerToolsProps, 'canFillTemplate' | 'templatesOpen' | 'setTemplatesOpen'>): ComposerTool | false {
    return !!canFillTemplate && {
        id: 'fill-template', group: 'add', kind: 'panel', icon: FilePen,
        label: t('chat_templates.menu_label', 'Fill in a template'),
        hint: t('chat_templates.menu_hint', 'Pick one of your templates and fill it in together with the assistant'),
        open: templatesOpen, onOpenChange: setTemplatesOpen,
    };
}

export function buildComposerTools({
    t,
    onAttachClick,
    incognito = false,
    canCreateMedia,
    mediaMenuOpen,
    setMediaMenuOpen,
    canPickApps,
    appsOpen,
    setAppsOpen,
    canWebSearch,
    webSearchEnabled,
    webSearchBlocked,
    webSearchUnavailable = null,
    setWebSearchEnabled,
    simpleMode,
    showTierSlider,
    memoryMode,
    changeMemoryMode,
    memoryLock = null,
    voiceReady,
    voiceMode,
    setVoiceMode, ...fill
}: ComposerToolsProps): (ComposerTool | false)[] {
    return [
        {
            id: 'attach', group: 'add', kind: 'action', icon: Paperclip,
            label: t('chat.composer.tools_attach', 'Add photos & files'),
            ...incognitoAttach(t, incognito),
            onSelect: onAttachClick,
        },
        canCreateMedia && {
            id: 'media', group: 'add', kind: 'panel', icon: '🎨',
            // Images are asked for in the chat itself; this row opens music and video.
            label: t('image_gen.media_menu', 'Create music or video'),
            open: mediaMenuOpen, onOpenChange: setMediaMenuOpen,
        },
        fillTemplateRow(t, fill),
        // Knowledge bases are NOT a row here any more — they are a pill of
        // their own (C3), for the same reason Skills is: `showKBPicker` may
        // have exactly one owner. A row and a pill both flipping it is the
        // "the picker will not open" bug, one opening it and the other closing
        // it inside the same click.
        canPickApps && {
            id: 'apps', group: 'reach', kind: 'panel', icon: LayoutGrid,
            label: t('chat.composer.tools_apps', 'Apps'),
            hint: t('chat.composer.tools_apps_hint', 'What this chat may reach — Drive, Gmail, and the rest'),
            open: appsOpen, onOpenChange: setAppsOpen,
        },
        // Skills is NOT a row here any more — it is a pill of its own (C4), and
        // `skillsOpen` may only have one owner. A row and a pill both flipping
        // it is the "the picker will not open" bug: one opens it, the other
        // closes it in the same click.
        canWebSearch && {
            id: 'web-search', group: 'mode', kind: 'toggle', icon: Globe,
            label: t('chat.composer.tools_web_search', 'Web search'),
            on: webSearchEnabled && !webSearchBlocked && !webSearchUnavailable,
            dot: webSearchEnabled && !webSearchBlocked && !webSearchUnavailable,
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
                setWebSearchEnabled(next);
                scopedStorage.setItem('webSearchEnabled', String(next));
            },
        },
        // In direct mode the memory switch rides in the tier slider's panel —
        // both answer "how much does the assistant bring to the next turn?".
        // This is the agent-chat fallback, where no slider is rendered.
        !simpleMode && !showTierSlider && {
            id: 'memory', group: 'mode', kind: 'toggle', icon: Brain,
            label: t('chat.composer.tools_memory', 'Memory'),
            on: memoryMode === 'on' && !memoryLock,
            dot: memoryMode !== 'on' || !!memoryLock,
            disabled: !!memoryLock,
            hint: memoryHint(t, memoryMode, memoryLock),
            onSelect: () => changeMemoryMode(nextMemoryMode(memoryMode)),
        },
        !simpleMode && voiceReady && {
            id: 'voice', group: 'mode', kind: 'toggle', icon: Phone,
            label: t('chat.composer.tools_voice', 'Voice mode'), beta: true,
            on: voiceMode,
            dot: voiceMode,
            hint: t('chat.composer.tools_voice_hint', 'Talk with your assistant instead of typing'),
            onSelect: () => setVoiceMode(!voiceMode),
        },
    ];
}
