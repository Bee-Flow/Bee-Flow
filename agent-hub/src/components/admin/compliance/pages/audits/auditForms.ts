import type { AriaAttributes, ButtonHTMLAttributes, ChangeEvent, InputHTMLAttributes, ReactNode, Ref, SelectHTMLAttributes, TextareaHTMLAttributes } from 'react';
import type { LucideIcon } from 'lucide-react';
import { cloneElement, createElement as h, isValidElement, useId } from 'react';
import type { TranslateFn } from '@/hooks/useTranslation';
import type { SideDrawerMode } from '@/components/shared/SideDrawer';
import type { Tone } from '@/components/shared/statusTone';
import { Button } from '@/ui/Button';
import { cx, FOCUS_RING, TEXT_MD, TEXT_SM } from '@/ui/cx';
import { Checkbox, Select as KitSelect, TextField } from '@/ui/fields';
import type { DateLike } from '../../shared/formatDates';
import { formatDay, formatDayTime } from '../../shared/formatDates';
import type { OrgUser } from '../accessAuditLabels';

/**
 * auditForms — the vocabulary and the form atoms the four ISMS-process tabs
 * (audits · reviews · nonconformities · objectives) share, and that the other
 * register pages of the redesign borrow (policies, training, connectors,
 * ROPA, DPIA, settings all draw the same kit inputs).
 *
 * Status tables are `{ tone, key, en }`: the tone is a statusTone pair
 * (border = raw, text = ink — never a fill), the key/en pair is the existing
 * compliance.* label. Read a label through `labelOf(t, table, value)` so an
 * unknown value renders its raw word rather than nothing.
 *
 * This is a `.ts` module (no JSX), so the atoms are written with `createElement`.
 */

/** One row of a status table: the tone (when it has one) and the compliance.* label. */
interface StatusEntry {
    tone?: Tone;
    key: string;
    en: string;
}

/** A status table as `labelOf` / `toneOf` read it: any value may be missing from it. */
export type StatusTable = Readonly<Record<string, Readonly<StatusEntry> | undefined>>;

export interface SelectOption {
    value: string | number;
    label: ReactNode;
}

type UserId = string | number;

export const AUDIT_STATUS = Object.freeze({
    planned: Object.freeze({ tone: 'neutral', key: 'compliance.audit_status_planned', en: 'Planned' }),
    in_progress: Object.freeze({ tone: 'warning', key: 'compliance.audit_status_in_progress', en: 'In progress' }),
    closed: Object.freeze({ tone: 'success', key: 'compliance.audit_status_closed', en: 'Closed' }),
});

export const FINDING_SEVERITY = Object.freeze({
    observation: Object.freeze({ tone: 'neutral', key: 'compliance.audit_sev_observation', en: 'Observation' }),
    minor: Object.freeze({ tone: 'warning', key: 'compliance.audit_sev_minor', en: 'Minor' }),
    major: Object.freeze({ tone: 'error', key: 'compliance.audit_sev_major', en: 'Major' }),
});

export const NC_STATUS = Object.freeze({
    open: Object.freeze({ tone: 'error', key: 'compliance.nc_status_open', en: 'Open' }),
    corrective_action: Object.freeze({ tone: 'warning', key: 'compliance.nc_status_corrective_action', en: 'Corrective action' }),
    effectiveness_review: Object.freeze({ tone: 'neutral', key: 'compliance.nc_status_effectiveness_review', en: 'Effectiveness review' }),
    closed: Object.freeze({ tone: 'success', key: 'compliance.nc_status_closed', en: 'Closed' }),
});

export const NC_SEVERITY = Object.freeze({
    minor: Object.freeze({ tone: 'warning', key: 'compliance.nc_sev_minor', en: 'Minor' }),
    major: Object.freeze({ tone: 'error', key: 'compliance.nc_sev_major', en: 'Major' }),
});

export const NC_SOURCE = Object.freeze({
    internal_audit: Object.freeze({ key: 'compliance.nc_source_internal_audit', en: 'Internal audit' }),
    management_review: Object.freeze({ key: 'compliance.nc_source_management_review', en: 'Management review' }),
    incident: Object.freeze({ key: 'compliance.nc_source_incident', en: 'Incident' }),
    check: Object.freeze({ key: 'compliance.nc_source_check', en: 'Automated check' }),
    manual: Object.freeze({ key: 'compliance.nc_source_manual', en: 'Manual' }),
});

