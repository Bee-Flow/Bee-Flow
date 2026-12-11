// The code box: a real editor, or a plain textarea, and the user decides.
//
// The plain path is NOT only the crash fallback. Monaco traps Tab by default
// (it indents) and its accessible mode is a compromise, and this product is
// justified by being usable by a less technical person, so "give me a plain
// box" is a first-class choice remembered per user. A keyboard user inside
// Monaco gets out with Ctrl+M (Cmd+M on macOS), which the hint under the
// editor says out loud. The switch sits ABOVE the editor so Shift+Tab reaches
// it from the code box in both modes.
//
// Three ways Monaco can leave the author with nothing, and each one hands the
// textarea over instead: the chunk is gone after a redeploy ('chunk'), Monaco
// mounts and hands us no editor ('stalled'), or the CDN runtime never arrives
// on an offline install (the deadline, 'stalled' too).
import { Suspense, useCallback, useEffect, useMemo, useRef, useState, type MutableRefObject } from 'react';
import type { CodeAnalysis } from '@/api/queries/automation/codeStep';
import { useTranslation } from '@/hooks/useTranslation';
import scopedStorage from '@/utils/scopedStorage';
import SegmentedControl from '@/components/shared/SegmentedControl';
import { SectionNote, hintTextClass, textareaClass } from '../formPrimitives';
import { buildMarkersOf, markersFor, revealTextareaLine } from './codeMarkers';
import { codeModelOf, configureTsx, EDITOR_PREF_KEY, MONACO_MOUNT_DEADLINE_MS, MonacoEditor, monacoOptions, monacoTheme, type MonacoTsNs } from './monaco';
import { logger } from '@/utils/logger';

export interface CodeEditorHandle {
    revealLine: (line: number, column?: number) => void;
}

type Failure = 'chunk' | 'stalled' | null;
type MonacoLike = { editor?: { setModelMarkers?: (model: unknown, owner: string, markers: unknown[]) => void } };
type EditorLike = {
    getModel?: () => unknown;
    revealLineInCenter?: (line: number) => void;
    setPosition?: (p: { lineNumber: number; column: number }) => void;
    focus?: () => void;
};

function useEditorChoice() {
    const [prefersPlain, setPrefersPlain] = useState(() => {
        try { return scopedStorage.getItem(EDITOR_PREF_KEY) === 'plain'; } catch { return false; }
    });
    // A reason, not a boolean: 'chunk' is final for this page load (React.lazy
    // caches the rejection), 'stalled' may work on the next try.
    const [failure, setFailure] = useState<Failure>(null);
    const [mounted, setMounted] = useState(false);
    const onUnavailable = useCallback(() => setFailure('chunk'), []);
    const plain = prefersPlain || failure !== null;

    // Armed only while we wait for an editor; cleared the moment one mounts.
    useEffect(() => {
        if (plain || mounted || failure) return undefined;
        const timer = setTimeout(() => setFailure(prev => prev || 'stalled'), MONACO_MOUNT_DEADLINE_MS);
        return () => clearTimeout(timer);
    }, [plain, mounted, failure]);

    const choose = (next: 'plain' | 'rich') => {
        setPrefersPlain(next === 'plain');
        // Asking for the editor back is a RETRY: without clearing the failure
        // the author would click an enabled control that does nothing.
        if (next === 'rich') { setFailure(null); setMounted(false); }
        try { scopedStorage.setItem(EDITOR_PREF_KEY, next); } catch (err) { logger.debug('private mode', err); }
    };
    return { plain, failure, setFailure, mounted, setMounted, onUnavailable, choose };
}

function FailureNote({ failure }: { failure: Failure }) {
    const { t } = useTranslation();
    if (failure === 'chunk') {
        return <SectionNote tone="warn">{t('code_step.editor.chunk_failed', 'The code editor could not be loaded, so this is the plain text box. Nothing is lost: it edits and saves exactly the same code.')}</SectionNote>;
    }
    if (failure === 'stalled') {
        return <SectionNote tone="warn">{t('code_step.editor.stalled', 'The code editor did not finish loading, so this is the plain text box. Reload the page to try again. Nothing is lost: this box edits and saves exactly the same code.')}</SectionNote>;
    }
    return null;
}

interface CodeEditorFieldProps {
    value: string;
    onChange: (v: string) => void;
    analysis?: CodeAnalysis | null;
    handleRef?: MutableRefObject<CodeEditorHandle | null>;
    /** Fill the parent's height (the large editor) instead of a fixed 280px box. */
    fill?: boolean;
    /** Read, never typed in: both editors refuse typing (a person who may read the code but not change it). */
    readOnly?: boolean;
    /**
     * The file of an app's code this edits ("components/X/index.tsx"): a .ts or .tsx file is edited
     * as TypeScript with JSX. Its semantic checks stay off (the editor lacks the app's types); the
     * build's `problems` of this file are its marks instead. Absent: an automation's JavaScript.
     */
    path?: string;
    problems?: ReadonlyArray<{ line: number; col: number; message: string }>;
}

