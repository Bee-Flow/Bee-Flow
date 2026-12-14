import { useQueryClient } from '@tanstack/react-query';
import { Loader2 } from 'lucide-react';
import { useRef, useState } from 'react';
import type { ReactNode } from 'react';
import useAdjustOnChange from '@/hooks/useAdjustOnChange';
import useTranslation from '@/hooks/useTranslation';
import { useAppEditor } from '../state/AppEditorContext';
import { errorBody, RefusedError } from '@/api/mutate';
import { writeCodeFile, type CodeDiagnostic, type CodeFileSummary, type CodeOverview } from './appCodeApi';
import { useDrawErrors } from '../runtime/code/drawErrors';
import CodeFileEditor, { CODE_BTN as BTN, problemMessage, type PendingSave, type Reveal } from './CodeFileEditor';
import CodeLibraries from './CodeLibraries';
import { useAdoptCurrentBuild, useCodeBuildState, useRunCodeBuild, withBuildPin } from './useCodeBuildState';
import { useMayDo } from '../collab/buildRights';
import OwnerPart from '../collab/OwnerPart';

export { withBuildPin };

/**
 * The Code panel: the state of the build the draft pins with its problems (useCodeBuildState: the
 * build that just ran, saved or not), the files (a new one by path, created only when nothing is
 * there), and the file picked in an editor that fills the rest of the panel (CodeFileEditor:
 * compare-and-set per file, delete, and "Bewerken" to ask the builder). "Build" first saves an
 * open file with unsaved changes (or builds nothing when that save is refused), then checks the
 * working tree against the draft on the server and puts the pin it answers in the draft
 * (`definition.code`), which the next save stores like any other change: a green build is what a
 * code component draws from. A build made for another data model is never called green: the
 * panel says to build again, or takes the build the product already made for the new model
 * (useAdoptCurrentBuild). A problem in the list opens its file on its line. `focus` (a component
 * name) lists that component's folder first and opens its entry file.
 */

const HINT = 'text-[11px] text-[var(--text-tertiary)]';
const LABEL = 'text-xs font-medium text-[var(--text-secondary)]';

/** `files` with the ones under `components/<focus>/` first, each part in path order. */
function orderFiles(files: CodeFileSummary[], focus: string | null): CodeFileSummary[] {
    const prefix = focus ? `components/${focus}/` : null;
    const mine = prefix ? files.filter((f) => f.path.startsWith(prefix)) : [];
    const rest = prefix ? files.filter((f) => !f.path.startsWith(prefix)) : files;
    const byPath = (a: CodeFileSummary, b: CodeFileSummary) => a.path.localeCompare(b.path);
    return [...[...mine].sort(byPath), ...[...rest].sort(byPath)];
}

type Jump = (d: CodeDiagnostic) => void;

function Problems({ diagnostics, onJump }: { diagnostics: CodeDiagnostic[]; onJump: Jump }) {
    const { t } = useTranslation();
    if (!diagnostics.length) return null;
    return (
        <div className="flex flex-col gap-1">
            <span className={LABEL}>{t('studio_code.diagnostics', 'Problems')}</span>
            <ul className="flex flex-col gap-0.5">
                {diagnostics.map((d) => (
                    <li key={`${d.file}:${d.line}:${d.col}:${d.code}`}>
                        {d.file && !d.file.startsWith('@org/') ? (
                            <button
                                type="button"
                                onClick={() => onJump(d)}
                                className="w-full rounded px-1.5 py-0.5 text-left text-[11px] text-[var(--text-primary)] hover:bg-[var(--bg-tertiary)]"
                            >
                                {t('studio_code.problem_at', '{file}, line {line}: {message}', { file: d.file, line: d.line, message: problemMessage(d, t) })}
                            </button>
                        ) : (
                            // A problem in a library file (@org/name/file.ts) has no file of this app to open: said, not linked.
                            <p className="px-1.5 py-0.5 text-[11px] text-[var(--text-primary)]">
                                {d.file ? t('studio_code.problem_at', '{file}, line {line}: {message}', { file: d.file, line: d.line, message: problemMessage(d, t) }) : problemMessage(d, t)}
                            </p>
                        )}
                    </li>
                ))}
            </ul>
        </div>
    );
}

