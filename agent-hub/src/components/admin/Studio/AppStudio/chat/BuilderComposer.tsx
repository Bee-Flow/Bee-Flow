/**
 * The builder chat's composer, in the compact box of the chat composers:
 * staged screenshots (Ctrl+V is the primary path, the attach button the
 * discoverable one), the textarea, and a toolbar with the work mode and the
 * model tier on the left, attach and Send/Stop on the right. Alt+M cycles
 * the work mode.
 */
import { ArrowUp, ImagePlus, LayoutTemplate, Square, MousePointer2, X } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { ClipboardEvent, ChangeEvent, KeyboardEvent, RefObject, SetStateAction } from 'react';
import { IMAGE_ACCEPT_ATTR, MAX_IMAGES_PER_TURN, dataUrlBytes, imageFilesFrom, prepareComposerImages } from './composerImages';
import { StagedImages } from './TranscriptItems';
import type { StagedImage } from './TranscriptItems';
import type { ModelTierMap } from '@/api/queries/modelTiers';
import useTranslation from '@/hooks/useTranslation';
import ComposerOptions from './ComposerOptions';
import { useOptionalAppEditor } from '../state/AppEditorContext';
import { findNode } from '../state/definitionOps';
import { useEditorChrome } from '../editor/EditorChromeContext';
import { displayNodeName } from './WhatChanged';
import { isWorkModeShortcut, nextWorkMode } from '@/components/automation/Builder/chat/workModeShortcut';
import { ComposerShell } from '@/components/shared/ComposerBox';
import toast from '@/components/shared/Toast';
import { APP_WORK_MODES } from './appWorkModes';
import type { TeamOption } from './useTeamBuild';
import BuildTeamChoice from './BuildTeamChoice';
import useComposerDraft, { draftContextFor } from './useComposerDraft';
import type { ComposerDraft } from './useComposerDraft';

export interface BuilderComposerProps {
    initialPrompt: string;
    firstRequest?: boolean;
    prepared?: boolean;
    busy: boolean;
    composerRef: RefObject<HTMLTextAreaElement | null>;
    /**
     * Starts a turn with the text and the attached pictures (data URLs).
     * Resolves false when the turn was refused before it started (the
     * composer then gives the message and pictures back).
     */
    onSend: (text: string, images: string[]) => Promise<boolean> | void;
    onStop: () => void;
    modelTiers: ModelTierMap | null | undefined;
    tier: string;
    onTierChange: (tier: string) => void;
    /** A tier pinned by the host: shown, but the picker cannot change it. */
    forcedTier: string | null;
    workMode: string;
    /** Null: the host decides how the builder works (a pinned-tier mount), so no picker and no Alt+M. */
    onWorkModeChange: ((mode: string) => void) | null;
    alwaysPlanLarge: boolean;
    onAlwaysPlanLargeChange: (value: boolean) => void;
    /** A request "Change with AI" drafted for the box (never sent by itself). */
    draft?: ComposerDraft | null;
    /** Absent for pinned hosts or installations where Team is unavailable. */
    teamOption?: TeamOption | null;
}

