import { useRef } from 'react';
import type React from 'react';
import useTranslation from '@/hooks/useTranslation';
import Illustration from '@/components/shared/illustrations';
import type { IllustrationName } from '@/components/shared/illustrations';

/**
 * App Studio runtime — tiny shared visual primitives for the runtime components.
 * Everything uses platform tokens for text/surfaces and --app-* vars for
 * accent/radius/spacing, per the runtime theming contract (see themeVars.js).
 */

export const EM_DASH = '—';

/**
 * Shimmering placeholder block shown while a bound action is running.
 *
 * @param {{ className?: string, style?: import('react').CSSProperties }} props
 */
interface SkeletonProps {
    className?: string;
    style?: { width: string; };
}

export function Skeleton({ className = '', style }: SkeletonProps) {
    return <div className={`app-skeleton ${className}`} style={style} aria-hidden="true" data-app-skeleton="true" />;
}

/**
 * A stack of skeleton lines (data components while loading).
 *
 * @param {{ lines?: number }} props
 */
interface SkeletonLinesProps {
    lines?: number;
}

export function SkeletonLines({ lines = 3 }: SkeletonLinesProps) {
    return (
        <div className="flex flex-col gap-2" data-app-loading="true">
            {Array.from({ length: lines }, (_, i) => (
                <Skeleton key={i} className="h-4" style={{ width: `${100 - i * 18}%` }} />
            ))}
        </div>
    );
}

/** Muted empty-state line (a component's emptyText prop). */
/**
 * The empty state of a bound component.
 *
 * `h-full` + centring matters more than it sounds: inside a pane the component
 * usually has height 'fill', so an unstyled div pinned the message to the top
 * left of a tall empty box and the screen read as broken rather than as empty.
 * With no height around it (a grid cell) h-full is inert and this looks exactly
 * as it did.
 *
 * @param {{ text?: string | null, icon?: import('react').ComponentType<{ className?: string }> | null, title?: string | null, art?: string | null }} props
 */
interface EmptyTextProps {
    text?: string | null;
    icon?: React.ComponentType<{ className?: string }> | null;
    art?: IllustrationName | null;
    title?: string | null;
}

export function EmptyText({ text, icon: Icon = null, title = null, art = null }: EmptyTextProps) {
    const { t } = useTranslation();
    // The one-line form is UNCHANGED (every existing caller passes only `text`).
    // With an icon, a title or a scene it becomes a composed empty state — the
    // shape the rest of the product uses (shared/EmptyState) — so a component
    // that has nothing to show still looks designed rather than unfinished.
    if (!Icon && !title && !art) {
        return (
            <div
                className="flex h-full min-h-0 items-center justify-center text-sm py-1 text-center text-[var(--text-muted)]"
            >
                {text || t('studio_apps_runtime.ui.nothing_to_show', 'Nothing to show yet.')}
            </div>
        );
    }
    return (
        <div className="flex h-full min-h-0 flex-col items-center justify-center gap-1.5 py-6 text-center">
            {art ? (
                <span className="mb-1 text-[var(--text-tertiary)]">
                    <Illustration name={art} />
                </span>
            ) : Icon ? (
                <span
                    className="inline-flex h-9 w-9 items-center justify-center [background:var(--app-primary-soft)] [color:var(--app-primary)] [border-radius:var(--app-radius)]"
                    aria-hidden="true"
                >
                    <Icon className="w-4 h-4" />
                </span>
            ) : null}
            {title ? (
                <span className="text-sm font-medium text-[var(--text-primary)]">{title}</span>
            ) : null}
            <span className="text-sm max-w-xs text-[var(--text-muted)]">
                {text || t('studio_apps_runtime.ui.nothing_to_show', 'Nothing to show yet.')}
            </span>
        </div>
    );
}

/**
 * Label + control + inline error frame shared by all input components.
 *
 * @param {{ id?: string, label?: import('react').ReactNode, required?: boolean, error?: import('react').ReactNode, children?: import('react').ReactNode }} props
 */
interface FieldProps {
    id?: string;
    label?: React.ReactNode;
    required?: boolean;
    error?: React.ReactNode;
    children?: React.ReactNode;
    /** Component type whose part classes (`bfa-<part>__root|label|error`) the frame carries. */
    part?: string;
    /** Extra classes for the label: the text-knob classes of the input's node (textPartClasses). */
    labelClass?: string;
}

export function Field({ id, label, required, error, children, part, labelClass = '' }: FieldProps) {
    const cls = (name: string, base: string) => (part ? `${base} bfa-${part}__${name}` : base);
    return (
        <div className={cls('root', 'flex flex-col gap-1 text-left')}>
            {label ? (
                <label htmlFor={id} className={cls('label', `text-sm font-medium text-[var(--text-primary)]${labelClass}`)}>
                    {label}
                    {required ? <span aria-hidden="true" className="[color:var(--error)]"> *</span> : null}
                </label>
            ) : null}
            {children}
            {error ? (
                <p id={id ? `${id}-error` : undefined} className={cls('error', 'text-xs [color:var(--error)]!')} role="alert">{error}</p>
            ) : null}
        </div>
    );
}

