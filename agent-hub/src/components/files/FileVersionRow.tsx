// One file in a list of files: its type glyph, its name (two lines at most), a quiet line saying where it came from,
// the "N versions" badge that unfolds the version timeline, and Download of the newest. The row opens the newest
// version. Plain props only, so the chat's Files overview and the Documents page use the same row. Documents adds
// the glyph in its type's colour, the badge under the name, a second fold ("+2 with the same name"), columns and a
// menu at the end (`trailing`), and its calm look (`calm`): the name on one line cut in the middle, everything else on
// the one line under it, and a Download slot on every row, so every row has the same height and the same columns. A
// box to tick the row (`select`) sits in the glyph's place, shown on hover and focus (beside it on a touch screen).
// On the name: ArrowRight unfolds the versions, ArrowLeft folds them, Shift+F10 or the context-menu key opens the
// row's menu; a right-click does too. A double-click opens the row once. A row given `dragId` can be dragged onto a
// folder.
import { useState, type KeyboardEvent, type MouseEvent as ReactMouseEvent, type ReactNode } from 'react';
import { ChevronDown, Download } from 'lucide-react';
import useTranslation from '@/hooks/useTranslation';
import { cx, FOCUS_RING, TEXT_SM, TEXT_XS } from '@/ui/cx';
import { FileKindMark, MiddleName, NameMatch, type FileKind } from './fileParts';
import { rowTarget } from './rowKeys';
import { dragDocument, isRepeatClick, openRowMenu } from './rowGestures';
import VersionTimeline, { type TimelineVersion } from './VersionTimeline';
import { VERSION_BADGE } from './VersionPopover';

/** A second thing the row folds open besides its versions (the copies under the same name). */
interface RowFold {
    /** What the badge says ("+2 with the same name"). */
    label: string;
    /** Its accessible name, when the label alone does not say whose. */
    ariaLabel?: string;
    content: ReactNode;
}

export interface FileVersionRowProps {
    id: string;
    name: string;
    kind: FileKind;
    /** The quiet line under the name (where it came from, its state). */
    origin: ReactNode;
    /** More quiet lines under it ("Made from this: …", what a state means). */
    details?: ReactNode;
    /** Newest first; the badge appears from two. */
    versions: readonly TimelineVersion[];
    /** Under the unfolded versions ("Made from this: …"). */
    footer?: ReactNode;
    query?: string;
    selected?: boolean;
    download?: { href: string; fileName: string; label: string } | null;
    /** The row opens with `null` (the newest), a version line with that version. */
    onOpen: (version: TimelineVersion | null) => void;
    /** The glyph in its type's colour. */
    inked?: boolean;
    /** The versions badge on the line under the name, before the origin, instead of at the end of the row. */
    badgeUnderName?: boolean;
    fold?: RowFold | null;
    /** After Download: columns and the row's menu (mark the menu's wrapper with `data-row-menu`). */
    trailing?: ReactNode;
    /** Right-click on the row: the row's menu at the pointer (ui/Menu useRowContextMenu). Without it the click presses the row's menu button. */
    onContextMenu?: (e: ReactMouseEvent<HTMLElement>) => void;
    /** Before the glyph (a box to select the row). */
    leading?: ReactNode;
    /** The row's test id, where a page names its rows its own way. */
    testId?: string;
    /** Download shows on hover and focus only (always on touch), where the row has more at its end. */
    downloadOnHover?: boolean;
    /** The versions were unfolded or folded (a page that reads their details only when they are looked at). */
    onVersionsOpen?: (open: boolean) => void;
    /** One line for the name and one under it, and the Download slot kept where a row has no download. */
    calm?: boolean;
    /** A box to tick the row, in the glyph's place on a mouse (shown on hover and focus), beside it on a touch screen. */
    select?: ReactNode;
    /** Something is ticked: the boxes show on every row that has one. */
    selecting?: boolean;
    /** The document id a drag of this row carries (onto a folder); absent: the row is not dragged. */
    dragId?: string;
}

/** The room Download takes at the end of a row: rows without one keep it, so the columns line up. */
export const DOWNLOAD_SLOT = 'size-8 shrink-0 pointer-coarse:size-11';

