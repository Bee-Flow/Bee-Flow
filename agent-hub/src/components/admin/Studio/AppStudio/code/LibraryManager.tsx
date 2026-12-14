import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import useTranslation from '@/hooks/useTranslation';
import { errorBody, RefusedError } from '@/api/mutate';
import { messageOf } from '@/utils/caughtError';
import { CODE_BTN as BTN } from './CodeFileEditor';
import {
    createLibrary, fetchLibraries, fetchLibrary, fetchReleases, LIBRARIES_KEY, releaseLibrary, removeLibrary, saveLibrary,
    type LibraryFile,
} from './libraryApi';

/**
 * The organisation's libraries, managed from the Code panel (for whoever manages apps): a new library
 * by name, its files edited as plain text, "Release" to publish the files as a numbered release that
 * apps can pin, and "Remove" for a library no app uses. A release never changes after it is made.
 */

const HINT = 'text-[11px] text-[var(--text-tertiary)]';
const LABEL = 'text-xs font-medium text-[var(--text-secondary)]';
const FIELD = 'min-w-0 rounded-md border border-[var(--border-default)] bg-transparent px-2 py-1 text-[11px] text-[var(--text-primary)]';

function refusal(err: unknown, t: ReturnType<typeof useTranslation>['t']): string {
    const body = err instanceof RefusedError ? errorBody(err) as { code?: unknown; error?: unknown } | null : null;
    if (body?.code === 'library_exists') return t('studio_libraries.err_exists', 'Your organisation already has a library with this name.');
    if (body?.code === 'library_in_use') return t('studio_libraries.err_in_use', 'Apps still use this library. Take it out of their code first.');
    if (body?.code === 'library_empty') return t('studio_libraries.err_empty', 'A library without files cannot be released.');
    if (body?.code === 'library_file_invalid' && typeof body.error === 'string') return body.error;
    return messageOf(err, t('studio_libraries.err_generic', 'That did not work. Try again.'));
}

function NewLibrary({ onCreated }: { onCreated: (id: string) => void }) {
    const { t } = useTranslation();
    const client = useQueryClient();
    const [name, setName] = useState('');
    const [error, setError] = useState<string | null>(null);
    const create = useMutation({
        mutationFn: () => createLibrary(name.trim(), ''),
        onSuccess: async (library) => { setName(''); setError(null); await client.invalidateQueries({ queryKey: LIBRARIES_KEY }); onCreated(library.id); },
        onError: (err) => setError(refusal(err, t)),
    });
    return (
        <form className="flex flex-col gap-1" onSubmit={(e) => { e.preventDefault(); create.mutate(); }}>
            <div className="flex items-center gap-2">
                <input
                    type="text" value={name} onChange={(e) => { setName(e.target.value); setError(null); }}
                    placeholder={t('studio_libraries.new_placeholder', 'finance')}
                    aria-label={t('studio_libraries.new_name', 'Name of the new library')}
                    className={`${FIELD} flex-1 font-mono`}
                />
                <button type="submit" className={BTN} disabled={!name.trim() || create.isPending}>{t('studio_libraries.new', 'New library')}</button>
            </div>
            <p className={HINT}>{t('studio_libraries.name_hint', 'Lower-case letters, digits and "-". Apps import it as @org/name.')}</p>
            {error ? <p className="text-xs text-[var(--error-ink)]" role="alert">{error}</p> : null}
        </form>
    );
}