/** What the panel says about the build the draft pins: running, missing, stale, red or green. */
function BuildState({ overview, building, onJump, drawErrors = {}, savedSince = false }: { overview: CodeOverview; building: boolean; onJump: Jump; drawErrors?: Readonly<Record<string, string>>; savedSince?: boolean }) {
    const { t } = useTranslation();
    if (building) {
        return (
            <p className="inline-flex items-center gap-1.5 text-xs text-[var(--text-secondary)]" role="status" data-code-build="building">
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                {t('studio_code.building_status', 'The code is being built…')}
            </p>
        );
    }
    const build = overview.build;
    // The draft's build is gone and the stored one is taken over (useAdoptCurrentBuild).
    if (!build && overview.stale && overview.current) {
        return <p className="text-xs text-[var(--text-secondary)]" role="status" data-code-build="adopting">{t('studio_code.build_taking_over', 'The saved build of the code is taken over now.')}</p>;
    }
    if (!build) return <p className="text-xs text-[var(--text-secondary)]" role="status">{t('studio_code.not_built', 'Not built yet.')}</p>;
    if (overview.stale) {
        return (
            <div className="flex flex-col gap-1" data-code-build="stale">
                <p className="text-xs text-[var(--error-ink)]" role="status">
                    {overview.current
                        ? t('studio_code.build_updating', 'The data model changed. The code was built again for it and is taken over now.')
                        : t('studio_code.build_stale', 'The data model or the components changed since this build. Build the code again so the app uses them.')}
                </p>
                <Problems diagnostics={build.diagnostics} onJump={onJump} />
            </div>
        );
    }
    const ok = build.status === 'ok';
    return (
        <div className="flex flex-col gap-1" data-code-build={build.status}>
            <p className={`text-xs ${ok ? 'text-[var(--text-secondary)]' : 'text-[var(--error-ink)]'}`} role="status">
                {ok ? t('studio_code.build_ok', 'The build is green.') : savedSince
                    ? t('studio_code.build_failed_saved_since', 'The last build had errors. You saved changes since: build again to check them.')
                    : t('studio_code.build_failed', 'The build has errors.')}
            </p>
            {/* Green but throwing while it draws (on the canvas or in the preview of this tab): said here too. */}
            {ok ? Object.entries(drawErrors).map(([name, message]) => (
                <p key={name} className="text-xs text-[var(--error-ink)]" role="alert" data-code-draw-failed={name}>
                    {t('studio_code.build_ok_draw_failed', 'The build is green, but {name} could not be drawn: {message}', { name, message })}
                </p>
            )) : null}
            <Problems diagnostics={build.diagnostics} onJump={onJump} />
        </div>
    );
}

interface BuildButtonProps { appId: string; overview: CodeOverview; building: boolean; setBuilding: (b: boolean) => void; saveFirst: () => Promise<boolean> }

/**
 * Save the open file when it has changes, build the working tree and pin the outcome in the draft
 * (a failed build pins no bundle, so nothing draws from it). The panel shows the outcome at once.
 */
function BuildButton({ appId, overview, building, setBuilding, saveFirst }: BuildButtonProps) {
    const { t } = useTranslation();
    const { definition, streamLock } = useAppEditor();
    const runBuild = useRunCodeBuild(appId, overview);
    const [error, setError] = useState<string | null>(null);
    const run = async () => {
        if (!definition) return;
        setError(null);
        setBuilding(true);
        try {
            if (!(await saveFirst())) {
                setError(t('studio_code.build_needs_save', 'The open file could not be saved, so nothing was built. See the note under the file.'));
                return;
            }
            await runBuild();
        } catch (err) {
            setError(err instanceof Error ? err.message : String(err));
        } finally {
            setBuilding(false);
        }
    };
    return (
        <div className="flex flex-col gap-1">
            <button type="button" className={BTN} disabled={building || streamLock || !definition} onClick={() => { void run(); }} data-code-build-button="true">
                {building ? t('studio_code.building', 'Building…') : t('studio_code.build', 'Build')}
            </button>
            {error ? <p className="text-xs text-[var(--error-ink)]" role="alert">{error}</p> : null}
        </div>
    );
}

