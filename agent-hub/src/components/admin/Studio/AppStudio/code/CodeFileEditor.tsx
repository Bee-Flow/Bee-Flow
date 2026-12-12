import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type MutableRefObject } from 'react';
import { errorBody, RefusedError } from '@/api/mutate';
import CodeEditorField, { type CodeEditorHandle } from '@/components/automation/Builder/flow/settings/codeStep/CodeEditorField';
import useAdjustOnChange from '@/hooks/useAdjustOnChange';
import useTranslation from '@/hooks/useTranslation';
import { useEditorChrome } from '../editor/EditorChromeContext';
import AskAiButton from '../inspector/AskAiButton';
import { useAppEditor } from '../state/AppEditorContext';
import { deleteCodeFile, fetchCodeFile, writeCodeFile, type CodeDiagnostic, type CodeFile } from './appCodeApi';

/**
 * One code file, editable by a person: the text as the server has it, a save that is a
 * compare-and-set on the version the file was opened at, and "Bewerken" to ask the builder in the
 * chat about this file instead. A save that meets a newer version (the builder or another tab
 * wrote the file in between) changes nothing and says so: the person reloads the file, or
 * overwrites it knowingly. Saving writes the working tree only; a build (CodeFilesView) checks it
 * and pins it in the draft. Deleting the file is the same compare-and-set, after one more click.
 * Under the editor, the last build's problems in this file (FileProblems): a click puts the cursor
 * on the line, as does a problem picked in the panel's list (`reveal`). The editor fills the height
 * its panel gives it. While the text has changes, `pendingSaveRef` holds the save that the panel's
 * Build runs first (true when saved, false when the save was refused and said so); while a save
 * is under way, that save itself.
 */

/** Put the cursor on a line of the file at `path`; a new `seq` asks again for the same line. */
export interface Reveal { path: string; line: number; col: number; seq: number }
export type PendingSave = () => Promise<boolean>;

export const CODE_BTN = 'inline-flex w-fit items-center rounded-md border border-[var(--border-default)] px-2 py-1 text-xs text-[var(--text-primary)] hover:bg-[var(--bg-tertiary)] disabled:cursor-not-allowed disabled:opacity-50';

/**
 * What a build problem says, in the reader's language where the build names it by a code of its own
 * (an entry file that exports nothing); a compiler's message stays as the compiler wrote it.
 */
export function problemMessage(d: CodeDiagnostic, t: ReturnType<typeof useTranslation>['t']): string {
    if (d.code === 'BF1101') return t('studio_code.problem_entry_empty', '{file} exports nothing: the file of a component must export the component as its default export.', { file: d.file });
    if (d.code === 'BF1102') return t('studio_code.problem_entry_missing', '{file} does not exist: its component names it as its file. Create it, or name another file in the component.', { file: d.file });
    // The compiler's own words follow the build's sentence ("…component X: <compiler>"): they stay as written.
    if (d.code === 'BF1103') return t('studio_code.problem_entry_mismatch', 'The default export of {file} does not take what its component declares: {detail}', { file: d.file, detail: d.message.slice(d.message.indexOf(': ') + 2) });
    return d.message;
}

type SaveState = { kind: 'idle' } | { kind: 'saving' } | { kind: 'saved' } | { kind: 'conflict'; current: number | null } | { kind: 'error'; message: string };

/** A refused save as what the panel shows: a conflict with the version the file is at, or the server's words. */
function refusalOf(err: unknown): SaveState {
    const body = err instanceof RefusedError ? errorBody(err) as { code?: unknown; current?: unknown } | null : null;
    if (body?.code === 'code_file_conflict') return { kind: 'conflict', current: typeof body.current === 'number' ? body.current : null };
    return { kind: 'error', message: err instanceof Error ? err.message : String(err) };
}

function SaveNote({ state, onReload, onOverwrite }: { state: SaveState; onReload: () => void; onOverwrite: (version: number) => void }) {
    const { t } = useTranslation();
    if (state.kind === 'saved') return <p className="text-xs text-[var(--text-secondary)]" role="status">{t('studio_code.file_saved', 'Saved. Build to check and use it.')}</p>;
    if (state.kind === 'error') return <p className="text-xs text-[var(--error-ink)]" role="alert">{state.message}</p>;
    if (state.kind !== 'conflict') return null;
    return (
        <div className="flex flex-col gap-1.5" role="alert" data-code-file-conflict="true">
            <p className="text-xs text-[var(--error-ink)]">{t('studio_code.file_conflict', 'This file changed since you opened it. Nothing was saved.')}</p>
            <div className="flex flex-wrap gap-2">
                <button type="button" className={CODE_BTN} onClick={onReload}>{t('studio_code.file_reload', 'Load the current version')}</button>
                {state.current !== null ? (
                    <button type="button" className={CODE_BTN} onClick={() => onOverwrite(state.current as number)}>{t('studio_code.file_overwrite', 'Overwrite with my text')}</button>
                ) : null}
            </div>
        </div>
    );
}

