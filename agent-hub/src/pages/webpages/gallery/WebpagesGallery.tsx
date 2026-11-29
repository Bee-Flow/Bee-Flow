import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Globe, Search } from 'lucide-react';
import type { WebpageRow } from '@/api/webpageEditorTypes';
import { useTranslation } from '@/hooks/useTranslation';
import { Banner } from '@/ui/Banner';
import { EmptyState } from '@/ui/EmptyState';
import { PageHeader } from '@/ui/PageHeader';
import { LibraryPage } from '@/ui/PageTemplates';
import { Skeleton } from '@/ui/Skeleton';
import { cx, FOCUS_RING, TEXT_SM } from '@/ui/cx';
import BuildBar from '../BuildBar';
import promptPresets, { type PromptPreset } from '../promptPresets';
import type { BuildSource } from '../SourcePicker';
import WebpageGalleryCard, { type WebpageCardActions } from './WebpageGalleryCard';

/** Puts the gallery in its place: the Toolbox's tab, or a page of its own. */
export type WebpagesFrame = (content: ReactNode, toolbar: ReactNode) => ReactNode;

export interface WebpagesGalleryProps extends Omit<WebpageCardActions, 'onRename'> {
    webpages: WebpageRow[];
    loading: boolean;
    loadingWebpageId: string | null;
    error: string | null;
    onDismissError: () => void;
    currentUserId: string | null;
    /** May make webpages (use_webpages): the describe box. Without it, only what is shared with you. */
    canCreate: boolean;
    /** This person makes webpages, only not here: Apps opens them, Studio makes and changes them. */
    makesInStudio?: boolean;
    /** Rejects when the build failed, so the box keeps the brief. */
    onBuild: (arg: { prompt: string; sources: BuildSource[] }) => Promise<unknown>;
    building: boolean;
    onRename?: (row: WebpageRow) => void;
    /** Arrived to make a new page (…/webpages/new): the describe box has the caret. */
    focusDescribe?: boolean;
    frame?: WebpagesFrame;
}

const GRID = 'grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4';

function matches(row: WebpageRow, q: string) {
    const fields = [row.name, row.tagline, row.description].map((v) => (typeof v === 'string' ? v.toLowerCase() : ''));
    return fields.some((f) => f.includes(q));
}

/** A page of its own, for the gallery outside the Toolbox. */
function OwnPage({ content, toolbar }: { content: ReactNode; toolbar: ReactNode }) {
    const { t } = useTranslation();
    return <LibraryPage header={<PageHeader title={t('toolbox.tab.webpages', 'Webpages')} />} toolbar={toolbar}>{content}</LibraryPage>;
}

const ownPage: WebpagesFrame = (content, toolbar) => <OwnPage content={content} toolbar={toolbar} />;

function SearchField({ value, onChange }: { value: string; onChange: (v: string) => void }) {
    const { t } = useTranslation();
    const label = t('toolbox.webpages.gallery.search', 'Search webpages…');
    return (
        <label className="relative block w-64 max-w-full">
            <Search className="absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-[var(--ui-text-muted)]" aria-hidden="true" />
            <input value={value} onChange={(e) => onChange(e.target.value)} type="search" placeholder={label} aria-label={label}
                className={cx('h-[var(--ui-height-control)] w-full rounded-[var(--ui-radius-md)] border border-[var(--ui-border-strong)] bg-[var(--ui-bg-surface)] pl-8 pr-2 text-[var(--ui-text)]', TEXT_SM, FOCUS_RING)}
                data-testid="webpages-search" />
        </label>
    );
}

/** Three briefs to start from: each fills the describe box, none builds by itself. */
function Examples({ onPick }: { onPick: (preset: PromptPreset) => void }) {
    const { t } = useTranslation();
    return (
        <p className={cx('m-0 flex flex-wrap items-center gap-x-2 gap-y-1 text-[var(--ui-text-muted)]', TEXT_SM)} data-testid="webpages-examples">
            <span>{t('toolbox.webpages.gallery.examples', 'Or start from an example:')}</span>
            {promptPresets(t).map((preset) => (
                <button key={preset.id} type="button" onClick={() => onPick(preset)}
                    className={cx('rounded-[var(--ui-radius-sm)] text-[var(--ui-text)] underline-offset-2 hover:underline', FOCUS_RING)}>
                    {preset.label}
                </button>
            ))}
        </p>
    );
}