/*
 * A 1px border-colour change bound to :focus was the whole focus indicator, in
 * a colour the APP AUTHOR picks — so on a pale primary it could be well under
 * the 3:1 SC 1.4.11 asks, and it fired on mouse clicks too. The outline is a
 * real ring, on :focus-visible, in a token that contrasts by construction.
 */
const FOCUS_OUTLINE = 'focus:outline-none focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--text-secondary)]';

export const INPUT_CLASS = `w-full border px-2.5 py-1.5 text-sm ${FOCUS_OUTLINE}`;

/** @param {unknown} [error] */
export function inputStyle(error?: string | boolean | null) {
    return {
        background: 'var(--bg-primary)',
        borderColor: error ? 'var(--error)' : 'var(--border-default)',
        color: 'var(--text-primary)',
        borderRadius: 'var(--app-radius)',
    };
}

// Fields worth showing INSTEAD of an object, in preference order.
const OBJECT_LABEL_KEYS = ['name', 'title', 'label', 'value'];

/**
 * Summarise an array/object/Date. A binding that points at a dataset or
 * records result (rather than at a field on one) resolves to one of these, and
 * raw JSON is never a useful thing to paint at an end user. Nothing here
 * recurses into a nested container — a cyclic value must not hang a render.
 */
function summarize(value: object): string {
    if (Array.isArray(value)) {
        if (value.length === 0) return EM_DASH;
        if (value.length > 1) return `${value.length.toLocaleString()} items`;
        const only = value[0];
        return only == null || typeof only !== 'object' ? displayValue(only) : '1 item';
    }
    if (value instanceof Date) return Number.isNaN(value.getTime()) ? EM_DASH : value.toLocaleDateString();
    for (const key of OBJECT_LABEL_KEYS) {
        const inner = (value as Record<string, unknown>)[key];
        if (inner != null && inner !== '' && typeof inner !== 'object') return displayValue(inner);
    }
    const count = Object.keys(value).length;
    return count ? `${count.toLocaleString()} fields` : EM_DASH;
}

/**
 * Format a leaf value for display; null/undefined render as an em-dash.
 *
 * @param {unknown} [value]
 * @returns {string}
 */
export function displayValue(value: unknown): string {
    if (value == null || value === '') return EM_DASH;
    if (typeof value === 'number') return Number.isFinite(value) ? value.toLocaleString() : EM_DASH;
    if (typeof value === 'boolean') return value ? 'Yes' : 'No';
    if (typeof value === 'object') return summarize(value);
    return String(value);
}

/**
 * Keep the last resolved value on screen while a binding REFETCHES.
 *
 * Changing a filter swaps the data cache key, so every component bound to it
 * goes back to `isLoading` until the new rows land — which blanks the whole
 * screen between responses. Wrapping resolveBinding in this hook shows the
 * previous rows during that window; the loading state only survives until the
 * component has something of its own to show.
 *
 * ── WHY A REF AND NOT STATE ─────────────────────────────────────────────────
 * This remembers across renders, and it is only ever READ on a later render
 * (the one where isLoading flipped true) — never in the pass that writes it. So
 * nothing here needs to schedule a render, which is the one thing state does
 * and a ref does not.
 *
 * It used to be `useState` written during render behind a `last !== value`
 * guard. React's render-phase update path has no Object.is bailout, so that
 * guard had to be exactly right or the component re-rendered until
 * RE_RENDER_LIMIT and threw "Too many re-renders" (React #301) — caught by
 * AppRenderer's per-node boundary as "This component failed". Two ordinary
 * values defeat `!==` forever:
 *   - NaN, because NaN !== NaN. A stat bound to `forms.std.a + forms.std.b`
 *     evaluates `undefined + undefined` → NaN on the first frame, before
 *     AppForm has published its values (it does that in an effect), so EVERY
 *     arithmetic formula on the screen died at once and latched.
 *   - a freshly allocated array/object — `split(…)`, `concat(…)`, `parseJson(…)`
 *     return a new reference every evaluation, so no NaN is needed at all.
 * A ref write cannot schedule a render, so no value shape can loop here again.
 *
 * @param {{ value: unknown, isLoading: boolean, error?: unknown, errorCode?: string | null }} binding a resolveBinding result
 * @returns {{ value: unknown, isLoading: boolean, error: unknown, errorCode: string | null | undefined }}
 */
interface UseStickyBindingArgs {
    value?: unknown;
    isLoading: boolean;
    error?: unknown;
    errorCode?: string | null;
}