/** The files of a library as text boxes, one per file, and a path to add another. */
function FilesEditor({ files, onChange }: { files: LibraryFile[]; onChange: (files: LibraryFile[]) => void }) {
    const { t } = useTranslation();
    const [path, setPath] = useState('');
    const add = () => {
        const wanted = path.trim();
        if (!wanted || files.some((f) => f.path === wanted)) return;
        onChange([...files, { path: wanted, text: '' }]);
        setPath('');
    };
    return (
        <>
            {files.map((f, i) => (
                <div key={f.path} className="flex flex-col gap-0.5">
                    <div className="flex items-center justify-between gap-2">
                        <span className="font-mono text-[11px] text-[var(--text-secondary)]">{f.path}</span>
                        <button type="button" className={BTN} onClick={() => onChange(files.filter((_, j) => j !== i))}>{t('studio_libraries.file_remove', 'Remove file')}</button>
                    </div>
                    <textarea
                        value={f.text} onChange={(e) => onChange(files.map((x, j) => (j === i ? { ...x, text: e.target.value } : x)))} spellCheck={false}
                        rows={Math.min(14, Math.max(4, f.text.split('\n').length + 1))}
                        aria-label={t('studio_libraries.file_text', 'Text of {path}', { path: f.path })}
                        className={`${FIELD} w-full font-mono`}
                    />
                </div>
            ))}
            <div className="flex items-center gap-2">
                <input type="text" value={path} onChange={(e) => setPath(e.target.value)} placeholder={t('studio_libraries.file_placeholder', 'index.ts')} aria-label={t('studio_libraries.file_path', 'Path of the new library file')} className={`${FIELD} flex-1 font-mono`} />
                <button type="button" className={BTN} disabled={!path.trim()} onClick={add}>{t('studio_libraries.file_add', 'Add file')}</button>
            </div>
            <p className={HINT}>{t('studio_libraries.entry_hint', 'index.ts is what @org/name gives; other files are @org/name/file.')}</p>
        </>
    );
}

/** Removing a library asks first: it takes its releases with it. */
function RemoveLibrary({ busy, onRemove }: { busy: boolean; onRemove: () => void }) {
    const { t } = useTranslation();
    const [asking, setAsking] = useState(false);
    if (!asking) return <button type="button" className={`${BTN} self-start`} disabled={busy} onClick={() => setAsking(true)}>{t('studio_libraries.remove', 'Remove library')}</button>;
    return (
        <div className="flex items-center gap-2" role="alertdialog" aria-label={t('studio_libraries.remove_confirm_title', 'Remove this library?')}>
            <span className="text-xs text-[var(--text-primary)]">{t('studio_libraries.remove_confirm', 'Remove this library and all its releases? This cannot be undone.')}</span>
            <button type="button" className={BTN} disabled={busy} onClick={() => { setAsking(false); onRemove(); }}>{t('studio_libraries.remove_yes', 'Remove')}</button>
            <button type="button" className={BTN} onClick={() => setAsking(false)}>{t('studio_libraries.cancel', 'Cancel')}</button>
        </div>
    );
}

