// The version label in the file panel's bar ("Version 3 of 5"). A file of Documents lists the library's versions
// (sideFile/libraryLine.ts). When the chat knows more than one version of the
// file it is a button that opens the version timeline, so a person jumps to any version instead of stepping with
// the arrows; the shown version has the filled dot. Otherwise it is plain text.
import { useContext, useMemo, type ReactNode } from 'react';
import { ChevronDown } from 'lucide-react';
import useTranslation from '@/hooks/useTranslation';
import { FOCUS_RING_INSET } from '@/ui/cx';
import VersionPopover from '@/components/files/VersionPopover';
import { openFileBeside } from '../sideFile/sideFileEvents';
import { useChatFileRow } from './chatFilesContext';
import { LineLinks, timelineOf } from './fileTimeline';
import { useLibraryTimeline } from '@/components/files/libraryVersions';
import type { TimelineVersion } from '@/components/files/VersionTimeline';
import { LibraryLineContext } from '../sideFile/libraryLine';

const openNamed = (name: string) => { openFileBeside({ name }); };

interface LabelProps { name: string; label: string; shown: number | null; onStep: (version: number) => void }

/** The label as a menu of these versions, or plain text when there is only one. */
function VersionMenu({ p, name, versions, footer = null }: { p: LabelProps; name: string; versions: TimelineVersion[]; footer?: ReactNode }) {
    const { t } = useTranslation();
    if (versions.length < 2) {
        return <span className="max-w-[16rem] truncate whitespace-nowrap" title={p.label} data-testid="file-panel-version">{p.label}</span>;
    }
    return (
        <VersionPopover name={name} versions={versions} shown={p.shown} testId="file-panel-version"
            label={t('chat_sources.version_label', '{label}: show all versions', { label: p.label })} footer={footer}
            className={`inline-flex max-w-[16rem] items-center gap-0.5 whitespace-nowrap rounded-md px-1.5 py-0.5 hover:bg-[var(--bg-tertiary)] hover:text-[var(--text-primary)] ${FOCUS_RING_INSET}`}
            onOpen={(line) => p.onStep(line.version)}>
            <span className="truncate">{p.label}</span>
            <ChevronDown aria-hidden="true" className="size-3.5 shrink-0" />
        </VersionPopover>
    );
}

/** A file of Documents: the library's versions, as Documents and the card's version list say them. */
function LibraryVersionLabel({ p, documentId }: { p: LabelProps; documentId: string }) {
    return <VersionMenu p={p} name={p.name} versions={useLibraryTimeline(documentId, p.name)} />;
}

function ChatVersionLabel({ p }: { p: LabelProps }) {
    const { t, locale } = useTranslation();
    const row = useChatFileRow(p.name);
    const versions = useMemo(() => (row ? timelineOf(row, t, locale) : []), [row, t, locale]);
    const footer = row && (row.madeFrom || row.derived.length) ? <LineLinks row={row} onOpenName={openNamed} /> : null;
    return <VersionMenu p={p} name={row?.name ?? p.name} versions={versions} footer={footer} />;
}

export default function PanelVersionLabel(p: LabelProps) {
    const documentId = useContext(LibraryLineContext);
    return documentId ? <LibraryVersionLabel p={p} documentId={documentId} /> : <ChatVersionLabel p={p} />;
}
