// What the file panel shows, from what it is given: the bar, the banner of an older version, the
// pages with their selection layer, and the states before there are pages. SideFilePanel connects
// it to the server and the chat; tests render it with a stand-in PDF engine.
import { useEffect, useEffectEvent, useId, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import useTranslation from '@/hooks/useTranslation';
import { FOCUS_RING } from '@/ui/cx';
import type { OpenPdf } from '@/components/shared/pdf/usePdfDocument';
import FilePages, { type PagesScroll } from './FilePages';
import type { WordParagraph } from '@/api/queries/filePreviews';
import FileVersionBar, { olderVersionText } from './FileVersionBar';
import type { HitMap, SelectedItem } from './fileSelection';
import { isRestorable, type PanelMode, type VersionStep } from './fileVersions';
import { PANEL_SHORTCUT_LABEL } from './panelShortcut';
import useFocusKept from './useFocusKept';
import { usePanelLayout } from './panelLayout';

export type PreviewView =
    | { status: 'loading' }
    | { status: 'ready'; blob: Blob }
    | { status: 'unavailable' }
    | { status: 'failed' }
    /** A file still in the composer whose picture the server makes once it is sent. */
    | { status: 'unsent' };

export interface SideFileViewProps {
    name: string;
    /** How the file is shown and selected on (fileVersions.ts panelModeOf); 'objects' when not given. */
    mode?: PanelMode;
    /** A workbook's grid, shown instead of pages (it has its own loading states). */
    grid?: ReactNode;
    /** The place in the pages, kept across versions. */
    scroll?: PagesScroll;
    onPageCount?: (count: number) => void;
    versions: number[];
    /** What each version is (the upload, the file a rebuilt file was made from), oldest first (fileVersions.ts). */
    steps?: readonly VersionStep[];
    shown: number | null;
    isLatest: boolean;
    /** The storage key on screen: the "still preparing" clock restarts with it. */
    shownKey: string | null;
    preview: PreviewView;
    /** A newer version is being prepared: the pages shown are the previous ones, drawn over in place once it is there. */
    updating?: boolean;
    map: HitMap | null;
    selectable: boolean;
    selected: readonly SelectedItem[];
    flash: readonly string[];
    /** The text of a Word file's changed paragraphs, so they can be found and outlined on the pages. */
    flashParagraphs?: readonly WordParagraph[];
    /** A Word file: the paragraphs each selected quote lies in, by the quote's ref, so every line of them is marked. */
    quoteParagraphs?: Readonly<Record<string, readonly WordParagraph[]>>;
    onSelect: (items: SelectedItem[]) => void;
    onStep: (version: number) => void;
    onRestore: () => void;
    restoring: boolean;
    restoreFailed: boolean;
    onRetry: () => void;
    onClose: () => void;
    /** "Ask about this", or a key typed while something is selected. */
    onAsk: (typed?: string) => void;
    downloadUrl: string | null;
    /** The phone's full-screen viewer: one bar at the bottom instead of the floating button. */
    fullScreen?: boolean;
    openPdf?: OpenPdf;
    /** Whether the one-time hint was seen before (read once, outside). */
    hintSeen: boolean;
    onHintSeen: () => void;
    /** The panel lies over the chat: "Back to the chat" (the selection stays). */
    onBack?: (() => void) | null;
    /** The panel's heading (the file's name): the focus goes there when the panel opens. */
    headingRef?: RefObject<HTMLHeadingElement | null>;
    /** Counts the restores done here: after one the banner and its button are gone, and the focus goes to "Previous version". */
    restored?: number;
    /** Outside the chat (Documents): an older version is only looked at (no restore), and `toolbar` sits under the bar. */
    readOnly?: boolean;
    toolbar?: ReactNode;
    /** A file just made and still empty (New → Word): a line says what to do, since there is nothing to type in. */
    emptyNote?: boolean;
    /** Read-only, but this file's versions may be restored (a library file its editor looks at in Documents). */
    canRestore?: boolean;
}

const SLOW_MS = 10_000;

function Centered({ children }: { children: ReactNode }) {
    return <div className="flex flex-1 flex-col items-center justify-center gap-3 px-8 text-center text-sm text-[var(--text-secondary)]">{children}</div>;
}

const button = 'rounded-lg border border-[var(--border-subtle)] px-3 py-1.5 text-xs font-medium hover:bg-[var(--bg-tertiary)]';

/** "Preparing the preview…", and after ten seconds "Still preparing…". */
export function Preparing({ shownKey }: { shownKey: string | null }) {
    const { t } = useTranslation();
    const [slowFor, setSlowFor] = useState<string | null>(null);
    useEffect(() => {
        const timer = setTimeout(() => setSlowFor(shownKey ?? ''), SLOW_MS);
        return () => clearTimeout(timer);
    }, [shownKey]);
    const slow = slowFor === (shownKey ?? '');
    return (
        <Centered>
            <div className="aspect-video w-full max-w-sm animate-pulse rounded bg-[var(--bg-tertiary)]" aria-hidden="true" />
            <div role="status">{slow ? t('chat_file_viewer.still_loading', 'Still preparing…') : t('chat_file_viewer.loading', 'Preparing the preview…')}</div>
        </Centered>
    );
}

export function NoPreview({ downloadUrl, name }: { downloadUrl: string | null; name: string }) {
    const { t } = useTranslation();
    return (
        <Centered>
            <div>{t('chat_file_viewer.no_preview', 'No preview for this file here. You can still ask the AI to change it.')}</div>
            {downloadUrl && <a href={downloadUrl} download={name} className={button}>{t('chat_file_viewer.download', 'Download')}</a>}
        </Centered>
    );
}

export function Failed({ onRetry }: { onRetry: () => void }) {
    const { t } = useTranslation();
    return (
        <Centered>
            <div>{t('chat_file_viewer.failed', 'The preview could not be made.')}</div>
            <button type="button" className={button} onClick={onRetry}>{t('chat_file_viewer.try_again', 'Try again')}</button>
        </Centered>
    );
}

/** A Word, Excel or PowerPoint file still in the composer: its picture is made once it is sent. */
function Unsent() {
    const { t } = useTranslation();
    return <Centered><div>{t('chat_file_panel.unsent', 'This file shows here once your message is sent.')}</div></Centered>;
}

function OlderBanner({ version, steps, onRestore, restoring, failed, readOnly = false, canRestore = false }: { version: number; steps?: readonly VersionStep[]; onRestore: () => void; restoring: boolean; failed: boolean; readOnly?: boolean; canRestore?: boolean }) {
    const { t } = useTranslation();
    const step = steps?.find((s) => s.version === version);
    // On the neutral grey; Restore is a secondary button: the panel's one primary action is elsewhere.
    return (
        <div className="flex shrink-0 items-center gap-3 border-b border-[var(--ui-border)] bg-[var(--ui-bg-subtle)] px-4 py-2 text-[13px]" role="status" data-testid="file-panel-older">
            <span className="flex-1">{failed ? t('chat_file_viewer.restore_failed', 'This version could not be restored. Try again.') : olderVersionText(step, version, t)}</span>
            {/* Never `disabled` while restoring: that would drop the focus. */}
            {(!readOnly || canRestore) && isRestorable(step) && <button type="button" onClick={() => { if (!restoring) onRestore(); }} aria-disabled={restoring || undefined}
                className={`rounded-md border border-[var(--ui-border-strong)] bg-[var(--ui-bg-surface)] px-2.5 py-1 text-xs font-medium text-[var(--ui-text)] hover:bg-[var(--ui-bg-subtle)] aria-disabled:opacity-60 ${FOCUS_RING}`}>
                {restoring ? t('chat_file_viewer.restoring', 'Restoring…') : t('chat_file_viewer.restore', 'Restore this version')}
            </button>}
        </div>
    );
}

/** For a file just made and still empty: what to do, since there is nothing to type in. */
function EmptyNote({ show }: { show?: boolean }) {
    const { t } = useTranslation();
    if (!show) return null;
    return (
        <div className="shrink-0 text-balance border-b border-[var(--border-subtle)] px-4 py-2 text-center text-xs text-[var(--text-secondary)]" data-testid="file-panel-empty-note">
            {t('chat_file_panel.empty_note', 'This file is still empty. Say in the chat what Bee should put in it: you do not type in the file itself.')}
        </div>
    );
}

/** A touch screen (no mouse to Shift-click with). */
const touchScreen = () => typeof window !== 'undefined' && window.matchMedia?.('(pointer: coarse)').matches === true;

/**
 * The one-time hint under the pages; on a presentation in a wide panel with a mouse it also says that Shift-click
 * adds. It wraps rather than being cut.
 */
function Hint({ mode, fullScreen }: { mode: PanelMode; fullScreen: boolean }) {
    const { t } = useTranslation();
    const { layer } = usePanelLayout();
    const short = fullScreen || layer || touchScreen();
    const text = mode === 'objects' && !short
        ? t('chat_file_panel.hint_ask_more', 'Click something in the file to ask about it or have it changed. Shift-click adds more.')
        : t('chat_file_panel.hint_ask', 'Click something in the file to ask about it or have it changed.');
    return (
        <div className="shrink-0 text-balance border-t border-[var(--border-subtle)] px-4 py-1.5 text-center text-xs text-[var(--text-secondary)]" data-testid="file-panel-hint">
            {text}
        </div>
    );
}

/**
 * A restore takes the banner, and the button that had the focus, away: the focus goes to "Previous version" in the bar,
 * the control next to what changed, when it was on that button (not when the person had moved on).
 */
function useFocusAfterRestore(section: RefObject<HTMLElement | null>, restored = 0) {
    const seen = useRef(restored);
    useLayoutEffect(() => {
        if (restored === seen.current) return;
        seen.current = restored;
        const active = document.activeElement;
        const dropped = !active || active === document.body || !active.isConnected || !!section.current?.contains(active);
        if (dropped) section.current?.querySelector<HTMLElement>('[data-testid="file-panel-previous"]')?.focus({ preventScroll: true });
    }, [restored, section]);
}

/** A key that types something (not a shortcut, not a navigation key). */
const typedKey = (e: KeyboardEvent) => e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey;

/** A field of its own takes what is typed in it. */
const typesItself = (target: EventTarget | null): boolean => target instanceof HTMLElement && (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName));