/** Delete the file as it was opened: asks once more, then a compare-and-set on its version. */
function DeleteFile({ appId, file, busy, onDeleted, onRefused }: { appId: string; file: CodeFile; busy: boolean; onDeleted: () => void; onRefused: (s: SaveState) => void }) {
    const { t } = useTranslation();
    const client = useQueryClient();
    const [asking, setAsking] = useState(false);
    const remove = async () => {
        setAsking(false);
        try {
            await deleteCodeFile(appId, file.path, file.version);
            client.removeQueries({ queryKey: ['app-code-file', appId, file.path] });
            await client.invalidateQueries({ queryKey: ['app-code', appId] });
            onDeleted();
        } catch (err) {
            const refused = refusalOf(err);
            onRefused(refused.kind === 'conflict' ? { kind: 'error', message: t('studio_code.file_delete_conflict', 'This file changed since you opened it. Nothing was deleted.') } : refused);
        }
    };
    if (!asking) return <button type="button" className={CODE_BTN} disabled={busy} onClick={() => setAsking(true)}>{t('studio_code.file_delete', 'Delete file')}</button>;
    return (
        <span className="inline-flex flex-wrap items-center gap-2" role="group" aria-label={t('studio_code.file_delete', 'Delete file')}>
            <button type="button" className={CODE_BTN} onClick={() => { void remove(); }}>{t('studio_code.file_delete_confirm', 'Delete {path}', { path: file.path })}</button>
            <button type="button" className={CODE_BTN} onClick={() => setAsking(false)}>{t('studio_code.cancel', 'Cancel')}</button>
        </span>
    );
}

/**
 * What the last build found wrong in this file, under the editor: one line per problem, which puts
 * the cursor on its line. From the last build, so a person who edits by hand sees what to fix
 * before building again.
 */
function FileProblems({ path, problems, onJump }: { path: string; problems: CodeDiagnostic[]; onJump: (line: number, col: number) => void }) {
    const { t } = useTranslation();
    const mine = problems.filter((d) => d.file === path).sort((a, b) => a.line - b.line || a.col - b.col);
    if (!mine.length) return null;
    return (
        <div className="flex flex-col gap-1" data-code-file-problems={path}>
            <span className="text-xs font-medium text-[var(--text-secondary)]">{t('studio_code.file_problems', 'Problems in this file (from the last build)')}</span>
            <ul className="flex flex-col gap-0.5">
                {mine.map((d) => (
                    <li key={`${d.line}:${d.col}:${d.code}`}>
                        <button
                            type="button"
                            onClick={() => onJump(d.line, d.col)}
                            className="w-full rounded px-1.5 py-0.5 text-left text-[11px] text-[var(--text-primary)] hover:bg-[var(--bg-tertiary)]"
                        >
                            {t('studio_code.file_problem_line', 'Line {line}: {message}', { line: d.line, message: problemMessage(d, t) })}
                        </button>
                    </li>
                ))}
            </ul>
        </div>
    );
}

interface EditorProps {
    appId: string; file: CodeFile; problems: CodeDiagnostic[]; reveal: Reveal | null; pendingSaveRef?: MutableRefObject<PendingSave | null>; readOnly: boolean; onDeleted: () => void;
    /** The build the panel shows; a new one ends the "Saved, build to check it" line. */
    buildId?: string | null;
    /** A save landed: the panel's build state is then older than the file. */
    onSaved?: () => void;
}