export const OBJ_STATUS = Object.freeze({
    active: Object.freeze({ tone: 'neutral', key: 'compliance.obj_status_active', en: 'Active' }),
    achieved: Object.freeze({ tone: 'success', key: 'compliance.obj_status_achieved', en: 'Achieved' }),
    dropped: Object.freeze({ tone: 'neutral', key: 'compliance.obj_status_dropped', en: 'Dropped' }),
});

/** Label of `value` in a status table — falls back to the raw word, never to nothing. */
export function labelOf(t: TranslateFn, table: StatusTable, value?: string | null): string {
    const entry = value == null ? undefined : table[value];
    if (!entry) return value ? String(value).replace(/_/g, ' ') : '—';
    return t(entry.key, entry.en);
}

export function toneOf(table: StatusTable, value?: string | null, fallback: Tone = 'neutral'): Tone {
    return (value == null ? undefined : table[value])?.tone || fallback;
}

/** Display name of an org user by id — the id itself when the roster does not know them. */
export function userName(orgUsers?: OrgUser[] | null, id?: UserId | null): UserId | null {
    if (!id) return null;
    const u = (Array.isArray(orgUsers) ? orgUsers : []).find(x => String(x.id) === String(id));
    return u ? (u.displayName || u.email || u.id) : id;
}

/**
 * "19 Aug" / "3 Mar 2025" (formatDates.formatDay), '—' for no date. `locale`
 * is the app's language (useTranslation's resolvedLocale), never the
 * browser's: a Dutch screen in an English browser writes "19 aug".
 */
export function fmtDate(value?: unknown, locale?: string): string {
    return formatDay(value, locale) || '—';
}

/** "19 Aug 20:38", 24-hour (formatDates.formatDayTime), '—' for no date. */
export function fmtStamp(value?: DateLike, locale?: string): string {
    return formatDayTime(value, locale) || '—';
}

/** `YYYY-MM-DD` for a date input — '' when there is no date. */
export function dateInputValue(value?: DateLike): string {
    return value ? String(value).slice(0, 10) : '';
}

export function isOverdue(dueAt?: DateLike, { closed = false, now = Date.now() }: { closed?: boolean; now?: number } = {}): boolean {
    if (!dueAt || closed) return false;
    const ms = new Date(dueAt).getTime();
    return !Number.isNaN(ms) && ms < now;
}

/** A user option label: name — e-mail (the roster endpoint decides what it hands out). */
function userOptionLabel(u?: OrgUser | null): string {
    if (!u) return '';
    if (u.displayName) return u.email ? `${u.displayName} — ${u.email}` : u.displayName;
    return u.email || String(u.id);
}

/* ───────────────────────── form atoms ───────────────────────── */

/**
 * The box of a hand-built control (a textarea, a checklist, an input a page
 * writes itself): the kit's field recipe (ui/fields FIELD) without its fixed
 * height, so a textarea grows with its rows and an input stays 36 high.
 */
export const INPUT_CLASS = cx(
    'w-full min-w-0 min-h-[var(--ui-height-control)] rounded-[var(--ui-radius-md)] border border-[var(--ui-border-strong)] bg-[var(--ui-bg-surface)] px-3 py-1.5 text-[var(--ui-text)]',
    'placeholder:text-[var(--ui-text-subtle)] transition-colors duration-[var(--ui-motion-fast)] hover:border-[var(--ui-text-subtle)] disabled:cursor-not-allowed disabled:opacity-50',
    TEXT_MD, FOCUS_RING,
);
/** The label of a form control: 14 px, medium, sentence case. */
export const LABEL_CLASS = cx('font-medium text-[var(--ui-text)]', TEXT_MD);
/** The quiet name of a read-only fact or a group: 13 px, muted. */
const QUIET_LABEL = cx('text-[var(--ui-text-muted)]', TEXT_SM);
/** Helper text under a control. */
const HINT_CLASS = cx('text-[var(--ui-text-muted)]', TEXT_SM);

export interface FieldProps {
    label?: ReactNode;
    hint?: ReactNode;
    children?: ReactNode;
    className?: string;
    testId?: string;
}

/**
 * A labelled control. `hint` is helper text UNDER the control (not part of
 * the label), tied to it with aria-describedby so a screen reader reads it
 * after the label instead of inside it.
 */
export function Field({ label, hint, children, className = '', testId }: FieldProps) {
    const hintId = useId();
    const control = hint && isValidElement<AriaAttributes>(children) ? cloneElement(children, { 'aria-describedby': hintId }) : children;
    return h('div', { className: `flex flex-col gap-1.5 min-w-0 ${className}`, 'data-testid': testId },
        h('label', { className: 'flex flex-col gap-1.5 min-w-0' },
            h('span', { className: LABEL_CLASS }, label),
            control),
        hint ? h('span', { id: hintId, className: HINT_CLASS, 'data-testid': testId ? `${testId}-hint` : undefined }, hint) : null);
}