/**
 * Escape clears the selection; typing while something is selected goes to the composer, about that. Beside the chat
 * (`whole`) typing with nothing selected goes there too, about the whole file, instead of being lost in the panel.
 */
function useSelectionKeys(selected: readonly SelectedItem[], onSelect: (items: SelectedItem[]) => void, onAsk: (typed?: string) => void, place: { readOnly?: boolean; fullScreen?: boolean }) {
    const ref = useRef<HTMLElement>(null);
    const whole = !place.readOnly && !place.fullScreen;
    const onKey = useEffectEvent((e: KeyboardEvent) => {
        if (e.key === 'Escape' && selected.length) { e.preventDefault(); onSelect([]); return; }
        if (!typedKey(e) || typesItself(e.target)) return;
        if (selected.length || (whole && e.key !== ' ')) { e.preventDefault(); onAsk(e.key); }
    });
    useEffect(() => {
        const el = ref.current;
        if (!el) return undefined;
        const listener = (e: KeyboardEvent) => onKey(e);
        el.addEventListener('keydown', listener);
        return () => el.removeEventListener('keydown', listener);
    }, []);
    return ref;
}

/** The pages of the file, or what stands in for them while there are none. */
function PanelPages(p: SideFileViewProps) {
    const { t } = useTranslation();
    const { preview, mode = 'objects', fullScreen = false } = p;
    // What the pages are called as a Tab stop; on an older version it says where pointing works.
    const label = p.isLatest
        ? t('chat_file_panel.pages_label', 'Pages of {name}', { name: p.name })
        : t('chat_file_panel.pages_older', 'You are looking at an older version: you can point at things in the newest one.');
    if (preview.status === 'loading') return <Preparing shownKey={p.shownKey} />;
    if (preview.status === 'unavailable') return <NoPreview downloadUrl={p.downloadUrl} name={p.name} />;
    if (preview.status === 'unsent') return <Unsent />;
    if (preview.status === 'failed' || mode === 'grid') return <Failed onRetry={p.onRetry} />;
    return (
        <div className="relative flex min-h-0 flex-1 flex-col">
        {p.updating && (
            <div role="status" className="pointer-events-none absolute left-1/2 top-2 z-10 -translate-x-1/2 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-primary)] px-3 py-1 text-xs text-[var(--text-secondary)] shadow-sm" data-testid="file-updating">
                {t('chat_file_viewer.updating', 'Updating…')}
            </div>
        )}
        <FilePages key={p.name} blob={preview.blob} openPdf={p.openPdf} mode={mode} map={p.map} selectable={p.selectable} selected={p.selected} flash={p.flash}
            flashParagraphs={p.flashParagraphs} quoteParagraphs={p.quoteParagraphs} onSelect={p.onSelect} onAsk={() => p.onAsk()} floatingAsk={!fullScreen} failedView={<Failed onRetry={p.onRetry} />}
            scroll={p.scroll} onPageCount={p.onPageCount} label={label} />
        </div>
    );
}