function Editor({ appId, file, problems, reveal, pendingSaveRef, readOnly, onDeleted, buildId = null, onSaved }: EditorProps) {
    const { t } = useTranslation();
    const client = useQueryClient();
    const askAi = useEditorChrome()?.askAi;
    const { streamLock } = useAppEditor();
    const editorHandle = useRef<CodeEditorHandle | null>(null);
    const [text, setText] = useState(file.text);
    const [state, setState] = useState<SaveState>({ kind: 'idle' });
    // A newer text from the server (loaded after a conflict, or written by the builder) replaces an untouched box.
    useAdjustOnChange([file.version, file.text] as const, ([, before]) => { if (text === before) setText(file.text); });
    const dirty = text !== file.text;
    // "Saved. Build to check it" is done once a build came after it.
    useAdjustOnChange([buildId] as const, () => { if (state.kind === 'saved') setState({ kind: 'idle' }); });
    // The save under way: a Build meanwhile waits for it instead of writing the same text again on
    // the version it replaces (which the server would refuse as a conflict).
    const inFlight = useRef<Promise<boolean> | null>(null);

    const write = async (expectedVersion: number): Promise<boolean> => {
        setState({ kind: 'saving' });
        try {
            const out = await writeCodeFile(appId, file.path, text, expectedVersion);
            client.setQueryData<CodeFile>(['app-code-file', appId, file.path], { path: file.path, version: out.version, text });
            await client.invalidateQueries({ queryKey: ['app-code', appId] });
            setState({ kind: 'saved' });
            onSaved?.();
            return true;
        } catch (err) {
            setState(refusalOf(err));
            return false;
        }
    };
    const save = (expectedVersion: number): Promise<boolean> => {
        const running = write(expectedVersion);
        inFlight.current = running;
        void running.finally(() => { if (inFlight.current === running) inFlight.current = null; });
        return running;
    };
    // The panel's Build saves these changes first: never a build of the old text while the box shows the new one.
    useLayoutEffect(() => {
        if (!pendingSaveRef) return undefined;
        pendingSaveRef.current = dirty || inFlight.current ? () => inFlight.current ?? save(file.version) : null;
        return () => { pendingSaveRef.current = null; };
    });
    // A problem picked in the panel's list: the cursor on its line.
    const revealSeq = reveal?.seq ?? 0;
    const revealRef = useRef(reveal);
    useLayoutEffect(() => { revealRef.current = reveal; }, [reveal]);
    useEffect(() => {
        const at = revealRef.current;
        if (revealSeq && at) editorHandle.current?.revealLine(at.line, at.col);
    }, [revealSeq]);
    const reload = async () => {
        const fresh = await fetchCodeFile(appId, file.path);
        client.setQueryData<CodeFile>(['app-code-file', appId, file.path], fresh);
        setText(fresh.text);
        setState({ kind: 'idle' });
    };
    const busy = state.kind === 'saving' || streamLock;
    // The build's problems of this file are the editor's marks: the build is the one check of the code.
    const fileProblems = useMemo(() => problems.filter((d) => d.file === file.path), [problems, file.path]);
    return (
        <div className="flex min-h-0 flex-1 flex-col gap-2" data-code-file={file.path} data-code-file-version={file.version}>
            <div className="flex min-h-0 flex-1 flex-col">
                <CodeEditorField fill readOnly={readOnly} handleRef={editorHandle} path={file.path} problems={fileProblems}
                    value={text} onChange={(v) => { if (readOnly) return; setText(v); if (state.kind === 'saved') setState({ kind: 'idle' }); }} />
            </div>
            <FileProblems path={file.path} problems={problems} onJump={(line, col) => editorHandle.current?.revealLine(line, col)} />
            {readOnly ? null : (
                <div className="flex flex-wrap items-center gap-2">
                    <button type="button" className={CODE_BTN} disabled={!dirty || busy} onClick={() => { void save(file.version); }}>
                        {state.kind === 'saving' ? t('studio_code.file_saving', 'Saving…') : t('studio_code.file_save', 'Save file')}
                    </button>
                    {dirty && !busy ? <button type="button" className={CODE_BTN} onClick={() => { setText(file.text); setState({ kind: 'idle' }); }}>{t('studio_code.file_discard', 'Discard changes')}</button> : null}
                    <DeleteFile appId={appId} file={file} busy={busy} onDeleted={onDeleted} onRefused={setState} />
                    {askAi ? (
                        <AskAiButton disabled={streamLock} onClick={() => askAi(t('studio_code.ask_ai_file', 'Change {path}: ', { path: file.path }), { kind: 'codeFile', filePath: file.path })}>
                            {t('studio_code.edit_with_ai', 'Edit')}
                        </AskAiButton>
                    ) : null}
                </div>
            )}
            <SaveNote state={state} onReload={() => { void reload(); }} onOverwrite={(v) => { void save(v); }} />
        </div>
    );
}

interface CodeFileEditorProps {
    appId: string; path: string; problems?: CodeDiagnostic[]; reveal?: Reveal | null; pendingSaveRef?: MutableRefObject<PendingSave | null>;
    buildId?: string | null; onSaved?: () => void;
    /** A builder reads the code: no save, delete or Edit (collab/buildRights.ts `code_write`). */
    readOnly?: boolean;
    onDeleted?: () => void;
}

export default function CodeFileEditor({ appId, path, problems = [], reveal = null, pendingSaveRef, readOnly = false, onDeleted = () => {}, buildId = null, onSaved }: CodeFileEditorProps) {
    const file = useQuery({ queryKey: ['app-code-file', appId, path], queryFn: () => fetchCodeFile(appId, path) });
    if (!file.data) return null;
    return <Editor key={path} appId={appId} file={file.data} problems={problems} reveal={reveal} pendingSaveRef={pendingSaveRef} readOnly={readOnly} onDeleted={onDeleted} buildId={buildId} onSaved={onSaved} />;
}
