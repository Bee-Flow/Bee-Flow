/**
 * Steps 2 to 4 of "Add a source". (2) the first page with a profile per column, the columns that
 * identify a row, and what each load does in one sentence; a column renamed because the table keeps
 * its name for itself is said. (3) the raw table: per column whether to keep it, its type, how it
 * writes dates and numbers (asked when the values fit more than one way), and whether it is
 * personal data; deletes, and a schedule except for an uploaded file, which never changes. (4) what
 * a test load found.
 */
import useTranslation from '@/hooks/useTranslation';
import { Checkbox, Select, TextField } from '@/ui/fields';
import { SegmentedControl } from '@/ui/SegmentedControl';
import Labeled from './Labeled';
import PreviewGrid, { profilesOf } from './query/PreviewGrid';
import { dateOrderText, decimalText, personalKindText, strategyNoteText, strategyText, typeText } from './sourcesModel';
import { WIZARD_FIELD_TYPES, needsFormat, polls, setField, toggleField, toggleKey, togglePersonal } from './sourceWizardModel';
import type { Strategy, WizardField, WizardState } from './sourceWizardModel';
import TrialSummary from './TrialSummary';
import type { WizardInspection, WizardTrial } from './useSourceWizard';

type T = ReturnType<typeof useTranslation>['t'];
type Set = (fn: (s: WizardState) => WizardState) => void;

const MUTED = 'text-xs text-[var(--text-tertiary)]';
const NOTE = 'text-xs text-[var(--text-secondary)]';

function KeyPicker({ state: s, set, candidates, t }: { state: WizardState; set: Set; candidates: string[][]; t: T }) {
    const available = new Set(s.fields.map((f) => f.key));
    const suggestions = candidates.filter((key) => key.length && key.every((part) => available.has(part))).slice(0, 3);
    return (
        <fieldset className="studio-key-picker">
            <legend className="mb-1 text-xs font-medium text-[var(--text-primary)]">{t('studio_warehouse.wizard.key', 'Which columns identify a row?')}</legend>
            <p className={NOTE}>{t('studio_workspace.key_note', 'Pick a stable identifier such as an order number. Select multiple columns if only the combination is unique.')}</p>
            {suggestions.length ? <div className="studio-key-suggestions">
                <span>{t('studio_workspace.recommended_keys', 'Suggested from this sample')}</span>
                {suggestions.map((key) => (
                    <button key={key.join('+')} type="button" onClick={() => set((x) => ({ ...x, key: [...key] }))}>
                        {t('studio_workspace.key_recommendation', 'Use {keys}', { keys: key.join(' + ') })}
                    </button>
                ))}
            </div> : null}
            <div className="studio-key-options">{s.fields.map((f) => (
                <label key={f.key} className="flex items-center gap-2 text-xs text-[var(--text-secondary)]">
                    <Checkbox checked={s.key.includes(f.key)} onChange={() => set((x) => toggleKey(x, f.key))} />{f.key}
                </label>
            ))}</div>
        </fieldset>
    );
}

export function PreviewStep({ inspection: insp, state: s, set, t }: { inspection: WizardInspection; state: WizardState; set: Set; t: T }) {
    const strategies = (['full', 'incremental', 'append'] as const).map((id) => ({ id, label: strategyText(id, t) }));
    const unchecked = insp.scanUnavailable?.columns ?? [];
    return (
        <>
            <p className={MUTED}>{t('studio_warehouse.wizard.preview_note_owner', '{n} rows read{more}. Columns with personal data show only their kind and counts.', { n: insp.read, more: insp.more ? t('studio_warehouse.wizard.more', ' (there are more)') : '' })}</p>
            {unchecked.length ? <p className={NOTE} role="status">{t('studio_warehouse.wizard.scan_unavailable_owner', 'The scan for personal data could not run, so these columns could not be checked: {columns}. You see their values; the AI treats them as personal until you say on the next step which ones are not.', { columns: unchecked.join(', ') })}</p> : null}
            {(insp.renamed ?? []).map((r) => <p key={r.from} className={NOTE} role="status">{t('studio_warehouse.wizard.renamed', 'The column "{from}" is kept as "{to}": the table uses "{from}" for itself.', { from: r.from, to: r.to })}</p>)}
            {s.skipped.length ? <p className={NOTE} role="status">{t('studio_warehouse.wizard.skipped', 'These columns cannot be kept under their name and are left out: {columns}.', { columns: s.skipped.join(', ') })}</p> : null}
            <PreviewGrid columns={profilesOf(insp.columns, insp.personalColumns, insp.read, unchecked)} rows={insp.rows} maxRows={20} />
            <KeyPicker state={s} set={set} candidates={insp.keyCandidates} t={t} />
            {s.kind === 'push' ? <VersionChoice state={s} set={set} t={t} /> : (
                <>
                    <SegmentedControl options={strategies} value={s.strategy} label={t('studio_warehouse.wizard.strategy', 'What each load does')} onChange={(strategy: Strategy) => set((x) => ({ ...x, strategy }))} />
                    <p className={MUTED}>{strategyNoteText(s.strategy, t)}</p>
                </>
            )}
            {s.strategy === 'incremental' && <CursorChoice state={s} set={set} candidates={insp.cursorCandidates} t={t} />}
        </>
    );
}

