// The settings-list pattern of the admin screens, in the member kit's dialect:
// one bordered surface (the card radius, a 1 px border) with a row per setting
// (label and a one-line hint on the left, the control on the right), 1 px
// dividers between rows, and an inset area on the subtle fill under a row for
// the settings that most people never touch.

import type { ReactNode } from 'react';
import { FOCUS_RING, TEXT_MD, TEXT_SM, TEXT_XS } from '@/ui/cx';
import { INPUT, SECONDARY_BTN } from './adminUi';

/** A field inside a row or an expanded area: the kit FIELD shape (36 high, 14 px), as adminUi INPUT. */
export const FIELD_INPUT = INPUT;

/** The primary action of a group (Save ...): ui/Button primary at the control height (36). */
export const SAVE_BUTTON = `inline-flex min-h-[var(--ui-height-control)] shrink-0 items-center justify-center gap-2 rounded-[var(--ui-radius-md)] px-4 py-1.5 font-medium transition-colors bg-[var(--ui-primary)] text-[var(--ui-on-primary)] hover:not-disabled:bg-[color-mix(in_srgb,var(--ui-primary)_86%,var(--ui-bg-surface))] disabled:opacity-50 disabled:cursor-not-allowed ${TEXT_MD} ${FOCUS_RING}`;

/** A quiet button for a row (Apply, Add ...): ui/Button secondary at the small size, as adminUi SECONDARY_BTN. */
export const QUIET_BUTTON = SECONDARY_BTN;

const LABEL_TEXT = `font-medium text-[var(--ui-text)] ${TEXT_MD}`;
const HINT_TEXT = `m-0 mt-0.5 text-[var(--ui-text-muted)] ${TEXT_SM}`;

interface SettingsGroupProps {
    title: ReactNode;
    description?: ReactNode;
    /** Right of the title: a button or a link. */
    actions?: ReactNode;
    children: ReactNode;
    className?: string;
}

/** A titled block of settings: header, then whatever the section puts below it (a SettingsList, a footer). As wide as the settings page (960). */
export function SettingsGroup({ title, description, actions, children, className = '' }: SettingsGroupProps) {
    return (
        <section className={`flex max-w-[960px] flex-col gap-3 ${className}`}>
            <header className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                    <h3 className="m-0 text-[length:var(--ui-text-lg)] font-semibold leading-[var(--ui-leading-lg)] text-[var(--ui-text)]">{title}</h3>
                    {description ? <p className={HINT_TEXT}>{description}</p> : null}
                </div>
                {actions ? <div className="shrink-0">{actions}</div> : null}
            </header>
            {children}
        </section>
    );
}

/** The one bordered surface the rows sit in. */
export function SettingsList({ children, className = '' }: { children: ReactNode; className?: string }) {
    return (
        <div className={`divide-y divide-[var(--ui-border)] rounded-[var(--ui-radius-lg)] border border-[var(--ui-border)] bg-[var(--ui-bg-surface)] ${className}`}>
            {children}
        </div>
    );
}

interface SettingRowProps {
    label: ReactNode;
    hint?: ReactNode;
    /** Small leading icon or glyph. */
    icon?: ReactNode;
    /** The control, right-aligned on wide screens, below the label on narrow ones. */
    children?: ReactNode;
    /** Inset area under the row (advanced fields). */
    expanded?: ReactNode;
    /** Make the label a form label for the control with this id. */
    htmlFor?: string;
    /** Replaces the icon, label and hint block (for a row whose label is itself editable). */
    lead?: ReactNode;
    /** A small control (a switch, a status) that stays beside the label at every width instead of wrapping under it. */
    inline?: boolean;
}

// The row measures its OWN width (a named @container), not the viewport: in a
// narrow pane (the detail column of a list + detail section) the 22rem control
// column would squeeze the label and hint into a sliver, so below 40rem the
// row stacks the control under the label wherever it sits.
const ROW_SPLIT = 'flex flex-col gap-2 px-4 py-3.5 @[40rem]/srow:grid @[40rem]/srow:grid-cols-[minmax(0,1fr)_minmax(0,22rem)] @[40rem]/srow:items-center @[40rem]/srow:gap-4';
const ROW_INLINE = 'flex items-center justify-between gap-4 px-4 py-3.5';

