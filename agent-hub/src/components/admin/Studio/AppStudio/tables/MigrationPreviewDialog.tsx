import { Loader2 } from 'lucide-react';
import { useState } from 'react';
import type { ConversionEntry } from './fieldConversions';
import { LineGroups } from '../tests/GoLiveTab';
import { sayMsg, sayValue } from '../tests/sayMsg';
import type { Msg, MsgValue } from '../tests/sayMsg';
import { fieldTypeWord } from './fieldTypeWords';
import { answersOf } from '../tests/goLiveApi';
import type { GoLiveAnswers, GoLiveLine, GoLivePolicy } from '../tests/goLiveApi';
import type { CodeDiagnostic } from '../code/appCodeApi';
import Modal from '@/components/shared/Modal';
import useTranslation from '@/hooks/useTranslation';
import type { TranslateFn } from '@/hooks/useTranslation';
import { useMayDo } from '../collab/buildRights';

/**
 * A save changed a field's type, and some rows hold values the new type cannot
 * store (a text that is no number, a value that is not one of the choices).
 * The server refused the save and changed nothing. This dialog says how many
 * values, per field, with a few examples, and saves again only when the owner
 * ticks "clear the values that cannot be converted". Cleared values go into a
 * restore point first (`kept` says until when). For a live app the safe route
 * comes first, per field by its name: the live version keeps working meanwhile.
 */
export interface MigrationPreviewDialogProps {
    conversions: ConversionEntry[] | null;
    saving: boolean;
    /** The app's go-live policy: under `off` a save goes live at once. */
    policy?: GoLivePolicy | null;
    /** The tables of the data model, to name a table and a field the way the person named them. */
    tables?: NamedTable[];
    onCancel: () => void;
    onClearAndSave: () => void;
    /** Something of the app is live: a save changes the live version at once. */
    live?: boolean;
    /** Where cleared values go and until when (fieldChangeText keptText). */
    kept?: string;
    /** Opens the safe change of this field instead (SafeFieldChangeWizard). */
    onChangeSafely?: (entry: ConversionEntry) => void;
}

/** What the dialog reads of a table: its id, key and name, and those of its fields. */
interface NamedTable {
    id?: string; key?: string; name?: string;
    fields?: Array<{ id?: string; key?: string; name?: string }>;
}

/** "Customers › E-mail": a field by the names of its table and itself, else by their keys. */
function fieldName(tables: NamedTable[] | undefined, ref: { table?: string; tableId?: string; field?: string; fieldId?: string }): string {
    const table = (tables ?? []).find((x) => (ref.tableId && x.id === ref.tableId) || (ref.table && x.key === ref.table));
    const field = (table?.fields ?? []).find((f) => (ref.fieldId && f.id === ref.fieldId) || (ref.field && f.key === ref.field));
    return `${table?.name || ref.table || ''} › ${field?.name || ref.field || ''}`;
}

function ConversionRow({ entry, tables }: { entry: ConversionEntry; tables?: NamedTable[] }) {
    const { t } = useTranslation();
    const samples = Array.isArray(entry.samples) ? entry.samples : [];
    return (
        <li className="flex flex-col gap-1 py-1">
            <span className="text-[var(--text-primary)]">
                {t('studio_apps_tables.migration.row', '{field}: {n} of {rows} values cannot become {to}', {
                    field: fieldName(tables, entry), n: entry.unconvertible ?? 0, rows: entry.rows ?? '?', to: fieldTypeWord(t, entry.to ?? ''),
                })}
            </span>
            {samples.length ? (
                <span className="text-xs text-[var(--text-tertiary)]">
                    {t('studio_apps_tables.migration.examples', 'For example: {list}', { list: samples.map((s) => `“${s}”`).join(', ') })}
                </span>
            ) : null}
        </li>
    );
}

/**
 * A change in place under the `off` policy (or because the owner chose it over the safe route):
 * the live version gets it the moment the data model is saved (values it clears go into a restore point).
 */