export default function SideFileView(p: SideFileViewProps) {
    const { t } = useTranslation();
    const { preview, selected, selectable, fullScreen = false } = p;
    const keysRef = useSelectionKeys(selected, p.onSelect, p.onAsk, p);
    const ownHeading = useRef<HTMLHeadingElement>(null);
    const headingRef = p.headingRef ?? ownHeading;
    useFocusKept(keysRef, headingRef);
    useFocusAfterRestore(keysRef, p.restored);
    const ids = useId();
    // The hint has done its work once something was selected, in the pages or in a workbook's grid.
    const hintDone = useEffectEvent(() => { if (!p.hintSeen) p.onHintSeen(); });
    useEffect(() => { if (selected.length) hintDone(); }, [selected.length]);
    const showHint = selectable && !p.hintSeen && preview.status === 'ready' && !selected.length;
    const frame = fullScreen ? 'fixed inset-0 z-50' : 'h-full';
    return (
        <section className={`${frame} flex min-w-0 flex-col bg-[var(--bg-primary)] outline-none`} ref={keysRef} tabIndex={-1}
            aria-label={t('chat_file_viewer.panel_label', 'File preview')} aria-describedby={`${ids}-keys`} data-testid="side-file-panel">
            <span id={`${ids}-keys`} className="sr-only">
                {t('chat_file_panel.shortcut_hint', '{keys} moves between the chat and the file.', { keys: PANEL_SHORTCUT_LABEL })}
            </span>
            <FileVersionBar name={p.name} versions={p.versions} shown={p.shown} onStep={p.onStep} downloadUrl={p.downloadUrl} onClose={p.onClose}
                stepping={preview.status !== 'unavailable' || !p.isLatest} steps={p.steps} onBack={p.onBack} headingRef={headingRef} headingId={`${ids}-name`}
                banner={!p.isLatest && p.shown !== null
                    ? <OlderBanner version={p.shown} steps={p.steps} onRestore={p.onRestore} restoring={p.restoring} failed={p.restoreFailed} readOnly={p.readOnly} canRestore={p.canRestore} />
                    : null} />
            {p.toolbar}
            <EmptyNote show={p.emptyNote} />
            {p.grid ?? <PanelPages {...p} />}
            {fullScreen && selected.length > 0 && (
                <div className="shrink-0 border-t border-[var(--border-subtle)] p-3">
                    <button type="button" onClick={() => p.onAsk()} className="w-full rounded-lg bg-[var(--text-primary)] py-2.5 text-sm font-medium text-[var(--bg-primary)]" data-testid="ask-for-change">
                        {t('chat_file_panel.ask_about', 'Ask about this')}
                    </button>
                </div>
            )}
            {showHint && (
                <Hint mode={p.mode ?? 'objects'} fullScreen={fullScreen} />
            )}
        </section>
    );
}