/** Why a new file was refused, in the person's language: by the rule the server names. */
function newFileRefusal(err: unknown, t: ReturnType<typeof useTranslation>['t']): string {
    const body = err instanceof RefusedError ? errorBody(err) as { code?: unknown; details?: { reason?: unknown } } | null : null;
    if (body?.code === 'code_file_conflict') return t('studio_code.file_exists', 'A file with this path is already there.');
    if (body?.code !== 'code_file_invalid') return err instanceof Error ? err.message : String(err);
    const reason = body.details?.reason;
    if (reason === 'reserved') return t('studio_code.file_name_reserved', 'The build writes a file of this name itself: pick another name.');
    if (reason === 'budget') return t('studio_code.file_too_big', 'The code of this app would grow past what one app may hold. Nothing was saved; make the code smaller first.');
    return t('studio_code.file_path_invalid', 'Give a path inside the code, without spaces, that ends in .ts or .tsx, such as components/Name/index.tsx.');
}

/** A new file by hand: a path, created empty only when nothing is there yet (expectedVersion 0). */
function NewFile({ appId, onCreated }: { appId: string; onCreated: (path: string) => void }) {
    const { t } = useTranslation();
    const client = useQueryClient();
    const { streamLock } = useAppEditor();
    const [path, setPath] = useState('');
    const [error, setError] = useState<string | null>(null);
    const create = async () => {
        const wanted = path.trim();
        if (!wanted) return;
        setError(null);
        try {
            const out = await writeCodeFile(appId, wanted, '', 0);
            client.setQueryData(['app-code-file', appId, wanted], { path: wanted, version: out.version, text: '' });
            await client.invalidateQueries({ queryKey: ['app-code', appId] });
            setPath('');
            onCreated(wanted);
        } catch (err) {
            setError(newFileRefusal(err, t));
        }
    };
    return (
        <form className="flex flex-col gap-1" onSubmit={(e) => { e.preventDefault(); void create(); }}>
            <div className="flex items-center gap-2">
                <input
                    type="text"
                    value={path}
                    onChange={(e) => { setPath(e.target.value); setError(null); }}
                    placeholder={t('studio_code.new_file_placeholder', 'components/Name/Part.tsx')}
                    aria-label={t('studio_code.new_file_path', 'Path of the new file')}
                    className="min-w-0 flex-1 rounded-md border border-[var(--border-default)] bg-transparent px-2 py-1 font-mono text-[11px] text-[var(--text-primary)]"
                />
                <button type="submit" className={BTN} disabled={!path.trim() || streamLock}>{t('studio_code.new_file', 'New file')}</button>
            </div>
            {error ? <p className="text-xs text-[var(--error-ink)]" role="alert">{error}</p> : null}
        </form>
    );
}

/** The file open: the one picked, else the entry of the component the panel was opened for. */
function openPath(picked: string | null, focus: string | null, files: Array<{ path: string }>): string | null {
    if (picked) return picked;
    if (!focus) return null;
    return files.find((f) => f.path === `components/${focus}/index.tsx`)?.path ?? null;
}