/** A control that reports its value as a string; the rest passes through to the element. */
type ValueControl<A> = Omit<A, 'value' | 'onChange'> & {
    value?: string | null;
    onChange: (value: string) => void;
};

export type TextInputProps = ValueControl<InputHTMLAttributes<HTMLInputElement>>;

export type TextAreaProps = ValueControl<TextareaHTMLAttributes<HTMLTextAreaElement>>;

export type SelectProps = ValueControl<SelectHTMLAttributes<HTMLSelectElement>> & {
    options: readonly SelectOption[];
};

export function TextInput({ value, onChange, className = '', ...rest }: TextInputProps) {
    return h(TextField, { className: cx('w-full', className), value: value ?? '', onChange: (e: ChangeEvent<HTMLInputElement>) => onChange(e.target.value), ...rest });
}

export function TextArea({ value, onChange, rows = 2, className = '', ...rest }: TextAreaProps) {
    return h('textarea', { className: cx(INPUT_CLASS, 'resize-y', className), rows, value: value ?? '', onChange: (e: ChangeEvent<HTMLTextAreaElement>) => onChange(e.target.value), ...rest });
}

export function DateInput({ value, onChange, className = '', ...rest }: TextInputProps) {
    return h(TextField, { type: 'date', className: cx('w-full', className), value: value ?? '', onChange: (e: ChangeEvent<HTMLInputElement>) => onChange(e.target.value), ...rest });
}

/** The kit's select (its chevron and shape), as wide as its field; `className` goes to the select itself. */
export function Select({ value, onChange, options, className = '', ...rest }: SelectProps) {
    return h(KitSelect, { wrapperClassName: 'w-full', className, value: value ?? '', onChange: (e: ChangeEvent<HTMLSelectElement>) => onChange(e.target.value), ...rest },
        options.map((o: SelectOption) => h('option', { key: String(o.value), value: o.value }, o.label)));
}

export type UserSelectProps = Omit<SelectProps, 'options'> & {
    orgUsers?: OrgUser[] | null;
    noneLabel?: ReactNode;
};

/** Org-user picker; `noneLabel` is the empty option. */
export function UserSelect({ value, onChange, orgUsers, noneLabel, className = '', ...rest }: UserSelectProps) {
    const options: SelectOption[] = [
        { value: '', label: noneLabel },
        ...(Array.isArray(orgUsers) ? orgUsers : []).map((u: OrgUser) => ({ value: u.id, label: userOptionLabel(u) })),
    ];
    return h(Select, { value, onChange, options, className, ...rest });
}

export interface UserChecklistProps {
    value?: UserId[];
    onChange: (ids: UserId[]) => void;
    orgUsers?: OrgUser[] | null;
    testId?: string;
}

/** Checkbox list of org users → array of ids. */
export function UserChecklist({ value = [], onChange, orgUsers, testId }: UserChecklistProps) {
    const list = Array.isArray(orgUsers) ? orgUsers : [];
    const toggle = (id: UserId) => onChange(value.includes(id) ? value.filter((x: UserId) => x !== id) : [...value, id]);
    return h('div', { className: cx(INPUT_CLASS, 'max-h-[160px] overflow-y-auto flex flex-col gap-1.5 py-2'), 'data-testid': testId },
        list.length === 0 ? h('span', { className: 'text-[var(--ui-text-subtle)]' }, '—') : null,
        list.map((u: OrgUser) => h('label', { key: u.id, className: cx('flex items-center gap-2 cursor-pointer text-[var(--ui-text)]', TEXT_MD) },
            h(Checkbox, { checked: value.includes(u.id), onChange: () => toggle(u.id) }),
            h('span', { className: 'truncate' }, u.displayName || u.email || u.id))));
}

export interface ToggleProps {
    checked?: boolean;
    onChange: (checked: boolean) => void;
    label?: ReactNode;
    hint?: ReactNode;
    testId?: string;
    disabled?: boolean;
}

/** A checkbox row with the label beside it (settings toggles, SCC confirmations). */
export function Toggle({ checked, onChange, label, hint, testId, disabled }: ToggleProps) {
    return h('label', { className: cx('flex items-start gap-2.5 cursor-pointer text-[var(--ui-text)]', TEXT_MD), 'data-testid': testId },
        h(Checkbox, { className: 'mt-0.5', checked: !!checked, disabled, onChange: (e: ChangeEvent<HTMLInputElement>) => onChange(e.target.checked) }),
        h('span', { className: 'flex flex-col gap-0.5 min-w-0' },
            h('span', null, label),
            hint ? h('span', { className: HINT_CLASS }, hint) : null));
}