export function useStickyBinding({ value, isLoading, error = null, errorCode = null }: UseStickyBindingArgs) {
    // Written during render on purpose: the sticky value has to be readable on
    // the very next render, and an effect would land a frame late — which is
    // exactly the frame that blanks.
    const last = useRef<unknown>(undefined);
    /* eslint-disable react-hooks/refs -- deliberate: see the note above. The
       write records what is ALREADY being returned this pass (it cannot change
       what renders), and the reads only happen on a later pass, when isLoading
       has flipped. Doing this in state or an effect is what caused React #301
       and the one-frame blank respectively. */
    if (!isLoading) {
        last.current = value;
        return { value, isLoading: false, error, errorCode };
    }
    if (last.current === undefined) return { value: undefined, isLoading: true, error, errorCode };
    return { value: last.current, isLoading: false, error, errorCode };
    /* eslint-enable react-hooks/refs */
}

/**
 * A bound component whose fetch FAILED.
 *
 * Every data component read `{ value, isLoading }` and dropped `error`, so a
 * failed query rendered the ordinary empty state: "Nothing here yet." A viewer
 * whose connector is not linked, or whose request 500s, was told their mailbox
 * was empty. This says what happened, and — when the fix is theirs to make —
 * what to do about it.
 *
 * @param {{ error?: unknown, errorCode?: string | null, onRetry?: (() => void) | null }} props
 */
interface ErrorTextProps {
    error?: unknown;
    errorCode?: string | null;
    onRetry?: (() => void) | null;
    /** The retry button's text, when it does something other than try again (clear a search). */
    retryLabel?: string;
}

export function ErrorText({ error, errorCode = null, onRetry = null, retryLabel }: ErrorTextProps) {
    const { t } = useTranslation();
    const needsConnection = errorCode === 'connection_required';
    // A read past the database's time limit: say it was too slow, in the viewer's language,
    // instead of the server's English sentence under "could not be loaded".
    const timedOut = errorCode === 'query_timeout';
    // A read this viewer may not make (a visitor on a public page, a role without read rights):
    // one plain sentence, without the server's English word for the refusal.
    const forbidden = errorCode === 'forbidden';
    return (
        <div
            className="flex h-full min-h-0 flex-col items-center justify-center gap-1.5 py-4 text-center"
            role="alert"
            data-app-error="true"
        >
            <span className="text-sm [color:var(--error)]!">
                {needsConnection
                    ? t('studio_apps_runtime.ui.needs_connection', 'This needs a connection first.')
                    : timedOut
                        ? t('studio_apps_runtime.ui.query_timeout', 'This took too long to load. Narrow the search or the filters, or try again later.')
                        : forbidden
                            ? t('studio_apps_runtime.ui.not_allowed', 'You may not see what belongs here.')
                            : t('studio_apps_runtime.ui.could_not_load', 'This could not be loaded.')}
            </span>
            {error && !timedOut && !forbidden ? (
                <span className="text-xs max-w-xs text-[var(--text-muted)]">{String(error)}</span>
            ) : null}
            {onRetry && !needsConnection ? (
                <button
                    type="button"
                    onClick={onRetry}
                    className={`mt-1 px-2.5 py-1 text-xs border ${FOCUS_OUTLINE} [border-color:var(--border-default)] [color:var(--text-primary)]! [border-radius:var(--app-radius)]`}
                >
                    {retryLabel || t('studio_apps_runtime.ui.try_again', 'Try again')}
                </button>
            ) : null}
        </div>
    );
}

/**
 * What a bound component should render right now: its data, a skeleton, or the
 * failure. Returns null when there is data to draw.
 *
 * THE ORDER IS THE CONTRACT — error, then loading, then empty — and every bound
 * component in `components/` follows it. Most of them inline the three lines
 * rather than calling this, because each varies one term: a grid wants
 * `art="no-results"`, a gallery `art="no-files"`, a badge list one skeleton line
 * and a timeline three. That is not drift; an empty grid and an empty stat
 * should not look alike.
 *
 * So this is the shape to copy, and a drop-in for the plain case. What it is
 * NOT — despite what the comment here used to claim — is the single place the
 * decision is made: it had no callers at all, while asserting that it existed
 * "so the fourteen of them cannot disagree about it again". The guarantee that
 * actually holds is `components/boundErrorState.test.jsx`, which walks every
 * bound component and requires the error state. A test enforces; a comment
 * only hopes.
 *
 * @param {{ error?: unknown, errorCode?: string | null, isLoading?: boolean, value?: unknown, emptyText?: string | null, lines?: number, onRetry?: (() => void) | null }} props
 * @returns {import('react').ReactElement | null}
 */
interface BindingFallbackArgs {
    error?: unknown;
    errorCode?: string | null;
    isLoading?: boolean;
    value?: unknown;
    emptyText?: string | null;
    onRetry?: (() => void) | null;
    lines?: number;
}

function bindingFallback({ error, errorCode, isLoading, value, emptyText, lines = 3, onRetry = null }: BindingFallbackArgs) {
    if (error) return <ErrorText error={error} errorCode={errorCode} onRetry={onRetry} />;
    if (isLoading) return <SkeletonLines lines={lines} />;
    const empty = value == null || (Array.isArray(value) && value.length === 0);
    if (empty) return <EmptyText text={emptyText} />;
    return null;
}