/** Suggestions are a short list. A wide source can have many valid change columns. */
function CursorChoice({ state: s, set, candidates, t }: { state: WizardState; set: Set; candidates: string[]; t: T }) {
    const fields = s.fields.filter((f) => f.include && ['number', 'date', 'datetime', 'text'].includes(f.type));
    const suggested = candidates.filter((key) => fields.some((f) => f.key === key));
    const others = fields.filter((f) => !suggested.includes(f.key));
    const selected = fields.find((f) => f.key === s.cursor);
    return (
        <div className="space-y-2">
            <Labeled label={t('studio_workspace.change_column', 'Change column')}>{(id) => (
                <Select id={id} value={s.cursor} onChange={(e) => { const cursor = e.target.value; set((x) => ({ ...x, cursor })); }}>
                    <option value="">{t('studio_warehouse.wizard.choose', 'Choose…')}</option>
                    {suggested.length > 0 && <optgroup label={t('studio_workspace.recommended_keys', 'Suggested from this sample')}>
                        {suggested.map((key) => <option key={key} value={key}>{key}</option>)}
                    </optgroup>}
                    {others.length > 0 && <optgroup label={t('studio_workspace.other_columns', 'Other columns')}>
                        {others.map((f) => <option key={f.key} value={f.key}>{f.key}</option>)}
                    </optgroup>}
                </Select>
            )}</Labeled>
            <p className={NOTE}>{t('studio_workspace.change_note', 'Use a version number or modification date that increases with every update. Rows with the same value are checked again.')}</p>
            {selected && s.key.includes(selected.key) && <p className={NOTE} role="status">{t('studio_workspace.key_as_change', 'A fixed row ID can miss updates to existing rows. Choose a value that also changes when you edit a row.')}</p>}
            {s.kind === 'database' && (selected?.type === 'datetime' || selected?.type === 'date') && (
                <Labeled label={t('studio_warehouse.db.timezone', 'Time zone of the source, for its change column (empty: UTC)')}>{(id) => (
                    <TextField id={id} value={s.database.timezone} placeholder="Europe/Amsterdam" onChange={(e) => { const timezone = e.target.value; set((x) => ({ ...x, database: { ...x.database, timezone } })); }} />
                )}</Labeled>
            )}
        </div>
    );
}

/** A push source: the column that says which copy of a row is newer. */
function VersionChoice({ state: s, set, t }: { state: WizardState; set: Set; t: T }) {
    return (
        <>
            <Labeled label={t('studio_warehouse.push.version', 'Which column says which copy of a row is newer?')}>{(id) => (
                <Select id={id} value={s.push.versionField} onChange={(e) => { const versionField = e.target.value; set((x) => ({ ...x, push: { ...x.push, versionField } })); }}>
                    <option value="">{t('studio_warehouse.wizard.choose', 'Choose…')}</option>
                    {s.fields.filter((f) => !s.key.includes(f.key)).map((f) => <option key={f.key} value={f.key}>{f.key}</option>)}
                </Select>
            )}</Labeled>
            <p className={MUTED}>{t('studio_warehouse.push.version_note', 'Rows can arrive in any order. A copy of a row only replaces the one in the table when its version is higher, so the newest copy always wins.')}</p>
        </>
    );
}