/** Screenshots staged until send, and the three ways they arrive. */
function useStagedImages(busy: boolean) {
    const { t } = useTranslation();
    const [images, showImages] = useState<StagedImage[]>([]);
    const [preparing, setPreparing] = useState(false);
    const imagesRef = useRef(images);
    const queue = useRef(Promise.resolve());
    const setImages = useCallback((update: SetStateAction<StagedImage[]>) => {
        const next = typeof update === 'function' ? update(imagesRef.current) : update;
        imagesRef.current = next;
        showImages(next);
    }, []);

    // A paste may still be resizing when a second one arrives. Share its count
    // and byte budget, preserve order, and keep Send off until both are ready.
    const stageImageFiles = useCallback((files: FileList | File[] | null) => {
        if (!files?.length) return;
        const batch = Array.from(files);
        setPreparing(true);
        const job = queue.current.then(async () => {
            const staged = imagesRef.current;
            const bytes = staged.reduce((sum, img) => sum + dataUrlBytes(img.dataUrl), 0);
            const { images: added, errors } = await prepareComposerImages(batch, staged.length, t, bytes);
            if (added.length) setImages(current => [...current, ...added]);
            for (const err of errors) toast.error(err);
        }).catch(() => {
            toast.error(t('studio_apps_edit.composer_images.unreadable', '{name} could not be read.', { name: batch[0].name }));
        }).finally(() => {
            if (job === queue.current) setPreparing(false);
        });
        queue.current = job;
    }, [t, setImages]);

    // Ctrl+V of a screenshot — the primary way a user shows the builder what
    // they want. Only swallow the paste when it actually carries an image, so
    // pasting text keeps working exactly as before.
    const onPaste = useCallback((e: ClipboardEvent<HTMLTextAreaElement>) => {
        if (busy) return;
        const files = imageFilesFrom(e.clipboardData) as File[];
        if (!files.length) return;
        e.preventDefault();
        stageImageFiles(files);
    }, [busy, stageImageFiles]);

    const onPickFiles = useCallback((e: ChangeEvent<HTMLInputElement>) => {
        const files = e.target.files;
        stageImageFiles(files);
        // Reset so picking the SAME file twice still fires a change event.
        e.target.value = '';
    }, [stageImageFiles]);

    const removeImage = useCallback((id: string) => {
        setImages((prev) => prev.filter((img) => img.id !== id));
    }, [setImages]);

    return { images, setImages, preparing, onPaste, onPickFiles, removeImage };
}

function AttachButton({ full, onPickFiles }: { full: boolean; onPickFiles: (e: ChangeEvent<HTMLInputElement>) => void }) {
    const { t } = useTranslation();
    const fileInputRef = useRef<HTMLInputElement>(null);
    return (
        <>
            <input
                ref={fileInputRef}
                type="file"
                accept={IMAGE_ACCEPT_ATTR}
                multiple
                onChange={onPickFiles}
                className="hidden"
                data-testid="app-builder-image-input"
                aria-hidden="true"
                tabIndex={-1}
            />
            <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                disabled={full}
                aria-label={t('app_studio.builder.chat.attach', 'Attach an image')}
                title={full
                    ? t('app_studio.builder.chat.attach_limit', 'You can attach up to {n} images', { n: MAX_IMAGES_PER_TURN })
                    : t('app_studio.builder.chat.attach_title', 'Attach an image (or paste a screenshot)')}
                className="inline-flex size-8 items-center justify-center rounded-full text-[var(--text-secondary)] hover:bg-[var(--bg-tertiary)] disabled:opacity-40"
            >
                <ImagePlus size={16} aria-hidden="true" />
            </button>
        </>
    );
}

function CurrentScreen() {
    const { t } = useTranslation();
    const editor = useOptionalAppEditor();
    const name = editor?.definition?.screens?.find(s => s.id === editor.screenId)?.name;
    if (!name) return null;
    const label = t('studio_conversation.focus_screen', 'Current screen · {name}', { name });
    return (
        <div className="mx-3 mt-2.5 flex min-w-0 items-center gap-1.5 text-xs text-[var(--text-secondary)]">
            <LayoutTemplate size={13} aria-hidden className="shrink-0 text-[var(--editor-accent)]" />
            <span className="truncate" title={label}>{label}</span>
        </div>
    );
}

function Selection({ draft, input }: { draft: BuilderComposerProps['draft']; input: string }) {
    const { t } = useTranslation();
    const editor = useOptionalAppEditor();
    const dataTab = useEditorChrome()?.dataTab;
    const context = draftContextFor(draft, input);
    if (!editor?.definition || dataTab) return null;
    const id = context?.nodeId ?? editor.selectedNodeId;
    if (context && !context.nodeId) return null;
    if (!id) return <CurrentScreen />;
    const node = findNode(editor.definition, id)?.node;
    if (!node) return null;
    const count = editor.selectedNodeIds.size;
    const label = count > 1 && !context
        ? t('studio_conversation.selection_many', '{count} items selected', { count })
        : t('studio_conversation.selection', 'Selected · {name}', { name: displayNodeName(node, editor.definition, t) });
    return (
        <div className="mx-3 mt-2 flex min-w-0 items-center gap-1.5 text-xs text-[var(--text-secondary)]">
            <MousePointer2 size={13} aria-hidden className="shrink-0 text-[var(--type-ai)]" />
            <span className="truncate" title={label}>{label}</span>
            {!context && (
                <button type="button" aria-label={t('studio_conversation.clear_selection', 'Clear canvas selection')}
                    className="inline-flex size-6 shrink-0 items-center justify-center rounded-md hover:bg-[var(--bg-tertiary)]"
                    onClick={() => editor.dispatch({ type: 'clear_selection' })}>
                    <X size={14} aria-hidden />
                </button>
            )}
        </div>
    );
}