export default function CodeEditorField({ value, onChange, analysis = null, handleRef, fill = false, readOnly = false, path, problems }: CodeEditorFieldProps) {
    const { t } = useTranslation();
    const choice = useEditorChoice();
    const editorRef = useRef<EditorLike | null>(null);
    const monacoRef = useRef<MonacoLike | null>(null);
    const textareaRef = useRef<HTMLTextAreaElement | null>(null);
    const markers = useMemo(() => [
        ...markersFor(analysis, (key, english) => (key ? t(key, english) : english)),
        ...buildMarkersOf(problems ?? []),
    ], [analysis, problems, t]);
    const model = codeModelOf(path);
    const restoreTs = useRef<(() => void) | null>(null);
    useEffect(() => () => { restoreTs.current?.(); restoreTs.current = null; }, []);

    useEffect(() => {
        const model = editorRef.current?.getModel?.();
        if (choice.plain || !choice.mounted || !model) return;
        monacoRef.current?.editor?.setModelMarkers?.(model, 'code-safety', markers);
    }, [markers, choice.plain, choice.mounted]);

    useEffect(() => {
        if (!handleRef) return;
        handleRef.current = {
            revealLine: (line, column = 1) => {
                const ed = editorRef.current;
                if (!choice.plain && ed?.revealLineInCenter) {
                    ed.revealLineInCenter(line);
                    ed.setPosition?.({ lineNumber: line, column });
                    ed.focus?.();
                    return;
                }
                const ta = textareaRef.current;
                // A selection alone does not scroll the box: the line is brought into view, wrapped rows counted.
                if (ta) revealTextareaLine(ta, line);
            },
        };
    }, [handleRef, choice.plain]);

    // TypeScript with JSX for a file of an app's code, before the editor makes its model.
    const beforeMount = (monaco: unknown) => {
        if (model.language !== 'typescript') return;
        restoreTs.current?.();
        restoreTs.current = configureTsx(monaco as MonacoTsNs);
    };
    const onMount = (editor: unknown, monaco: unknown) => {
        if (!editor) { choice.setFailure(prev => prev || 'stalled'); return; }
        editorRef.current = editor as EditorLike;
        monacoRef.current = monaco as MonacoLike;
        choice.setMounted(true);
    };
    const label = model.language === 'typescript' ? t('studio_code.editor_aria', 'TypeScript code') : t('code_step.editor.aria', 'JavaScript code');

    return (
        <div className={fill ? 'flex flex-col min-h-0 h-full gap-1.5' : 'space-y-1.5'}>
            <SegmentedControl
                size="sm"
                value={choice.plain ? 'plain' : 'rich'}
                onChange={choice.choose}
                disabled={choice.failure === 'chunk'}
                ariaLabel={t('code_step.editor.how', 'How to edit this code')}
                options={[
                    { value: 'rich', label: t('code_step.editor.rich', 'Code editor') },
                    { value: 'plain', label: t('code_step.editor.plain', 'Plain text') },
                ]}
            />
            <FailureNote failure={choice.failure} />
            {choice.plain ? (
                <textarea
                    ref={textareaRef}
                    rows={fill ? undefined : 14}
                    aria-label={label}
                    value={value}
                    readOnly={readOnly}
                    onChange={(e) => onChange(e.target.value)}
                    className={`${textareaClass()} font-mono ${fill ? 'flex-1 min-h-0 resize-none' : ''}`}
                    spellCheck={false}
                />
            ) : (
                <div className={`rounded-md border border-[var(--border-default)] overflow-hidden ${fill ? 'flex-1 min-h-0' : ''}`}>
                    <Suspense fallback={<div className={`${hintTextClass()} p-3`}>{t('code_step.editor.loading', 'Loading the code editor…')}</div>}>
                        <MonacoEditor
                            height={fill ? '100%' : '280px'}
                            language={model.language}
                            path={model.path}
                            beforeMount={beforeMount}
                            value={value}
                            onChange={(v) => onChange(v ?? '')}
                            onMount={onMount}
                            onUnavailable={choice.onUnavailable}
                            theme={monacoTheme()}
                            options={{ ...monacoOptions(label), readOnly }}
                        />
                    </Suspense>
                </div>
            )}
            {!choice.plain && (
                <p className={hintTextClass()}>
                    {t('code_step.editor.keyboard', 'Keyboard: Tab indents inside the code editor. Press Ctrl+M (⌘M on macOS) first to make Tab move focus out again, or switch to Plain text above, which never holds on to Tab.')}
                </p>
            )}
        </div>
    );
}