export function TableStep({ state: s, set, t }: { state: WizardState; set: Set; t: T }) {
    return (
        <>
            <Labeled label={t('studio_warehouse.wizard.table_key', 'Technical name of the table')}>{(id) => <TextField id={id} value={s.tableKey} onChange={(e) => { const tableKey = e.target.value; set((x) => ({ ...x, tableKey })); }} />}</Labeled>
            <p className="text-sm font-semibold">{keptLabel(s, t)}</p>
            <ul className="studio-import-columns" aria-label={t('studio_warehouse.wizard.columns', 'Columns')}>
                {s.fields.map((f) => <ColumnRow key={f.key} field={f} set={set} t={t} />)}
            </ul>
            {s.strategy === 'full' ? (
                <label className="flex items-center gap-2 text-xs text-[var(--text-secondary)]">
                    <Checkbox checked={s.reconcile} onChange={(e) => { const reconcile = e.target.checked; set((x) => ({ ...x, reconcile })); }} />
                    {t('studio_warehouse.wizard.reconcile', 'Mark rows the source no longer has as deleted')}
                </label>
            ) : null}
            {s.kind === 'file' ? <p className={MUTED}>{t('studio_warehouse.wizard.file_no_schedule', 'An uploaded file does not change, so it loads only when you choose. To load new rows, add the new file as a source.')}</p> : null}
            {s.kind === 'push' ? <p className={MUTED}>{t('studio_warehouse.push.no_schedule', 'A source that is sent rows loads them within seconds of their arrival; it has no schedule.')}</p> : null}
            {polls(s) ? <Labeled label={t('studio_warehouse.wizard.schedule', 'Load every … minutes (empty: only when you choose)')}>{(id) => <TextField id={id} value={s.everyMinutes} inputMode="numeric" onChange={(e) => { const everyMinutes = e.target.value.trim(); set((x) => ({ ...x, everyMinutes })); }} />}</Labeled> : null}
            <Labeled label={t('studio_warehouse.wizard.freshness', 'How far behind may the table be? Minutes (empty: no goal)')}>{(id) => <TextField id={id} value={s.freshnessMinutes} inputMode="numeric" onChange={(e) => { const freshnessMinutes = e.target.value.trim(); set((x) => ({ ...x, freshnessMinutes })); }} />}</Labeled>
            <p className={MUTED}>{t('studio_warehouse.wizard.freshness_note', 'You get one message when the table falls behind this goal, and one when it is up to date again.')}</p>
        </>
    );
}

/** One column on step 3: keep it, its type, how it writes dates and numbers, and whether it is personal data. */
function ColumnRow({ field: f, set, t }: { field: WizardField; set: Set; t: T }) {
    return (
        <li className="flex flex-col gap-1 text-xs text-[var(--text-secondary)]">
            <span className="flex items-center gap-2">
                <Checkbox checked={f.include} aria-label={t('studio_warehouse.wizard.keep', 'Keep {key}', { key: f.key })} onChange={() => set((x) => toggleField(x, f.key))} />
                <span className="min-w-0 flex-1 truncate">{f.key}</span>
                <Select value={f.type} aria-label={t('studio_warehouse.wizard.type_of', 'Type of {key}', { key: f.key })} onChange={(e) => { const type = e.target.value; set((x) => setField(x, f.key, { type })); }}>
                    {WIZARD_FIELD_TYPES.map((ty) => <option key={ty} value={ty}>{typeText(ty, t)}</option>)}
                </Select>
                <FormatSelect field={f} set={set} t={t} />
            </span>
            {f.include ? <PersonalMark field={f} set={set} t={t} /> : null}
        </li>
    );
}