function Editor({ id, onGone }: { id: string; onGone: () => void }) {
    const { t } = useTranslation();
    const client = useQueryClient();
    const library = useQuery({ queryKey: ['studio-library', id], queryFn: () => fetchLibrary(id), retry: false });
    const releases = useQuery({ queryKey: ['studio-library-releases', id], queryFn: () => fetchReleases(id), retry: false });
    const [files, setFiles] = useState<LibraryFile[] | null>(null);
    const [note, setNote] = useState('');
    const [message, setMessage] = useState<{ text: string; error: boolean } | null>(null);
    const current = files ?? library.data?.files ?? [];
    const say = (text: string, error = false) => setMessage({ text, error });
    const save = useMutation({
        mutationFn: () => saveLibrary(id, current),
        onSuccess: async (saved) => { setFiles(null); client.setQueryData(['studio-library', id], saved); say(t('studio_libraries.saved', 'Saved.')); await client.invalidateQueries({ queryKey: LIBRARIES_KEY }); },
        onError: (err) => say(refusal(err, t), true),
    });
    const release = useMutation({
        mutationFn: async () => { if (files) await saveLibrary(id, files); return releaseLibrary(id, note.trim()); },
        onSuccess: async (out) => {
            setFiles(null); setNote('');
            say(out.created ? t('studio_libraries.released', 'Release {version} is made.', { version: out.release.version }) : t('studio_libraries.released_same', 'These files are release {version} already.', { version: out.release.version }));
            await Promise.all([LIBRARIES_KEY, ['studio-library', id], ['studio-library-releases', id]].map((queryKey) => client.invalidateQueries({ queryKey })));
        },
        onError: (err) => say(refusal(err, t), true),
    });
    const remove = useMutation({
        mutationFn: () => removeLibrary(id),
        onSuccess: async () => { await client.invalidateQueries({ queryKey: LIBRARIES_KEY }); onGone(); },
        onError: (err) => say(refusal(err, t), true),
    });
    if (!library.data) return <p className={HINT}>{library.isError ? t('studio_libraries.load_failed', 'The library could not be loaded.') : t('studio_libraries.loading', 'Loading…')}</p>;
    const busy = save.isPending || release.isPending || remove.isPending;
    return (
        <div className="flex flex-col gap-2" data-library-editor={library.data.name}>
            <p className="font-mono text-xs text-[var(--text-primary)]">{`@org/${library.data.name}`}</p>
            <FilesEditor files={current} onChange={setFiles} />
            <div className="flex items-center gap-2">
                <button type="button" className={BTN} disabled={busy || files === null} onClick={() => save.mutate()}>{t('studio_libraries.save', 'Save')}</button>
                <input type="text" value={note} onChange={(e) => setNote(e.target.value)} placeholder={t('studio_libraries.note_placeholder', 'What changed (optional)')} aria-label={t('studio_libraries.note', 'Note for the release')} className={`${FIELD} flex-1`} />
                <button type="button" className={BTN} disabled={busy || !current.length} onClick={() => release.mutate()}>{t('studio_libraries.release', 'Release')}</button>
            </div>
            {message ? <p className={`text-xs ${message.error ? 'text-[var(--error-ink)]' : 'text-[var(--text-secondary)]'}`} role={message.error ? 'alert' : 'status'}>{message.text}</p> : null}
            {releases.data?.length ? (
                <ul className="flex flex-col gap-0.5">
                    <li className={LABEL}>{t('studio_libraries.releases', 'Releases')}</li>
                    {releases.data.map((r) => (
                        <li key={r.releaseHash} className={HINT}>{t('studio_libraries.release_row', 'Release {version}{note}', { version: r.version, note: r.note ? `: ${r.note}` : '' })}</li>
                    ))}
                </ul>
            ) : null}
            <RemoveLibrary busy={busy} onRemove={() => remove.mutate()} />
        </div>
    );
}

export default function LibraryManager({ onClose }: { onClose: () => void }) {
    const { t } = useTranslation();
    const list = useQuery({ queryKey: LIBRARIES_KEY, queryFn: fetchLibraries, retry: false });
    const [open, setOpen] = useState<string | null>(null);
    return (
        <section className="flex flex-col gap-2 border-t border-[var(--border-default)] pt-2" data-library-manager="true" aria-label={t('studio_libraries.manager_title', 'Libraries of your organisation')}>
            <div className="flex items-center justify-between">
                <span className={LABEL}>{t('studio_libraries.manager_title', 'Libraries of your organisation')}</span>
                <button type="button" className={BTN} onClick={onClose}>{t('studio_libraries.close', 'Close')}</button>
            </div>
            <ul className="flex flex-col">
                {(list.data ?? []).map((l) => (
                    <li key={l.id}>
                        <button type="button" aria-pressed={open === l.id} onClick={() => setOpen(open === l.id ? null : l.id)}
                            className={`w-full truncate rounded px-1.5 py-0.5 text-left font-mono text-[11px] hover:bg-[var(--bg-tertiary)] ${open === l.id ? 'font-semibold text-[var(--text-primary)]' : 'text-[var(--text-secondary)]'}`}>
                            {`@org/${l.name}`}{l.latest ? ` · ${t('studio_libraries.release_n', 'release {version}', { version: l.latest.version })}` : ''}
                        </button>
                    </li>
                ))}
            </ul>
            {open ? <Editor key={open} id={open} onGone={() => setOpen(null)} /> : null}
            <NewLibrary onCreated={setOpen} />
        </section>
    );
}