function Describe({ onBuild, building, focus }: Pick<WebpagesGalleryProps, 'onBuild' | 'building'> & { focus: boolean }) {
    const [prompt, setPrompt] = useState('');
    const [sources, setSources] = useState<BuildSource[]>([]);
    const inputRef = useRef<HTMLTextAreaElement | null>(null);
    useEffect(() => { if (focus) inputRef.current?.focus(); }, [focus]);
    const build = async () => {
        // Cleared only once the page exists: a failed build keeps the brief.
        try { await onBuild({ prompt: prompt.trim(), sources }); } catch { return; }
        setPrompt('');
        setSources([]);
    };
    return (
        <div className="mb-6 flex flex-col gap-2">
            <BuildBar prompt={prompt} onPromptChange={setPrompt} sources={sources} onSourcesChange={setSources}
                onBuild={() => void build()} building={building} inputRef={inputRef} />
            <Examples onPick={(preset) => { setPrompt(preset.prompt); inputRef.current?.focus(); }} />
        </div>
    );
}

function Cards({ rows, p }: { rows: WebpageRow[]; p: WebpagesGalleryProps }) {
    return (
        <div className={GRID} data-testid="webpages-gallery-grid">
            {rows.map((w) => (
                <WebpageGalleryCard
                    key={w.id}
                    webpage={w}
                    isOwner={!!p.currentUserId && w.userId === p.currentUserId}
                    opening={p.loadingWebpageId === w.id}
                    dimmed={!!p.loadingWebpageId}
                    onOpen={p.onOpen}
                    onEditCode={p.onEditCode}
                    onDuplicate={p.canCreate ? p.onDuplicate : undefined}
                    onRename={p.onRename}
                    onDelete={p.onDelete}
                />
            ))}
        </div>
    );
}

/** Under the empty gallery: nothing for a maker here, where to make one for a maker in Studio, who switches it on for a reader. */
function emptyNote(p: WebpagesGalleryProps, t: ReturnType<typeof useTranslation>['t']): string | undefined {
    if (p.canCreate) return undefined;
    if (p.makesInStudio) return t('toolbox.webpages.gallery.empty_studio_note', 'You make and change webpages in Studio.');
    return t('toolbox.webpages.gallery.empty_reader_note', 'Making webpages is switched on per role by your administrator.');
}

function Listing({ rows, query, p }: { rows: WebpageRow[]; query: string; p: WebpagesGalleryProps }) {
    const { t } = useTranslation();
    if (p.loading && p.webpages.length === 0) {
        return <Skeleton count={3} />;
    }
    if (p.webpages.length === 0) {
        return (
            <div data-testid="webpages-empty">
                <EmptyState
                    icon={Globe}
                    message={p.canCreate
                        ? t('toolbox.webpages.gallery.empty_maker', 'A webpage is a page Bee builds for you: a form, a status page, an overview of a table. Describe it above.')
                        : t('toolbox.webpages.gallery.empty_reader', 'Webpages your colleagues share with you appear here.')}
                    note={emptyNote(p, t)}
                />
            </div>
        );
    }
    if (rows.length === 0) {
        return <p className={cx('m-0 rounded-[var(--ui-radius-md)] bg-[var(--ui-bg-subtle)] px-3 py-2.5 text-[var(--ui-text-muted)]', TEXT_SM)} data-testid="webpages-no-match">{t('toolbox.webpages.gallery.no_match', 'No webpages match “{q}”.', { q: query.trim() })}</p>;
    }
    return <Cards rows={rows} p={p} />;
}

/**
 * The Webpages tab of the Toolbox: describe a page and Bee builds it (for
 * someone who may make webpages), then every page this person can open as a
 * card. There is no blank "New webpage": a page starts from what it is for.
 */
export default function WebpagesGallery(props: WebpagesGalleryProps) {
    const { t } = useTranslation();
    const [query, setQuery] = useState('');
    const q = query.trim().toLowerCase();
    const rows = useMemo(() => (q ? props.webpages.filter((w) => matches(w, q)) : props.webpages), [props.webpages, q]);
    const frame = props.frame ?? ownPage;
    const toolbar = props.webpages.length > 0 ? <SearchField value={query} onChange={setQuery} /> : null;
    const content = (
        <div data-testid="webpages-gallery">
            {props.error && (
                <div className="mb-4 overflow-hidden rounded-[var(--ui-radius-md)]">
                    <Banner tone="danger" message={props.error} onDismiss={props.onDismissError} />
                </div>
            )}
            {props.canCreate && <Describe onBuild={props.onBuild} building={props.building} focus={!!props.focusDescribe} />}
            {props.canCreate && props.webpages.length > 0 && (
                <h2 className={cx('m-0 mb-3 font-semibold text-[var(--ui-text)]', TEXT_SM)}>{t('toolbox.webpages.gallery.yours', 'Webpages you can open')}</h2>
            )}
            <Listing rows={rows} query={query} p={props} />
        </div>
    );
    return <>{frame(content, toolbar)}</>;
}