export function InPlaceNotice() {
    const { t } = useTranslation();
    return (
        <p className="rounded-lg border border-[var(--border-default)] px-3 py-2 font-medium text-[var(--text-primary)]" data-testid="in-place-notice">
            {t('studio_tests.inplace_notice', 'Live as soon as you save: the live app gets this change at once.')}
        </p>
    );
}

/** For a live app: the safe route first, a button per field by its name. */
function SafeRouteFirst({ conversions, tables, onChangeSafely }: { conversions: ConversionEntry[]; tables?: NamedTable[]; onChangeSafely?: (entry: ConversionEntry) => void }) {
    const { t } = useTranslation();
    return (
        <div className="flex flex-col gap-2" data-testid="migration-safe-route">
            <p className="text-[var(--text-primary)]">{t('studio_tests.live_convert_safe_first', 'This app is live: a change in place reaches the live version as soon as you save. The safe route keeps it working while a new field is filled.')}</p>
            {onChangeSafely ? (
                <ul className="flex flex-col gap-1">
                    {conversions.filter((c) => c.tableId && c.fieldId).map((c) => (
                        <li key={`${c.tableId}.${c.fieldId}`}>
                            <button type="button" onClick={() => onChangeSafely(c)} className={SECONDARY}>
                                {t('studio_tests.golive_save_change_safely', 'Change {field} safely', { field: fieldName(tables, c) })}
                            </button>
                        </li>
                    ))}
                </ul>
            ) : null}
        </div>
    );
}