export function SettingRow({ label, hint, icon, children, expanded, htmlFor, lead, inline = false }: SettingRowProps) {
    return (
        <div className="@container/srow">
            <div className={inline ? ROW_INLINE : ROW_SPLIT}>
                {lead ? <div className="min-w-0">{lead}</div> : <div className="flex min-w-0 items-start gap-2.5">
                    {icon ? <span className="mt-0.5 flex size-4 shrink-0 items-center justify-center text-[var(--ui-text-muted)]" aria-hidden="true">{icon}</span> : null}
                    <div className="min-w-0">
                        {htmlFor
                            ? <label htmlFor={htmlFor} className={LABEL_TEXT}>{label}</label>
                            : <h4 className={`m-0 ${LABEL_TEXT}`}>{label}</h4>}
                        {hint ? <p className={HINT_TEXT}>{hint}</p> : null}
                    </div>
                </div>}
                {children ? <div className={inline ? 'shrink-0' : 'min-w-0'}>{children}</div> : null}
            </div>
            {expanded ? <div className="bg-[var(--ui-bg-subtle)] px-4 py-3.5">{expanded}</div> : null}
        </div>
    );
}

/** Two or three columns of compact fields for the expanded area of a row. */
export function FieldGrid({ children }: { children: ReactNode }) {
    return <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">{children}</div>;
}

interface FieldProps {
    label: ReactNode;
    hint?: ReactNode;
    htmlFor?: string;
    children: ReactNode;
}

/** A compact label-over-control field with a small hint. */
export function Field({ label, hint, htmlFor, children }: FieldProps) {
    return (
        <div className="min-w-0">
            <label htmlFor={htmlFor} className={`mb-1 block font-medium text-[var(--ui-text)] ${TEXT_SM}`}>{label}</label>
            {children}
            {hint ? <p className={`m-0 mt-1 text-[var(--ui-text-subtle)] ${TEXT_XS}`}>{hint}</p> : null}
        </div>
    );
}

/** A slim inline hint with an optional action button, no box. */
export function InlineHint({ children, action }: { children: ReactNode; action?: ReactNode }) {
    return (
        <div className={`flex items-center gap-3 text-[var(--ui-text-muted)] ${TEXT_SM}`}>
            <p className="m-0 min-w-0 flex-1">{children}</p>
            {action}
        </div>
    );
}

interface SettingBlockProps {
    label: ReactNode;
    hint?: ReactNode;
    htmlFor?: string;
    children: ReactNode;
}

/** A setting whose control needs the full width (a text area, a row of option cards). */
export function SettingBlock({ label, hint, htmlFor, children }: SettingBlockProps) {
    return (
        <div className="flex flex-col gap-2 px-4 py-3.5">
            <div>
                {htmlFor
                    ? <label htmlFor={htmlFor} className={LABEL_TEXT}>{label}</label>
                    : <h4 className={`m-0 ${LABEL_TEXT}`}>{label}</h4>}
                {hint ? <p className={HINT_TEXT}>{hint}</p> : null}
            </div>
            {children}
        </div>
    );
}

/**
 * One choice out of several, as a card: the radio-card look of a provider or
 * method picker, drawn as ui/Card draws a chosen card: selected is the ink
 * border and an ink dot, never a status colour and never a shadow.
 * The caller's grid is the group; give it role="radiogroup" and a name.
 */
export function OptionCard({ selected, onClick, title, description }: { selected: boolean; onClick: () => void; title: ReactNode; description?: ReactNode }) {
    return (
        <button
            type="button"
            role="radio"
            onClick={onClick}
            aria-checked={selected}
            className={`rounded-[var(--ui-radius-lg)] border bg-[var(--ui-bg-surface)] p-4 text-left transition-colors ${FOCUS_RING} ${selected
                ? 'border-[var(--ui-text)]'
                : 'border-[var(--ui-border)] hover:border-[var(--ui-border-strong)]'}`}
        >
            <span className={`flex items-center gap-2 ${LABEL_TEXT}`}>
                <span aria-hidden="true" className={`flex size-4 shrink-0 items-center justify-center rounded-full border-[1.5px] ${selected ? 'border-[var(--ui-text)]' : 'border-[var(--ui-border-strong)]'}`}>
                    {selected && <span className="size-2 rounded-full bg-[var(--ui-text)]" />}
                </span>
                {title}
            </span>
            {description ? <span className={`mt-1 block text-[var(--ui-text-muted)] ${TEXT_SM}`}>{description}</span> : null}
        </button>
    );
}
