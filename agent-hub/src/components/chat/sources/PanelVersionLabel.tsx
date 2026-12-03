// The version label in the file panel's bar ("Version 3 of 5"). When the chat knows more than one version of the
// file it is a button that opens the version timeline, so a person jumps to any version instead of stepping with
// the arrows; the shown version has the filled dot. Otherwise it is plain text.
import { useMemo } from 'react';
import { ChevronDown } from 'lucide-react';
import useTranslation from '@/hooks/useTranslation';
import { FOCUS_RING_INSET } from '@/ui/cx';
import VersionPopover from '@/components/files/VersionPopover';
import { openFileBeside } from '../sideFile/sideFileEvents';
import { useChatFileRow } from './chatFilesContext';
import { LineLinks, timelineOf } from './fileTimeline';

const openNamed = (name: string) => { openFileBeside({ name }); };

export default function PanelVersionLabel({ name, label, shown, onStep }: { name: string; label: string; shown: number | null; onStep: (version: number) => void }) {
    const { t, locale } = useTranslation();
    const row = useChatFileRow(name);
    const versions = useMemo(() => (row ? timelineOf(row, t, locale) : []), [row, t, locale]);
    if (!row || versions.length < 2) {
        return <span className="max-w-[16rem] truncate whitespace-nowrap" title={label} data-testid="file-panel-version">{label}</span>;
    }
    return (
        <VersionPopover name={row.name} versions={versions} shown={shown} testId="file-panel-version"
            label={t('chat_sources.version_label', '{label}: show all versions', { label })}
            footer={row.madeFrom || row.derived.length ? <LineLinks row={row} onOpenName={openNamed} /> : null}
            className={`inline-flex max-w-[16rem] items-center gap-0.5 whitespace-nowrap rounded-md px-1.5 py-0.5 hover:bg-[var(--bg-tertiary)] hover:text-[var(--text-primary)] ${FOCUS_RING_INSET}`}
            onOpen={(line) => onStep(line.version)}>
            <span className="truncate">{label}</span>
            <ChevronDown aria-hidden="true" className="size-3.5 shrink-0" />
        </VersionPopover>
    );
}
