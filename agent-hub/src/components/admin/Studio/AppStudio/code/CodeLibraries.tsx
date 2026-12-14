import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import useTranslation from '@/hooks/useTranslation';
import { messageOf } from '@/utils/caughtError';
import { useAppEditor } from '../state/AppEditorContext';
import { CODE_BTN as BTN } from './CodeFileEditor';
import { fetchLibraries, LIBRARIES_KEY, librariesOf, type LibrarySummary } from './libraryApi';
import LibraryManager from './LibraryManager';
import { useRunCodeBuild } from './useCodeBuildState';
import type { CodeOverview } from './appCodeApi';

/**
 * The libraries of the organisation in the Code panel: which ones the app uses (the release its
 * draft pins) and the latest release of each. Using one, moving to a newer release or stopping
 * puts the new pin in the draft and builds and type-checks the code against it at once, so a
 * release that does not fit shows its problems here and draws nothing; a library never changes an
 * app by itself. "Manage libraries" opens the organisation's libraries (LibraryManager), for whoever
 * manages apps.
 */

const HINT = 'text-[11px] text-[var(--text-tertiary)]';
const LABEL = 'text-xs font-medium text-[var(--text-secondary)]';

type Pins = Record<string, string>;

function stateOf(library: LibrarySummary, pinned: string | undefined): 'unused' | 'current' | 'older' | 'gone' {
    if (!pinned) return 'unused';
    if (!library.latest) return 'gone';
    return pinned === library.latest.releaseHash ? 'current' : 'older';
}

function Row({ library, pinned, busy, mayWrite, onPin }: { library: LibrarySummary; pinned: string | undefined; busy: boolean; mayWrite: boolean; onPin: (hash: string | null) => void }) {
    const { t } = useTranslation();
    const state = stateOf(library, pinned);
    const latest = library.latest;
    return (
        <li className="flex items-center justify-between gap-2" data-library-row={library.name}>
            <div className="min-w-0">
                <p className="truncate font-mono text-[11px] text-[var(--text-primary)]">{`@org/${library.name}`}</p>
                <p className={HINT}>
                    {state === 'current' && t('studio_libraries.state_current', 'In use, the latest release.')}
                    {state === 'older' && t('studio_libraries.state_older', 'In use, a newer release is there. Move to it to build and check the code again.')}
                    {state === 'unused' && (latest ? t('studio_libraries.state_unused', 'Not used by this app. Latest release: {version}.', { version: latest.version }) : t('studio_libraries.state_no_release', 'No release yet.'))}
                    {state === 'gone' && t('studio_libraries.state_gone', 'In use, but this library has no release any more.')}
                </p>
            </div>
            {mayWrite ? (
                <div className="flex shrink-0 gap-1">
                    {latest && state !== 'current' ? (
                        <button type="button" className={BTN} disabled={busy} onClick={() => onPin(latest.releaseHash)}>
                            {state === 'unused' ? t('studio_libraries.use', 'Use') : t('studio_libraries.upgrade', 'Move to release {version}', { version: latest.version })}
                        </button>
                    ) : null}
                    {pinned ? <button type="button" className={BTN} disabled={busy} onClick={() => onPin(null)}>{t('studio_libraries.stop', 'Stop using')}</button> : null}
                </div>
            ) : null}
        </li>
    );
}

export default function CodeLibraries({ appId, overview, mayWrite }: { appId: string; overview: CodeOverview; mayWrite: boolean }) {
    const { t } = useTranslation();
    const { definition, streamLock } = useAppEditor();
    const list = useQuery({ queryKey: LIBRARIES_KEY, queryFn: fetchLibraries, retry: false });
    const runBuild = useRunCodeBuild(appId, overview);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [managing, setManaging] = useState(false);
    const pins: Pins = librariesOf(definition);
    const libraries = list.data ?? [];
    // Nothing to show while the organisation has no library and the person cannot make one.
    if (!libraries.length && !mayWrite) return null;
    const pin = async (name: string, hash: string | null) => {
        const next: Pins = { ...pins };
        if (hash) next[name] = hash; else delete next[name];
        setBusy(true);
        setError(null);
        try {
            await runBuild(next);
        } catch (err) {
            setError(messageOf(err, t('studio_libraries.pin_failed', 'The library could not be changed.')));
        } finally {
            setBusy(false);
        }
    };
    return (
        <div className="flex flex-col gap-1" data-code-libraries="true">
            <div className="flex items-center justify-between gap-2">
                <span className={LABEL}>{t('studio_libraries.title', 'Libraries')}</span>
                {mayWrite ? <button type="button" className={BTN} onClick={() => setManaging((v) => !v)} aria-expanded={managing}>{t('studio_libraries.manage', 'Manage libraries')}</button> : null}
            </div>
            {libraries.length ? (
                <ul className="flex flex-col gap-1.5">
                    {libraries.map((l) => <Row key={l.id} library={l} pinned={pins[l.name]} busy={busy || streamLock} mayWrite={mayWrite} onPin={(hash) => { void pin(l.name, hash); }} />)}
                </ul>
            ) : <p className={HINT}>{t('studio_libraries.none', 'Your organisation has no code libraries yet.')}</p>}
            {Object.keys(pins).filter((n) => !libraries.some((l) => l.name === n)).map((n) => (
                <p key={n} className="text-xs text-[var(--error-ink)]" role="status">{t('studio_libraries.missing', 'This app uses {name}, which your organisation does not have.', { name: `@org/${n}` })}</p>
            ))}
            {error ? <p className="text-xs text-[var(--error-ink)]" role="alert">{error}</p> : null}
            {managing && mayWrite ? <LibraryManager onClose={() => setManaging(false)} /> : null}
        </div>
    );
}
