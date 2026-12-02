// The file panel beside the chat: a person's PDF or Office file in its real layout, one version at
// a time, where they select objects and ask the AI to change them. Versions come from the chat's
// own messages (fileVersions.ts); the picture and the hit map from /api/file-previews
// (api/queries/filePreviews.ts). A new version of the file arrives with the refs it changed, which
// are outlined for about two seconds. On a phone it is a full-screen viewer (`fullScreen`).
import { useEffect, useMemo, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { filePreviewKeys, restoreFileVersion, useFileHitMap, useFilePreview } from '@/api/queries/filePreviews';
import useAdjustOnChange from '@/hooks/useAdjustOnChange';
import { useStoredSwitch } from '@/hooks/useStoredSwitch';
import type { OpenPdf } from '@/components/shared/pdf/usePdfDocument';
import type { SideFileState, SideFileTarget } from '@/AgentHub/useSideFileState';
import { resolveUrl } from '../MessageItem/messageItemHelpers';
import { fileVersionsOf, isSelectableName, storageFileUrl, type FileVersion } from './fileVersions';
import { focusComposer, setShownFile } from './sideFileEvents';
import SideFileView, { type PreviewView } from './SideFileView';
import type { SelectedItem } from './fileSelection';

const FLASH_MS = 2000;
const NO_REFS: readonly string[] = [];

interface SideFilePanelProps {
    state: SideFileState;
    messages: readonly unknown[];
    conversationId: string | null;
    /** The message a restore put in the chat, for the list on screen. */
    onRestored?: (message: Record<string, unknown>) => void;
    fullScreen?: boolean;
    openPdf?: OpenPdf;
}

function previewOf(query: ReturnType<typeof useFilePreview>, shown: FileVersion | null): PreviewView {
    if (!shown) return { status: 'loading' };
    if (query.isError) return { status: 'failed' };
    const data = query.data;
    if (!data || data.kind === 'waiting') return { status: 'loading' };
    return data.kind === 'ready' ? { status: 'ready', blob: data.blob } : { status: 'unavailable' };
}

/** Which versions the file has in this chat, and which one is on screen. */
function useShownVersion(file: SideFileTarget | null, messages: readonly unknown[]) {
    const name = file?.name ?? '';
    const versions = useMemo(() => fileVersionsOf(messages, name), [messages, name]);
    const latest = versions.length ? versions[versions.length - 1] as FileVersion : null;
    const wanted = file?.version ?? null;
    const shown = (wanted === null ? undefined : versions.find((v) => v.version === wanted)) ?? latest;
    return { name, versions, latest, shown, isLatest: !!shown && shown === latest };
}

/** The refs a newer version changed, outlined for a moment after it arrives. */
function useFlash(shown: FileVersion | null): readonly string[] {
    const [flash, setFlash] = useState<readonly string[]>(NO_REFS);
    const version = shown ? shown.version : null;
    useAdjustOnChange([version], ([before]) => {
        if (typeof before === 'number' && shown && shown.version > before && shown.changed.length) setFlash([...shown.changed]);
    });
    useEffect(() => {
        if (!flash.length) return undefined;
        const timer = setTimeout(() => setFlash(NO_REFS), FLASH_MS);
        return () => clearTimeout(timer);
    }, [flash]);
    return flash;
}

/** "Restore this version": the server stores it as the newest and puts it in the chat. */
function useRestore(shown: FileVersion | null, conversationId: string | null, onDone: (message: Record<string, unknown>) => void) {
    const [restoring, setRestoring] = useState(false);
    const [failed, setFailed] = useState(false);
    const restore = async () => {
        if (!shown || !conversationId || restoring) return;
        setRestoring(true);
        setFailed(false);
        try {
            onDone((await restoreFileVersion(shown.key, conversationId)).message);
        } catch {
            setFailed(true);
        } finally {
            setRestoring(false);
        }
    };
    return { restoring, failed, restore };
}

export default function SideFilePanel({ state, messages, conversationId, onRestored, fullScreen = false, openPdf }: SideFilePanelProps) {
    const { name, versions, latest, shown, isLatest } = useShownVersion(state.file, messages);
    const selectableName = isSelectableName(name);
    const key = shown ? shown.key : null;
    const preview = useFilePreview(key);
    const map = useFileHitMap(key, selectableName);
    const flash = useFlash(shown);
    const queryClient = useQueryClient();
    const restore = useRestore(shown, conversationId, (message) => { onRestored?.(message); state.showVersion(null); });
    // The one-time hint, kept per person in this browser.
    const [hintSeen, setHintSeen] = useStoredSwitch('fileViewerHintSeen');

    useEffect(() => {
        setShownFile(name || null);
        return () => setShownFile(null);
    }, [name]);

    if (!state.file) return null;
    const selected: SelectedItem[] = state.selection?.name === name ? state.selection.items : [];
    const select = (items: SelectedItem[]) => state.setSelection(items.length && shown ? { name, version: shown.version, items } : null);
    const ask = (typed?: string) => {
        if (fullScreen) state.dismiss();
        focusComposer(typed ?? '');
    };
    const retry = () => { if (shown) void queryClient.resetQueries({ queryKey: filePreviewKeys.pdf(shown.key) }); };
    const step = (v: number) => state.showVersion(latest && v === latest.version ? null : v);
    return (
        <SideFileView
            name={name}
            versions={versions.map((v) => v.version)}
            shown={shown ? shown.version : null}
            isLatest={isLatest}
            shownKey={key}
            preview={previewOf(preview, shown)}
            map={map.data ?? null}
            selectable={selectableName && isLatest && map.data?.selectable === true}
            selected={selected}
            flash={isLatest ? flash : NO_REFS}
            onSelect={select}
            onStep={step}
            onRestore={() => { void restore.restore(); }}
            restoring={restore.restoring}
            restoreFailed={restore.failed}
            onRetry={retry}
            onClose={state.close}
            onAsk={ask}
            downloadUrl={key ? resolveUrl(storageFileUrl(key)) || null : null}
            fullScreen={fullScreen}
            openPdf={openPdf}
            hintSeen={hintSeen}
            onHintSeen={() => setHintSeen(true)}
        />
    );
}