/** The app's code files, the open one pressed; a builder gets no new file. */
function FileList({ files, open, onPick, newFile }: { files: Array<{ path: string }>; open: string | null; onPick: (path: string) => void; newFile: ReactNode }) {
    const { t } = useTranslation();
    return (
        <div className="flex flex-col gap-1">
            <span className={LABEL}>{t('studio_code.files', 'Files')}</span>
            {files.length ? (
                <ul className="flex flex-col">
                    {files.map((f) => (
                        <li key={f.path}>
                            <button
                                type="button"
                                onClick={() => onPick(f.path)}
                                aria-pressed={open === f.path}
                                className={`w-full truncate rounded px-1.5 py-0.5 text-left font-mono text-[11px] hover:bg-[var(--bg-tertiary)] ${open === f.path ? 'font-semibold text-[var(--text-primary)]' : 'text-[var(--text-secondary)]'}`}
                            >
                                {f.path}
                            </button>
                        </li>
                    ))}
                </ul>
            ) : <p className={HINT}>{t('studio_code.no_files', 'This app has no code yet.')}</p>}
            {newFile}
        </div>
    );
}

/** Whether a file was saved after the build the panel shows (its problems are then from before that save). */
function useSavedSinceBuild(overview: CodeOverview | undefined): [boolean, () => void] {
    const [savedSince, setSavedSince] = useState(false);
    useAdjustOnChange([overview?.build?.buildId ?? null] as const, () => setSavedSince(false));
    return [savedSince, () => setSavedSince(true)];
}

export default function CodeFilesView({ appId, focus = null }: { appId: string; focus?: string | null }) {
    const { t } = useTranslation();
    const overview = useCodeBuildState(appId);
    // Writing and building the code is the owner's (collab/buildRights.ts): a builder reads it here.
    const mayWrite = useMayDo('code_write');
    useAdoptCurrentBuild(mayWrite ? appId : null, overview.data);
    const [picked, setPicked] = useState<string | null>(null);
    const [reveal, setReveal] = useState<Reveal | null>(null);
    const [building, setBuilding] = useState(false);
    const drawErrors = useDrawErrors(appId);
    const [savedSince, markSaved] = useSavedSinceBuild(overview.data);
    // The open file's unsaved text, saved before a build (CodeFileEditor registers it).
    const pending = useRef<PendingSave | null>(null);
    const data = overview.data;
    if (!data) return null;
    if (data.off) return <p className={HINT} role="note">{data.off}</p>;
    const files = orderFiles(data.files, focus);
    const open = openPath(picked, focus, files);
    const jump: Jump = (d) => {
        setPicked(d.file);
        setReveal((prev) => ({ path: d.file, line: d.line, col: d.col, seq: (prev?.seq ?? 0) + 1 }));
    };
    const saveFirst = () => (pending.current ? pending.current() : Promise.resolve(true));
    return (
        <div className="flex min-h-full flex-1 flex-col gap-3" data-code-files-view="true">
            {mayWrite
                ? <p className={HINT}>{t('studio_code.edit_hint', 'Edit a file and save it, then build. Or ask the builder with Edit.')}</p>
                : <OwnerPart text={t('studio_code.owner_only', 'Only the owner of the app changes and builds its code. You can read it here.')} />}
            <BuildState overview={data} building={building} onJump={jump} drawErrors={drawErrors} savedSince={savedSince} />
            {mayWrite ? <BuildButton appId={appId} overview={data} building={building} setBuilding={setBuilding} saveFirst={saveFirst} /> : null}
            <CodeLibraries appId={appId} overview={data} mayWrite={mayWrite} />
            <FileList files={files} open={open} onPick={setPicked} newFile={mayWrite ? <NewFile appId={appId} onCreated={setPicked} /> : null} />
            {open ? (
                <div className="flex min-h-[24rem] flex-1 flex-col">
                    <CodeFileEditor
                        appId={appId}
                        path={open}
                        problems={data.build?.diagnostics ?? []}
                        reveal={reveal && reveal.path === open ? reveal : null}
                        pendingSaveRef={pending}
                        readOnly={!mayWrite}
                        onDeleted={() => setPicked(null)}
                        buildId={data.build?.buildId}
                        onSaved={markSaved}
                    />
                </div>
            ) : null}
        </div>
    );
}