function FormatSelect({ field: f, set, t }: { field: WizardField; set: Set; t: T }) {
    const date = f.type === 'date' || f.type === 'datetime';
    if (!date && f.type !== 'number') return null;
    const value = date ? f.format?.date ?? (f.askFormat ? '' : 'ymd') : f.format?.decimal ?? (f.askFormat ? '' : '.');
    const options = date ? ['dmy', 'mdy', 'ymd'].map((o) => [o, dateOrderText(o, t)]) : [',', '.'].map((o) => [o, decimalText(o, t)]);
    const label = date ? t('studio_warehouse.wizard.date_order_of', 'How {key} writes a date', { key: f.key }) : t('studio_warehouse.wizard.decimal_of', 'Decimal sign of {key}', { key: f.key });
    const onChange = (v: string) => set((x) => setField(x, f.key, { format: date ? { date: v as 'dmy' } : { decimal: v as ',' } }));
    return (
        <Select value={value} aria-label={label} aria-invalid={needsFormat(f) || undefined} onChange={(e) => onChange(e.target.value)}>
            {value === '' ? <option value="">{t('studio_warehouse.wizard.choose', 'Choose…')}</option> : null}
            {options.map(([o, text]) => <option key={o} value={o}>{text}</option>)}
        </Select>
    );
}

/** The owner's answer to "is this personal data" for one column; what the scan or the column's name found stays marked. */
function PersonalMark({ field: f, set, t }: { field: WizardField; set: Set; t: T }) {
    const note = f.found && f.personal ? t('studio_warehouse.wizard.personal_found', 'Found: {kind}', { kind: personalKindText(f.personal, t) }) : null;
    return (
        <label className="flex items-center gap-2 pl-6">
            <Checkbox checked={!!f.marked} disabled={!!f.found} onChange={() => set((x) => togglePersonal(x, f.key))} />
            {t('studio_warehouse.wizard.personal_mark', 'Personal data')}
            {note ? <span className="text-[var(--text-tertiary)]">· {note}</span> : null}
        </label>
    );
}

function keptLabel(state: WizardState, t: T) {
    return t('studio_workspace.kept', '{kept} of {total} columns', {
        kept: state.fields.filter((f) => f.include).length, total: state.fields.length,
    });
}

function LoadSummary({ state: s, t }: { state: WizardState; t: T }) {
    const count = s.fields.filter((f) => f.include && f.marked).length;
    const frequency = s.kind === 'push' ? t('studio_workspace.review_sent', 'When rows arrive')
        : polls(s) && s.everyMinutes ? t('studio_workspace.review_every', 'Every {minutes} minutes', { minutes: s.everyMinutes })
            : t('studio_workspace.review_manual', 'On request');
    const changes = s.reconcile ? t('studio_workspace.review_reconcile', 'Mark missing rows as deleted')
        : t('studio_workspace.review_keep', 'Keep missing rows');
    const summary = [
        [t('studio_workspace.review_target', 'Destination'), s.name.trim() ? `${s.name.trim()} · ${s.tableKey}` : s.tableKey],
        [t('studio_workspace.review_key', 'Row identifier'), s.key.join(' + ')],
        [t('studio_warehouse.wizard.columns', 'Columns'), keptLabel(s, t)],
        [t('studio_workspace.review_personal', 'Marked as personal'), count === 1 ? t('studio_workspace.review_1', '1 column') : t('studio_workspace.review_scan', '{count} columns', { count })],
        [t('studio_workspace.review_method', 'Load method'), strategyText(s.strategy, t)],
        [t('studio_workspace.review_frequency', 'Load frequency'), frequency],
        ...(s.strategy === 'full' ? [[t('studio_workspace.review_changes', 'Changes'), changes]] : []),
    ];
    return (
        <dl aria-label={t('studio_workspace.review_load', 'Load settings')} className="studio-load-summary">
            {summary.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
        </dl>
    );
}

export function ReviewStep({ trial, state, t }: { trial: WizardTrial | null; state: WizardState; t: T }) {
    return (
        <>
            <LoadSummary state={state} t={t} />
            {trial ? <TrialSummary trial={trial} where="wizard" /> : <p className={NOTE}>{t('studio_warehouse.push.no_trial', 'A source that is sent rows has no test load. After you add and confirm it, make its address and secret in its settings; the other system sends its rows there.')}</p>}
            <p className={MUTED}>{t('studio_warehouse.wizard.draft_note', 'The source is added as a draft. It loads nothing until you confirm it on the Sources tab.')}</p>
        </>
    );
}