function ComposerActions({ options, onPickFiles, full, empty }: {
    options: BuilderComposerProps;
    onPickFiles: (e: ChangeEvent<HTMLInputElement>) => void;
    full: boolean;
    empty: boolean;
}) {
    const { t } = useTranslation();
    const { busy, onStop, prepared } = options;
    return (
        <>
            <div className="flex items-center justify-between gap-1 px-2 pb-2">
                <ComposerOptions {...options} />
                <div className="flex shrink-0 items-center gap-1">
                    {!busy && <AttachButton full={full} onPickFiles={onPickFiles} />}
                    {busy ? (
                        <button type="button" onClick={onStop} aria-label={t('app_studio.builder.chat.stop', 'Stop')}
                            title={t('app_studio.builder.chat.stop_title', 'Stop building')}
                            className="inline-flex size-8 items-center justify-center rounded-full bg-[var(--text-primary)] text-[var(--text-on-ink)] hover:opacity-90">
                            <Square size={13} fill="currentColor" aria-hidden />
                        </button>
                    ) : prepared ? null : (
                        <button type="submit" data-submit-turn="" disabled={empty} aria-label={t('app_studio.builder.chat.send', 'Send')}
                            title={t('app_studio.builder.chat.send_title', 'Send (Enter)')}
                            className={`inline-flex size-8 items-center justify-center rounded-full text-[var(--text-on-ink)] ${empty ? 'composer-send-quiet cursor-not-allowed' : 'bg-[var(--text-primary)] hover:opacity-90'}`}>
                            <ArrowUp size={17} aria-hidden />
                        </button>
                    )}
                </div>
            </div>
            {prepared && !busy && (
                <div className="px-2 pb-2">
                    <button type="submit" data-submit-turn="" disabled={empty}
                        className="flex w-full items-center justify-center gap-2 rounded-lg bg-[var(--text-primary)] px-3 py-2 text-[13px] font-medium text-[var(--text-on-ink)] disabled:opacity-50">
                        {t('studio_workspace.send_request', 'Send request')} <ArrowUp size={15} aria-hidden />
                    </button>
                </div>
            )}
        </>
    );
}

/** Focus back in the textarea when a turn ends: it is disabled while busy, so it lost focus on send. */
function useRefocusAfterTurn(busy: boolean, composerRef: RefObject<HTMLTextAreaElement | null>) {
    const wasBusy = useRef(busy);
    useEffect(() => {
        if (wasBusy.current && !busy && document.activeElement === document.body) composerRef.current?.focus({ preventScroll: true });
        wasBusy.current = busy;
    }, [busy, composerRef]);
}

function usePlaceholder(busy: boolean, mode: string, first = false) {
    const { t } = useTranslation();
    if (busy) return t('studio_conversation.busy', 'Working on your request…');
    if (mode === 'discuss') return t('studio_conversation.ask', 'Ask about your app…');
    if (mode === 'describe') return t('studio_conversation.idea', 'Tell me about your idea…');
    if (mode === 'plan') return t('studio_conversation.plan_ask', 'What should we plan?');
    if (first) return t('studio_conversation.first_ask', 'Describe your app or paste a screenshot…');
    return t('studio_conversation.edit', 'Describe a change or paste an image…');
}