const STRETCH = cx(
    "w-full min-w-0 text-left font-medium text-[var(--ui-text)] after:absolute after:inset-0 after:rounded-[var(--ui-radius-md)] after:content-['']",
    'focus-visible:outline-none focus-visible:after:outline-[length:var(--ui-focus-width)] focus-visible:after:outline-solid focus-visible:after:outline-[color:var(--ui-focus)]',
    TEXT_SM,
);

// On a calm row the folds are quiet words in the line under the name ("2 versions ⌄"), not pills: the line keeps its
// height on a touch screen too, and the touch area reaches over the line around it.
const CALM_BADGE = cx('relative inline-flex shrink-0 items-center gap-0.5 rounded-sm text-[var(--ui-text-muted)] hover:text-[var(--ui-text)]', TEXT_XS, FOCUS_RING,
    "pointer-coarse:after:absolute pointer-coarse:after:-inset-y-3 pointer-coarse:after:inset-x-0 pointer-coarse:after:content-['']");

function Badge({ open, onToggle, label, children, testId, calm }: { open: boolean; onToggle: () => void; label: string; children: ReactNode; testId: string; calm?: boolean }) {
    return (
        <button type="button" aria-expanded={open} onClick={onToggle} data-testid={testId} aria-label={label} title={label}
            className={cx('relative z-10', calm ? CALM_BADGE : cx('bg-[var(--ui-bg-surface)]', VERSION_BADGE))}>
            {children}
            <ChevronDown aria-hidden="true" className={cx('size-3.5 transition-transform motion-reduce:transition-none', open && 'rotate-180')} />
        </button>
    );
}

/** The keys on the name: unfold and fold the versions, open the menu. */
function nameKeys(e: KeyboardEvent<HTMLButtonElement>, many: boolean, setExpanded: (open: boolean) => void): void {
    if (many && (e.key === 'ArrowRight' || e.key === 'ArrowLeft')) {
        e.preventDefault();
        setExpanded(e.key === 'ArrowRight');
        return;
    }
    if (e.key === 'ContextMenu' || (e.key === 'F10' && e.shiftKey)) {
        const menu = e.currentTarget.closest('li')?.querySelector<HTMLButtonElement>('[data-row-menu] button');
        if (!menu) return;
        e.preventDefault();
        menu.click();
    }
}

/** A calm row's name: one line, cut in the middle; while searching cut at the end, the match marked. */
function OneLineName({ name, query }: { name: string; query: string }) {
    if (query.trim()) return <span className="block truncate"><NameMatch name={name} query={query} /></span>;
    return <MiddleName name={name} />;
}

/** The name, and under it the badges (when they go there) and the origin. */
function NameBlock({ p, many, badge, foldBadge, setExpanded }: { p: FileVersionRowProps; many: boolean; badge: ReactNode; foldBadge: ReactNode; setExpanded: (open: boolean) => void }) {
    const underName = p.badgeUnderName && (badge || foldBadge);
    return (
        <div className="min-w-0 flex-1">
            <button type="button" {...rowTarget} onClick={(e) => { if (!isRepeatClick(e)) p.onOpen(null); }} onKeyDown={(e) => nameKeys(e, many, setExpanded)} title={p.name}
                className={cx(STRETCH, !p.calm && 'break-words line-clamp-2')}>
                {p.calm ? <OneLineName name={p.name} query={p.query ?? ''} /> : <NameMatch name={p.name} query={p.query ?? ''} />}
            </button>
            {p.calm ? (
                <div className="flex min-w-0 items-center gap-3">
                    {badge}
                    {foldBadge}
                    <div className="min-w-0 flex-[1_1_auto]">{p.origin}</div>
                    {p.details && <div className="min-w-0 flex-[0_2_auto]">{p.details}</div>}
                </div>
            ) : underName ? (
                <div className="flex min-w-0 items-center gap-2">
                    {badge}
                    {foldBadge}
                    <div className="min-w-0 flex-1">{p.origin}</div>
                </div>
            ) : p.origin}
            {!p.calm && p.details}
        </div>
    );
}