type ActionVariant = 'primary' | 'ghost' | Tone;

export type ActionButtonProps = Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'children' | 'className'> & {
    variant?: ActionVariant;
    icon?: LucideIcon;
    size?: 'sm';
    className?: string;
    children?: ReactNode;
};

/**
 * ActionButton — the kit's Button (ui/Button) under the register pages' old
 * name. `variant`:
 *   'primary'  the dark fill, one per surface
 *   'ghost'    the outline (the default)
 *   a tone     a state transition ("Start audit", "Close", "Raise as NC"):
 *              the outline too: the kit has no coloured button, the word says
 *              what it does and a destructive step confirms in a dialog
 */
export function ActionButton({ variant = 'ghost', icon, children, className = '', size, ...rest }: ActionButtonProps) {
    return h(Button, { variant: variant === 'primary' ? 'primary' : 'secondary', size, icon, className, ...rest }, children);
}

export interface FactProps {
    label?: ReactNode;
    children?: ReactNode;
    testId?: string;
}

/** The quiet "label / value" line the drawers use for a read-only fact. */
export function Fact({ label, children, testId }: FactProps) {
    return h('div', { className: cx('flex items-baseline gap-3', TEXT_MD), 'data-testid': testId },
        h('span', { className: cx(QUIET_LABEL, 'shrink-0 min-w-[112px]') }, label),
        h('span', { className: 'text-[var(--ui-text)] min-w-0 [overflow-wrap:anywhere]' }, children ?? '—'));
}

export interface TextBlockProps {
    children?: ReactNode;
    testId?: string;
}

/** A failed read is its own state, never an empty list. */
export function ReadFailed({ children, testId }: TextBlockProps) {
    return h('div', { className: cx('rounded-[var(--ui-radius-lg)] bg-[var(--ui-bg-subtle)] px-4 py-3 text-[var(--ui-text-muted)]', TEXT_MD), 'data-testid': testId }, children);
}

/** The one-line register intro under the header. */
export function Intro({ children, testId }: TextBlockProps) {
    return h('p', { className: cx('m-0 text-[var(--ui-text-muted)] min-w-0 flex-1', TEXT_MD), 'data-testid': testId }, children);
}

/**
 * The one page frame of the Compliance Center: 16px padding, 24/16px once the
 * page is 1100px wide, 16px between blocks, 14px interface text. Every page
 * uses it, so no two pages sit at different distances from the rail.
 */
export const PAGE_FRAME = 'p-4 @[1100px]/cpage:px-6 @[1100px]/cpage:py-4 flex flex-col gap-4 text-[length:var(--ui-text-md)] leading-[var(--ui-leading-md)]';

export interface RegisterLayoutProps {
    toolbar?: ReactNode;
    children?: ReactNode;
    drawer?: ReactNode;
    isMobile?: boolean;
    drawerMode?: SideDrawerMode;
    frameRef?: Ref<HTMLDivElement>;
    testId?: string;
}

/**
 * RegisterLayout — the redesign's register frame: a toolbar row (intro +
 * filters + the ONE primary action), the table in a scrolling pane, and the
 * SideDrawer. `drawer` is the already-built SideDrawer element (or null).
 *
 * Where the drawer goes is `drawerMode` (useDrawerMode): 'inline' beside the
 * table, 'overlay' over it (rendered outside the row, absolute over the
 * frame, behind SideDrawer's scrim), 'modal' on a phone. `frameRef` is the
 * ref useDrawerMode returns: it sits on the row that holds table and drawer,
 * the width the decision is about. Without `drawerMode` the old rule holds:
 * modal on a phone, inline otherwise.
 */
export function RegisterLayout({ toolbar, children, drawer, isMobile = false, drawerMode = undefined, frameRef = undefined, testId }: RegisterLayoutProps) {
    const mode = drawerMode ?? (isMobile ? 'modal' : 'inline');
    const beside = mode === 'inline';
    return h('div', { className: `relative h-full min-h-0 ${PAGE_FRAME}`, 'data-testid': testId, 'data-drawer-mode': drawer ? mode : undefined },
        toolbar ? h('div', { className: 'flex flex-wrap items-center gap-2' }, toolbar) : null,
        h('div', { ref: frameRef, className: 'flex-1 min-h-0 flex gap-4 items-start' },
            h('div', { className: 'flex-1 min-w-0 min-h-0 overflow-y-auto flex flex-col gap-4' }, children),
            beside ? drawer : null),
        beside ? null : drawer);
}
