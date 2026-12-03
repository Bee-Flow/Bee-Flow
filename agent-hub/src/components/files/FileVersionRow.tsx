// One file in a list of files: its type glyph, its name (two lines at most), a quiet line saying where it came from,
// the "N versions" badge that unfolds the version timeline, and Download of the newest. The row opens the newest
// version. Plain props only, so the chat's Files overview and the Documents page use the same row. Documents adds
// the glyph in its type's colour, the badge under the name, a second fold ("+2 with the same name"), columns and a
// menu at the end (`trailing`). On the name: ArrowRight unfolds the versions, ArrowLeft folds them, Shift+F10 or the
// context-menu key opens the row's menu.
import { useState, type KeyboardEvent, type ReactNode } from 'react';
import { ChevronDown, Download } from 'lucide-react';
import useTranslation from '@/hooks/useTranslation';
import { cx, FOCUS_RING, TEXT_SM } from '@/ui/cx';
import { FileKindMark, NameMatch, type FileKind } from './fileParts';
import { rowTarget } from './rowKeys';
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
    /** Before the glyph (a box to select the row). */
    leading?: ReactNode;
    /** The row's test id, where a page names its rows its own way. */
    testId?: string;
    /** Download shows on hover and focus only (always on touch), where the row has more at its end. */
    downloadOnHover?: boolean;
    /** The versions were unfolded or folded (a page that reads their details only when they are looked at). */
    onVersionsOpen?: (open: boolean) => void;
}

const STRETCH = cx(
    "w-full min-w-0 break-words line-clamp-2 text-left font-medium text-[var(--ui-text)] after:absolute after:inset-0 after:rounded-[var(--ui-radius-md)] after:content-['']",
    'focus-visible:outline-none focus-visible:after:outline-[length:var(--ui-focus-width)] focus-visible:after:outline-solid focus-visible:after:outline-[color:var(--ui-focus)]',
    TEXT_SM,
);

function Badge({ open, onToggle, label, children, testId }: { open: boolean; onToggle: () => void; label: string; children: ReactNode; testId: string }) {
    return (
        <button type="button" aria-expanded={open} onClick={onToggle} data-testid={testId} aria-label={label}
            className={cx('relative z-10 bg-[var(--ui-bg-surface)]', VERSION_BADGE)}>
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

/** The name, and under it the badges (when they go there) and the origin. */
function NameBlock({ p, many, badge, foldBadge, setExpanded }: { p: FileVersionRowProps; many: boolean; badge: ReactNode; foldBadge: ReactNode; setExpanded: (open: boolean) => void }) {
    const underName = p.badgeUnderName && (badge || foldBadge);
    return (
        <div className="min-w-0 flex-1">
            <button type="button" {...rowTarget} onClick={() => p.onOpen(null)} onKeyDown={(e) => nameKeys(e, many, setExpanded)} title={p.name} className={STRETCH}>
                <NameMatch name={p.name} query={p.query ?? ''} />
            </button>
            {underName ? (
                <div className="flex min-w-0 items-center gap-2">
                    {badge}
                    {foldBadge}
                    <div className="min-w-0 flex-1">{p.origin}</div>
                </div>
            ) : p.origin}
            {p.details}
        </div>
    );
}

function DownloadLink({ download, onHover }: { download: NonNullable<FileVersionRowProps['download']>; onHover?: boolean }) {
    return (
        <a href={download.href} download={download.fileName} aria-label={download.label} title={download.label} data-testid="file-row-download"
            className={cx('relative z-10 inline-flex size-8 shrink-0 items-center justify-center rounded-[var(--ui-radius-sm)] text-[var(--ui-text-muted)] hover:bg-[var(--ui-bg-surface)] hover:text-[var(--ui-text)]', 'pointer-coarse:size-11', FOCUS_RING,
                onHover && 'opacity-0 focus-visible:opacity-100 group-hover:opacity-100 group-focus-within:opacity-100 pointer-coarse:opacity-100')}>
            <Download aria-hidden="true" className="size-4" />
        </a>
    );
}

export default function FileVersionRow(props: FileVersionRowProps) {
    const { id, name, versions, fold } = props;
    const { t } = useTranslation();
    const [expanded, setExpanded] = useState(false);
    const [folded, setFolded] = useState(false);
    const many = versions.length > 1;
    const badge = many && (
        <Badge open={expanded} onToggle={() => { props.onVersionsOpen?.(!expanded); setExpanded(!expanded); }} testId="file-row-expand"
            label={t('chat_sources.versions_of', '{count} versions of {name}', { count: versions.length, name })}>
            {t('chat_sources.versions', '{count} versions', { count: versions.length })}
        </Badge>
    );
    const foldBadge = fold && (
        <Badge open={folded} onToggle={() => setFolded((was) => !was)} testId="file-row-fold" label={fold.ariaLabel ?? fold.label}>{fold.label}</Badge>
    );
    return (
        <li data-testid={props.testId ?? 'file-row'} data-focused={props.selected || undefined} data-row-id={id}>
            <div className={cx('group relative flex items-center gap-2.5 rounded-[var(--ui-radius-md)] px-2 py-1.5',
                'min-h-11 pointer-coarse:min-h-[var(--ui-height-control-touch)]', props.selected ? 'bg-[var(--ui-bg-selected)]' : 'hover:bg-[var(--ui-bg-subtle)]')}>
                {props.leading}
                <FileKindMark kind={props.kind} inked={props.inked} />
                <NameBlock p={props} many={many} badge={badge} foldBadge={foldBadge} setExpanded={(open) => { props.onVersionsOpen?.(open); setExpanded(open); }} />
                {!props.badgeUnderName && badge}
                {props.download && <DownloadLink download={props.download} onHover={props.downloadOnHover} />}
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