/** The glyph, with the box that ticks the row in its place on a mouse (shown on hover and focus) and beside it on touch. */
function Mark({ p }: { p: FileVersionRowProps }) {
    const mark = <FileKindMark kind={p.kind} inked={p.inked} />;
    if (!p.select) return mark;
    return (
        <span className="relative flex shrink-0 items-center gap-2.5" data-row-mark>
            <span className={cx('flex items-center justify-center pointer-fine:absolute pointer-fine:inset-0 pointer-fine:z-10',
                !p.selecting && 'pointer-fine:opacity-0 pointer-fine:group-hover:opacity-100 pointer-fine:group-focus-within:opacity-100')}>{p.select}</span>
            <span className={cx(p.selecting ? 'pointer-fine:invisible' : 'pointer-fine:group-hover:invisible pointer-fine:group-focus-within:invisible')}>{mark}</span>
        </span>
    );
}

function DownloadLink({ download, onHover }: { download: NonNullable<FileVersionRowProps['download']>; onHover?: boolean }) {
    return (
        <a href={download.href} download={download.fileName} aria-label={download.label} title={download.label} data-testid="file-row-download"
            className={cx('relative z-10 inline-flex items-center justify-center rounded-[var(--ui-radius-sm)] text-[var(--ui-text-muted)] hover:bg-[var(--ui-bg-surface)] hover:text-[var(--ui-text)]', DOWNLOAD_SLOT, FOCUS_RING,
                onHover && 'opacity-0 focus-visible:opacity-100 group-hover:opacity-100 group-focus-within:opacity-100 pointer-coarse:opacity-100')}>
            <Download aria-hidden="true" className="size-4" />
        </a>
    );
}

/** Download of the newest, or on a calm row without one the room it takes. */
function RowDownload({ p }: { p: FileVersionRowProps }) {
    if (p.download) return <DownloadLink download={p.download} onHover={p.downloadOnHover} />;
    return p.calm ? <span className={DOWNLOAD_SLOT} aria-hidden="true" /> : null;
}

/** A right-click: the row's own pointer menu when it has one, else the press of its menu button. */
const contextMenuOf = (p: FileVersionRowProps) => p.onContextMenu ?? openRowMenu;

export default function FileVersionRow(props: FileVersionRowProps) {
    const { id, name, versions, fold } = props;
    const { t } = useTranslation();
    const [expanded, setExpanded] = useState(false);
    const [folded, setFolded] = useState(false);
    const many = versions.length > 1;
    const badge = many && (
        <Badge open={expanded} calm={props.calm} onToggle={() => { props.onVersionsOpen?.(!expanded); setExpanded(!expanded); }} testId="file-row-expand"
            label={t('chat_sources.versions_of', '{count} versions of {name}', { count: versions.length, name })}>
            {t('chat_sources.versions', '{count} versions', { count: versions.length })}
        </Badge>
    );
    const foldBadge = fold && (
        <Badge open={folded} calm={props.calm} onToggle={() => setFolded((was) => !was)} testId="file-row-fold" label={fold.ariaLabel ?? fold.label}>{fold.label}</Badge>
    );
    return (
        <li data-testid={props.testId ?? 'file-row'} data-focused={props.selected || undefined} data-row-id={id}>
            <div onContextMenu={contextMenuOf(props)} {...(props.dragId ? dragDocument(props.dragId) : {})}
                className={cx('group relative flex items-center gap-2.5 rounded-[var(--ui-radius-md)] px-2 py-1.5',
                props.calm ? 'min-h-14' : 'min-h-11 pointer-coarse:min-h-[var(--ui-height-control-touch)]', props.selected ? 'bg-[var(--ui-bg-selected)]' : 'hover:bg-[var(--ui-bg-subtle)]')}>
                {props.leading}
                <Mark p={props} />
                <NameBlock p={props} many={many} badge={badge} foldBadge={foldBadge} setExpanded={(open) => { props.onVersionsOpen?.(open); setExpanded(open); }} />
                {!props.badgeUnderName && !props.calm && badge}
                <RowDownload p={props} />
                {props.trailing}
            </div>
            {many && expanded && (
                <div className="mb-1 ml-[2.4rem] mr-1" data-testid="file-row-versions">
                    <VersionTimeline name={name} versions={versions} onOpen={(v) => props.onOpen(v.newest ? null : v)} footer={props.footer} />
                </div>
            )}
            {fold && folded && <div className="mb-1 ml-[2.4rem] mr-1" data-testid="file-row-folded">{fold.content}</div>}
        </li>
    );
}