export default function BuilderComposer(options: BuilderComposerProps) {
    const { initialPrompt, busy, composerRef, onSend, workMode, onWorkModeChange, draft } = options;
    const { t } = useTranslation();
    const placeholder = usePlaceholder(busy, options.forcedTier ? 'build' : workMode, options.firstRequest);
    // initialPrompt (e.g. a "Remix with AI" prefill) seeds the composer once so
    // the user can tweak and send, rather than firing a turn unprompted.
    const [input, setInput] = useState(initialPrompt || '');
    const { images, setImages, preparing, onPaste, onPickFiles, removeImage } = useStagedImages(busy);
    useComposerDraft(draft, input, setInput, composerRef);

    const handleSend = useCallback(async () => {
        const text = input.trim();
        const attached = images.map((img) => img.dataUrl);
        if ((!text && !attached.length) || busy || preparing) return;
        const staged = images;
        setInput('');
        setImages([]);
        // A turn that never started (the pre-turn save failed, Stop pressed
        // meanwhile) must not eat what the user typed or attached.
        if (await onSend(text, attached) === false) {
            setInput((current) => current || input);
            setImages((current) => (current.length ? current : staged));
        }
    }, [input, images, busy, preparing, onSend, setImages]);

    const onKeyDown = useCallback((e: KeyboardEvent<HTMLTextAreaElement>) => {
        // The text box owns undo and redo. Let the browser edit the draft
        // without letting the editor's window shortcut undo a canvas change.
        if ((e.metaKey || e.ctrlKey) && ['z', 'y'].includes(e.key.toLowerCase())) e.stopPropagation();
        if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
            e.preventDefault();
            handleSend();
        }
    }, [handleSend]);

    // Alt+M cycles the work mode from anywhere in the composer, never mid-build.
    const onShortcut = useCallback((e: KeyboardEvent<HTMLElement>) => {
        if (!onWorkModeChange || !isWorkModeShortcut(e.nativeEvent) || busy) return;
        e.preventDefault();
        onWorkModeChange(nextWorkMode(APP_WORK_MODES, workMode));
    }, [busy, onWorkModeChange, workMode]);

    useRefocusAfterTurn(busy, composerRef);
    const nothingToSend = !input.trim() && !images.length;

    return (
        <form
            className="studio-composer shrink-0 p-3"
            onSubmit={(e) => {
                e.preventDefault();
                // Only the explicit Send control may submit. Picking a model must never spend a turn.
                const trigger = (e.nativeEvent as SubmitEvent).submitter;
                if (trigger?.hasAttribute('data-submit-turn')) void handleSend();
            }}
            onKeyDownCapture={onShortcut}
        >
            {options.teamOption && !options.forcedTier && (
                <BuildTeamChoice option={options.teamOption} busy={busy} attached={images.length > 0} immediate={options.workMode === 'build'} />
            )}
            <ComposerShell compact label={t('app_studio.builder.chat.composer_form', 'Assistant message box')} testId="app-builder-composer">
                {!busy && <Selection draft={draft} input={input} />}
                {preparing && <p role="status" className="px-3 pt-2 text-xs text-[var(--text-secondary)]">
                    {t('studio_conversation.image_pending', 'Preparing images…')}
                </p>}
                {/* Staged screenshots, each with its own remove button. */}
                {images.length ? (
                    <div className="px-3 pt-2">
                        <StagedImages images={images} onRemove={removeImage} disabled={busy} />
                    </div>
                ) : null}

                <div className="px-3 pb-0.5 pt-2">
                    <textarea
                        ref={composerRef}
                        rows={3}
                        value={input}
                        onChange={(e) => setInput(e.target.value)}
                        onKeyDown={onKeyDown}
                        onPaste={onPaste}
                        disabled={busy}
                        data-app-ai-composer=""
                        placeholder={placeholder}
                        aria-label={t('app_studio.builder.chat.composer_aria', 'Message the AI builder')}
                        className="block min-h-14 max-h-[min(28dvh,240px)] w-full resize-none [field-sizing:content] border-none bg-transparent py-1 text-sm leading-5 outline-none placeholder:text-[var(--text-secondary)] disabled:opacity-60 [color:var(--text-primary)]!"
                    />
                </div>

                <ComposerActions options={images.length ? { ...options, teamOption: null } : options} onPickFiles={onPickFiles} full={images.length >= MAX_IMAGES_PER_TURN} empty={nothingToSend || preparing} />
            </ComposerShell>
        </form>
    );
}
