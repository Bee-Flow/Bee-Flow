import { History, Loader2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { HeaderApp } from './headerModel';
import useTranslation from '@/hooks/useTranslation';
import Modal from '@/components/shared/Modal';
import toast from '@/components/shared/Toast';
import type { AppDefinition } from '../../inspector/appDefinition';
import { studioAppsApi } from '../../studioAppsApi';
import { errorMessage } from '@/utils/caughtError';
import { PublishedMeta, RepublishConfirm } from '../../tests/PublishedVersion';
import type { RepublishAnswer } from '../../tests/goLiveApi';
import { versionByline, versionIdOf, versionKindLabel, versionKindOf, versionTitle } from './versionEntry';
import type { VersionEntry } from './versionEntry';
import type { FlushResult } from './useFlushGuards';
import { flushFailureText } from '../saveFailure';

interface VersionHistoryModalProps {
    open: boolean;
    onClose: () => void;
    app: HeaderApp;
    isManaged: boolean;
    /** A refused write (409 managed_part) turns the header read-only. */
    noteRefusal: (err: unknown) => boolean;
    onServerDefinition?: (definition: AppDefinition | null | undefined, version: unknown) => void;
    onAppUpdated?: (app: HeaderApp) => void;
    /** Saves this tab's pending edits; a restore waits for it and does nothing when it did not save. */
    onFlush?: () => Promise<FlushResult> | FlushResult;
}

function errorText(err: unknown): string | undefined {
    const message = errorMessage(err);
    return typeof message === 'string' && message ? message : undefined;
}

function restoreDraft(app: HeaderApp, entry: VersionEntry, saved: FlushResult) {
    const version = Number(saved?.version ?? app.version ?? app.definitionVersion ?? NaN);
    const id = versionIdOf(entry);
    if (Number.isSafeInteger(version)) return studioAppsApi.restoreVersion(app.id, id, version);
    return studioAppsApi.restoreVersion(app.id, id);
}

function restoreMessage(err: unknown, t: ReturnType<typeof useTranslation>['t']) {
    const code = err && typeof err === 'object' && 'code' in err ? err.code : null;
    if (code === 'definition_changed') return t('studio_release.restore_changed', 'The draft changed. Reload the latest version before restoring.');
    if (code === 'project_changed') return t('studio_release.restore_files', 'The project changed or a saved file is unavailable. The draft is unchanged.');
    return errorText(err) || t('app_studio.header.restore_failed', 'Restore failed.');
}

/** The version history: listed while open, any entry restorable unless managed. */
export default function VersionHistoryModal({
    open, onClose, app, isManaged, noteRefusal, onServerDefinition, onAppUpdated, onFlush,
}: VersionHistoryModalProps) {
    const { t, locale } = useTranslation();
    const [versions, setVersions] = useState<VersionEntry[] | null>(null); // null = loading
    const [restoringId, setRestoringId] = useState<string | number | null | undefined>(null);
    const [makingLive, setMakingLive] = useState<VersionEntry | null>(null);
    // The entry a person asked to restore: restoring replaces the draft, so it asks first.
    const [confirmRestore, setConfirmRestore] = useState<VersionEntry | null>(null);
    const [reload, setReload] = useState(0);
    useEffect(() => {
        if (!open) return undefined;
        let alive = true;
        // A reload after a restore keeps the list on screen until the new one arrives.
        if (reload === 0) setVersions(null);
        setMakingLive(null);
        setConfirmRestore(null);
        studioAppsApi.listVersions(app.id)
            .then((res: { versions?: VersionEntry[] } | VersionEntry[] | null) => {
                if (alive) setVersions((res as { versions?: VersionEntry[] } | null)?.versions || (Array.isArray(res) ? res : []));
            })
            .catch((err: unknown) => {
                if (!alive) return;
                setVersions([]);
                toast.error(errorText(err) || t('app_studio.header.versions_failed', 'Could not load versions.'));
            });
        return () => { alive = false; };
    }, [open, app?.id, t, reload]);
    // Every open starts from a fresh list.
    useEffect(() => { if (!open) setReload(0); }, [open]);

    // The draft stays as it is: only the app row (its live version) is refreshed.
    // The toast names the version the way the list does.
    const madeLive = async (answer: RepublishAnswer, title: string) => {
        toast.success(answer.smoke.tests > 0
            ? t('studio_tests.made_live_smoke_named', '“{title}” is live again. {tests} smoke tests run on it now.', { title, tests: answer.smoke.tests })
            : t('studio_tests.made_live_named', '“{title}” is live again.', { title }));
        setReload((r) => r + 1);
        try {
            const fresh = await studioAppsApi.getApp(app.id);
            onAppUpdated?.(fresh?.app || fresh);
        } catch (err) {
            toast.error(errorText(err) || t('app_studio.header.versions_failed', 'Could not load versions.'));
        }
    };

    // The restore writes two entries (the draft as it was, and the restored version), so the
    // list stays open and reloads: the new entry shows at the top straight away. The server keeps
    // the draft IT has, so this tab's edits that are still waiting are saved first; when that
    // fails nothing is restored (the undo history would be cleared and those edits lost).
    const doRestore = async (versionEntry: VersionEntry) => {
        if (isManaged) return;
        const versionId = versionIdOf(versionEntry);
        setConfirmRestore(null);
        setRestoringId(versionId);
        try {
            const flushed = await onFlush?.();
            if (flushed && flushed.ok === false) {
                toast.error(`${flushFailureText(flushed, t)} ${t('studio_editor.versions.restore_not_saved', 'Nothing was restored, so those changes are not lost.')}`);
                return;
            }
            await restoreDraft(app, versionEntry, flushed);
            const fresh = await studioAppsApi.getApp(app.id);
            const freshApp: HeaderApp = fresh?.app || fresh;
            // The app row exposes the optimistic-concurrency version as
            // `definitionVersion` (studioApps.js → sanitizeAppRow); `version` is
            // only there for callers that already normalised it. Handing over
            // undefined leaves autosave on a stale baseVersion → conflict loop.
            onServerDefinition?.(freshApp.definition, freshApp.version ?? freshApp.definitionVersion);
            onAppUpdated?.(freshApp);
            setReload((r) => r + 1);
            toast.success(t('app_studio.header.version_restored', 'Version restored.'));
        } catch (err) {
            noteRefusal(err);
            toast.error(restoreMessage(err, t));
        } finally {
            setRestoringId(null);
        }
    };

    return (
        <Modal
            open={open}
            onClose={onClose}
            title={t('app_studio.header.version_history', 'Version history')}
            description={isManaged
                ? t('managed_part.read_only_hint', 'Read-only: this part is managed by a Solution stage.')
                : t('app_studio.header.versions_desc', 'Restoring creates a new version — nothing is lost.')}
            size="lg"
        >
            {confirmRestore ? (
                <RestoreConfirm
                    title={versionTitle(confirmRestore, versions ?? [], t, locale)}
                    onConfirm={() => { void doRestore(confirmRestore); }}
                    onCancel={() => setConfirmRestore(null)}
                />
            ) : makingLive ? (
                <RepublishConfirm
                    appId={app.id}
                    versionId={String(versionIdOf(makingLive))}
                    title={versionTitle(makingLive, versions ?? [], t, locale)}
                    info={makingLive}
                    onDone={(answer) => { const title = versionTitle(makingLive, versions ?? [], t, locale); setMakingLive(null); void madeLive(answer, title); }}
                    onCancel={() => setMakingLive(null)}
                />
            ) : versions === null ? (
                <div className="flex items-center gap-2 py-6 text-sm text-[var(--text-tertiary)]">
                    <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                    {t('app_studio.header.versions_loading', 'Loading versions…')}
                </div>
            ) : versions.length === 0 ? (
                <p className="py-6 text-center text-sm text-[var(--text-tertiary)]">
                    {t('app_studio.header.versions_empty', 'No saved versions yet — versions appear when the app is published or restored.')}
                </p>
            ) : (
                <ul className="divide-y border-[var(--border-default)]">
                    {versions.map((entry) => {
                        const versionId = versionIdOf(entry);
                        const kind = versionKindOf(entry);
                        return (
                            <li key={versionId} className="flex items-center gap-3 py-2.5" data-version-kind={kind}>
                                <div className="min-w-0 flex-1">
                                    <div className="flex min-w-0 items-center gap-2">
                                        <span className="truncate text-sm font-medium text-[var(--text-primary)]">
                                            {versionTitle(entry, versions, t, locale)}
                                        </span>
                                        <span className="shrink-0 rounded border border-[var(--border-default)] px-1.5 py-px text-[11px] text-[var(--text-secondary)]">
                                            {versionKindLabel(kind, t)}
                                        </span>
                                    </div>
                                    <div className="text-xs text-[var(--text-tertiary)]">
                                        {versionByline(entry, t, locale)}
                                    </div>
                                    {entry.lane === 'published' && <PublishedMeta info={entry} />}
                                </div>
                                {!isManaged && entry.lane === 'published' && !entry.live && (
                                <button
                                    type="button"
                                    disabled={restoringId != null}
                                    onClick={() => setMakingLive(entry)}
                                    className="rounded-md border px-2.5 py-1 text-xs font-medium hover:bg-[var(--bg-tertiary)] disabled:opacity-50 border-[var(--border-default)] text-[var(--text-primary)]"
                                >
                                    {t('studio_tests.make_live', 'Make this the live version')}
                                </button>
                                )}
                                {!isManaged && (
                                <button
                                    type="button"
                                    disabled={restoringId != null}
                                    onClick={() => setConfirmRestore(entry)}
                                    className="inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs font-medium hover:bg-[var(--bg-tertiary)] disabled:opacity-50 border-[var(--border-default)] text-[var(--text-primary)]"
                                >
                                    {restoringId === versionId
                                        ? <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
                                        : <History className="h-3 w-3" aria-hidden="true" />}
                                    {t('app_studio.header.restore', 'Restore')}
                                </button>
                                )}
                            </li>
                        );
                    })}
                </ul>
            )}
        </Modal>
    );
}

/** "Restore …?": what restoring does, in one sentence, before it happens. */
function RestoreConfirm({ title, onConfirm, onCancel }: { title: string; onConfirm: () => void; onCancel: () => void }) {
    const { t } = useTranslation();
    return (
        <section className="space-y-3 py-2" aria-label={t('studio_editor.versions.restore_title', 'Restore “{title}”?', { title })}>
            <h3 className="text-sm font-semibold text-[var(--text-primary)]">
                {t('studio_editor.versions.restore_title', 'Restore “{title}”?', { title })}
            </h3>
            <p className="text-sm text-[var(--text-secondary)]">
                {t('studio_editor.versions.restore_body', 'Your draft is replaced by this version. The draft as it is now is kept in this list first, so you can go back to it. The version people use does not change until you publish.')}
            </p>
            <div className="flex justify-end gap-2">
                <button
                    type="button"
                    onClick={onCancel}
                    className="rounded-md border border-[var(--border-default)] px-3 py-1.5 text-sm text-[var(--text-primary)] hover:bg-[var(--bg-tertiary)]"
                >
                    {t('studio_editor.versions.restore_cancel', 'Cancel')}
                </button>
                <button
                    type="button"
                    onClick={onConfirm}
                    className="inline-flex items-center gap-1.5 rounded-md border border-[var(--border-default)] px-3 py-1.5 text-sm font-medium text-[var(--text-primary)] hover:bg-[var(--bg-tertiary)]"
                >
                    <History className="h-3.5 w-3.5" aria-hidden="true" />
                    {t('studio_editor.versions.restore_confirm', 'Restore this version')}
                </button>
            </div>
        </section>
    );
}