export default function MigrationPreviewDialog({ conversions, saving, policy = null, tables, onCancel, onClearAndSave, live = false, kept, onChangeSafely }: MigrationPreviewDialogProps) {
    const { t } = useTranslation();
    // The safe change of a field is the owner's (its routes answer a builder owner_only): a builder is not offered it.
    const safeRoute = useMayDo('data_manage');
    const [clear, setClear] = useState(false);
    const open = !!conversions && conversions.length > 0;
    const close = () => { if (!saving) { setClear(false); onCancel(); } };
    const footer = (
        <div className="flex justify-end gap-2">
            <button type="button" onClick={close} disabled={saving}
                className="rounded-md border px-3 py-1.5 text-sm border-[var(--border-default)] text-[var(--text-secondary)] disabled:opacity-50">
                {t('studio_apps_tables.migration.cancel', 'Back to editing')}
            </button>
            <button type="button" onClick={onClearAndSave} disabled={!clear || saving}
                className="inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-sm bg-[var(--accent-primary)] text-[var(--accent-primary-fg)] disabled:opacity-50">
                {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" /> : null}
                {t('studio_apps_tables.migration.save', 'Save and clear them')}
            </button>
        </div>
    );
    return (
        <Modal open={open} onClose={close} size="md" footer={footer}
            title={t('studio_apps_tables.migration.title', 'Some values cannot be converted')}
            disableBackdropClose={saving} disableEscapeClose={saving}>
            <div className="flex flex-col gap-3 text-sm text-[var(--text-secondary)]">
                <p>{t('studio_apps_tables.migration.what', 'Nothing was saved. These fields hold values their new type cannot store:')}</p>
                {live ? <SafeRouteFirst conversions={conversions || []} tables={tables} onChangeSafely={safeRoute ? onChangeSafely : undefined} /> : null}
                {policy === 'off' ? <InPlaceNotice /> : null}
                <ul className="rounded-lg border border-[var(--border-default)] bg-[var(--bg-secondary)] px-3 py-2" data-testid="migration-conversions">
                    {(conversions || []).map((c) => <ConversionRow key={`${c.tableId ?? c.table}.${c.fieldId ?? c.field}`} entry={c} tables={tables} />)}
                </ul>
                <p>{t('studio_apps_tables.migration.fix', 'Fix those rows first, or clear the values: those cells become empty, every other value is converted.')}{kept ? ` ${kept}` : ''}</p>
                <label className="inline-flex items-center gap-2 cursor-pointer">
                    <input type="checkbox" className="accent-[var(--accent-primary)]" checked={clear} disabled={saving}
                        onChange={(e) => setClear(e.target.checked)} />
                    {t('studio_apps_tables.migration.clear', 'Clear the values that cannot be converted')}
                </label>
            </div>
        </Modal>
    );
}

/**
 * The check of the live app refused a data model save (server: appStudio/goLive/modelGate.mts):
 * the live version reads a field this save removes or retypes, a table, field or role of the last
 * publication is gone, or the save gives more access. Each line asks what it needs: a box to
 * acknowledge it, or the reason a name is gone. Save sends them; under `block` the lines wait for
 * a second person, whom "Ask a second person" asks about this save. A field the live version reads
 * is retired first (the route under the lines).
 */
export interface GoLiveSaveRefusal {
    code: string;
    sentence: string;
    goLive: {
        /** The sentence as a key with values, said in the person's language. */
        sentenceMsg?: Msg;
        lines?: GoLiveLine[];
        missingAcks?: string[];
        missingReasons?: Array<{ kind: string; name: string }>;
        changeRoute?: ChangeRoute[];
    };
    /** The data model the check judged. */
    model?: Record<string, unknown>;
}

/** How a field the live version reads changes: retired first (removed), or through its change route. */
interface ChangeRoute {
    kind: string;
    table: string;
    field: string;
    screens: string[];
    tableId?: string;
    fieldId?: string;
    to?: string;
    /** The field by its names ("Orders › Amount") and the screens and actions that read it, by theirs. */
    fieldName?: string;
    where?: MsgValue;
}

export interface GoLiveSaveDialogProps {
    refusal: GoLiveSaveRefusal | null;
    /** Where values the save takes away go and until when (fieldChangeText keptText). */
    kept?: string;
    /** Opens the safe change of a field the live version reads (SafeFieldChangeWizard). */
    onChangeSafely?: (route: ChangeRoute) => void;
    saving: boolean;
    onCancel: () => void;
    /** Saves again with the acknowledgements and reasons given here. */
    onSave: (answers: GoLiveAnswers) => void;
    /** Under block: asks a second person about these keys of this save. */
    onAskSecondPerson?: (keys: string[]) => void;
    /** The words of the two buttons where the dialog answers no save of the person's own (the owner confirming a builder's change). */
    labels?: { back: string; save: string };
}

const SECONDARY = 'rounded-md border px-3 py-1.5 text-sm border-[var(--border-default)] text-[var(--text-secondary)] disabled:opacity-50';

/** What the refusal lets the person do here, given the answers so far. */
function choicesOf(refusal: GoLiveSaveRefusal | null, acks: Set<string>, reasons: Record<string, string>, canAsk: boolean) {
    const code = refusal?.code;
    const lines = refusal?.goLive.lines ?? [];
    const missingAcks = refusal?.goLive.missingAcks ?? [];
    const reasonKeys = lines.filter((l) => l.need === 'reason').map((l) => l.key);
    return {
        lines,
        missingAcks,
        answerable: code === 'golive.needs_ack' || code === 'golive.needs_reason',
        complete: missingAcks.every((k) => acks.has(k)) && reasonKeys.every((k) => (reasons[k] ?? '').trim() !== ''),
        second: code === 'golive.needs_second_person' && canAsk,
    };
}

interface SaveFooterProps {
    saving: boolean;
    second: boolean;
    answerable: boolean;
    complete: boolean;
    onBack: () => void;
    onAsk: () => void;
    onSave: () => void;
    labels?: { back: string; save: string };
}

function SaveFooter({ saving, second, answerable, complete, onBack, onAsk, onSave, labels }: SaveFooterProps) {
    const { t } = useTranslation();
    return (
        <div className="flex justify-end gap-2">
            <button type="button" onClick={onBack} disabled={saving} className={SECONDARY}>
                {labels?.back ?? t('studio_tests.golive_save_back', 'Back to editing')}
            </button>
            {second ? (
                <button type="button" onClick={onAsk} disabled={saving} className={SECONDARY}>
                    {t('studio_tests.golive_save_ask', 'Ask a second person')}
                </button>
            ) : null}
            {answerable ? (
                <button type="button" onClick={onSave} disabled={!complete || saving}
                    className="inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-sm bg-[var(--accent-primary)] text-[var(--accent-primary-fg)] disabled:opacity-50">
                    {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" /> : null}
                    {labels?.save ?? t('studio_tests.golive_save_save', 'Save')}
                </button>
            ) : null}
        </div>
    );
}

/**
 * What a save does to a field the live version reads. Next to the safe route it is the other way,
 * "in place"; where there is no safe route to take here (the owner deciding about a change that
 * waited for them), it is simply what this save does, with or without a new type.
 */
function changeSentence(t: TranslateFn, route: ChangeRoute, field: string, safeRoute: boolean, kept?: string): string {
    if (!route.to) {
        return safeRoute ? '' : t('studio_tests.live_change_at_once', 'The live version reads {field}: it gets this change as soon as this is saved.', { field });
    }
    const type = fieldTypeWord(t, route.to);
    const said = safeRoute
        ? t('studio_tests.live_convert_in_place', 'Saved in place, {field} becomes {type} in the live version at once.', { field, type })
        : t('studio_tests.live_change_at_once_type', '{field} becomes {type} in the live version as soon as this is saved.', { field, type });
    return kept ? `${said} ${t('studio_tests.live_convert_kept', 'A value that does not fit is cleared.')} ${kept}` : said;
}

/**
 * A field the live version reads: its safe route first, and the one sentence of what a save does
 * (the live version reads the change at once; values that do not fit the new type are kept).
 */
function RouteRow({ route, onChangeSafely, kept }: { route: ChangeRoute; onChangeSafely?: (route: ChangeRoute) => void; kept?: string }) {
    const { t } = useTranslation();
    const field = route.fieldName ?? `${route.table} › ${route.field}`;
    if (route.kind === 'change_field') {
        const safeRoute = !!(onChangeSafely && route.tableId && route.fieldId);
        const sentence = changeSentence(t, route, field, safeRoute, kept);
        return (
            <li className="flex flex-col gap-1">
                {safeRoute ? (
                    <button type="button" onClick={() => onChangeSafely?.(route)} className={`${SECONDARY} self-start`}>
                        {t('studio_tests.golive_save_change_safely', 'Change {field} safely', { field })}
                    </button>
                ) : null}
                {sentence ? <span data-testid="golive-save-converts">{sentence}</span> : null}
            </li>
        );
    }
    const where = route.where !== undefined ? sayValue(t, route.where) : t('studio_golive.where_live', 'the published version');
    return <li>{t('studio_tests.golive_save_route', 'Retire {field} first: take it off {screens}, publish, then remove it.', { field, screens: where })}</li>;
}

/**
 * A line as the dialog shows it under its group's heading: a removed name says only what went, as the
 * heading ("Gone since the last publication") already says the rest. The key stays the line's own.
 */
function lineUnderHeading(line: GoLiveLine): GoLiveLine {
    if (line.code !== 'name_removed' || line.msg?.key !== 'studio_golive.removed_name') return line;
    return { ...line, msg: { key: 'studio_golive.removed_name_line', values: line.msg.values } };
}

export function GoLiveSaveDialog({ refusal, saving, onCancel, onSave, onAskSecondPerson, onChangeSafely, kept, labels }: GoLiveSaveDialogProps) {
    const { t } = useTranslation();
    const safeRoute = useMayDo('data_manage');
    const [acks, setAcks] = useState<Set<string>>(() => new Set());
    const [reasons, setReasons] = useState<Record<string, string>>({});
    const { lines, missingAcks, answerable, complete, second } = choicesOf(refusal, acks, reasons, !!onAskSecondPerson);
    const close = () => { if (!saving) onCancel(); };
    const onAck = (key: string, on: boolean) => setAcks((prev) => {
        const next = new Set(prev);
        if (on) next.add(key); else next.delete(key);
        return next;
    });
    const footer = (
        <SaveFooter saving={saving} second={second} answerable={answerable} complete={complete} onBack={close} labels={labels}
            onAsk={() => onAskSecondPerson?.(missingAcks)} onSave={() => onSave(answersOf(acks, reasons))} />
    );
    return (
        <Modal open={!!refusal} onClose={close} size="md" footer={footer}
            title={t('studio_tests.golive_save_title', 'This change affects the live app')}
            disableBackdropClose={saving} disableEscapeClose={saving}>
            <div className="flex flex-col gap-3 text-sm text-[var(--text-secondary)]" data-testid="golive-save">
                <p className="text-[var(--text-primary)]">{sayMsg(t, refusal?.goLive.sentenceMsg, refusal?.sentence ?? '')}</p>
                <LineGroups lines={lines.map(lineUnderHeading)} acks={acks} reasons={reasons} onAck={onAck}
                    onReason={(key, r) => setReasons((prev) => ({ ...prev, [key]: r }))} />
                {kept && lines.some((l) => l.code === 'name_removed') ? (
                    <p data-testid="golive-save-kept">{`${t('studio_tests.dm_removed_kept', 'A removed field or table keeps its values.')} ${kept}`}</p>
                ) : null}
                <ul className="flex flex-col gap-1">
                    {(refusal?.goLive.changeRoute ?? []).map((r) => <RouteRow key={`${r.kind}.${r.table}.${r.field}`} route={r} onChangeSafely={safeRoute ? onChangeSafely : undefined} kept={kept} />)}
                </ul>
            </div>
        </Modal>
    );
}

export interface CodeCheckDialogProps {
    errors: CodeDiagnostic[] | null;
    saving: boolean;
    onCancel: () => void;
    onSaveAnyway: () => void;
}

/**
 * A save would change the types the app's code was built with, and the code no longer type-checks
 * against them (a used field renamed or removed). Nothing was sent; this says which errors, and
 * saves only when the owner says so. The builder then fixes the code.
 */
export function CodeCheckDialog({ errors, saving, onCancel, onSaveAnyway }: CodeCheckDialogProps) {
    const { t } = useTranslation();
    const open = !!errors && errors.length > 0;
    const close = () => { if (!saving) onCancel(); };
    const footer = (
        <div className="flex justify-end gap-2">
            <button type="button" onClick={close} disabled={saving}
                className="rounded-md border px-3 py-1.5 text-sm border-[var(--border-default)] text-[var(--text-secondary)] disabled:opacity-50">
                {t('studio_apps_tables.migration.cancel', 'Back to editing')}
            </button>
            <button type="button" onClick={onSaveAnyway} disabled={saving}
                className="inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-sm bg-[var(--accent-primary)] text-[var(--accent-primary-fg)] disabled:opacity-50">
                {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" /> : null}
                {t('studio_code.save_anyway', 'Save anyway')}
            </button>
        </div>
    );
    return (
        <Modal open={open} onClose={close} size="md" footer={footer}
            title={t('studio_code.migration_errors', 'This change breaks the code of the app')}
            disableBackdropClose={saving} disableEscapeClose={saving}>
            <div className="flex flex-col gap-3 text-sm text-[var(--text-secondary)]">
                <p>{t('studio_code.migration_errors_hint', 'The code is checked against the new data model. Save anyway and let the builder fix the code, or keep the field.')}</p>
                <ul className="rounded-lg border border-[var(--border-default)] px-3 py-2 font-mono text-xs text-[var(--text-primary)]" data-testid="code-check-errors">
                    {(errors || []).map((d) => <li key={`${d.file}:${d.line}:${d.col}:${d.code}`}>{`${d.file}:${d.line}:${d.col} ${d.code} ${d.message}`}</li>)}
                </ul>
            </div>
        </Modal>
    );
}
