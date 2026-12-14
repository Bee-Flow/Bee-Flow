import { describe, expect, it } from 'vitest';
import { WIZARD_FIELD_TYPES, chooseSource, connectionOf, fileFormatOf, initialWizard, setField, sourceArgs, stepProblems, tableKeyOf, toggleField, togglePersonal, trialProblems, withInspection } from './sourceWizardModel';
import { INSPECTION } from './warehouse.testkit';

describe('sourceWizardModel', () => {
    it('switching origins drops versioning, keys and destructive load settings', () => {
        const initial = initialWizard();
        const state = chooseSource({
            ...initial, strategy: 'push', kind: 'push', key: ['event_id'], reconcile: true, everyMinutes: '5',
        }, 'database');
        expect(state).toMatchObject({ kind: 'database', strategy: 'full', key: [], reconcile: false, everyMinutes: '' });
    });

    it('a table key from a name ends in _raw and starts with a letter', () => {
        expect(tableKeyOf('Orders 2026')).toBe('orders_2026_raw');
        expect(tableKeyOf('2026 orders')).toBe('src_2026_orders_raw');
        expect(tableKeyOf('contacts_raw')).toBe('contacts_raw');
    });

    it('checks the same length and characters for inspected columns and the destination table', () => {
        const key = 'a' + '9_'.repeat(31);
        const invalid = ['', '_name', '0name', 'bad key', 'naïve', 'Upper', 'a.', 'a\n', key + '0', 'a'.repeat(100_000)];
        const columns = [key, ...invalid].map((name) => ({ ...INSPECTION.columns[0], key: name }));
        const state = withInspection(initialWizard(), columns, [invalid, [key]]);
        expect(state.fields.map((field) => field.key)).toEqual([key]);
        expect(state.skipped).toEqual(invalid);
        expect(state.key).toEqual([key]);
        expect(stepProblems({ ...state, tableKey: key }, 3)).not.toContain('table_key');
        for (const tableKey of invalid) expect(stepProblems({ ...state, tableKey }, 3)).toContain('table_key');
    });

    it('the first step needs an https address, an integration and tool, or a stored file', () => {
        const s = initialWizard();
        expect(stepProblems(s, 1)).toEqual(['url']);
        expect(stepProblems({ ...s, rest: { ...s.rest, url: 'https://x.test' } }, 1)).toEqual([]);
        expect(stepProblems({ ...s, kind: 'integration_tool' }, 1)).toEqual(['integration']);
        expect(stepProblems({ ...s, kind: 'file' }, 1)).toEqual(['file']);
        expect(connectionOf({ ...s, kind: 'file', file: { ...s.file, attachmentId: 'att_1', fileName: 'a.csv' } })).toEqual({ attachmentId: 'att_1', fileName: 'a.csv', format: 'csv', headerRow: 1, skipRows: 0 });
    });

    it('an inspection proposes the fields and the first key candidate; dropping the key column asks for a key again', () => {
        const s = withInspection({ ...initialWizard(), name: 'Orders' }, INSPECTION.columns, INSPECTION.keyCandidates);
        expect(s.key).toEqual(['order_id']);
        expect(s.tableKey).toBe('orders_raw');
        expect(s.fields.find((f) => f.key === 'email')?.personal).toBe('email');
        expect(stepProblems(s, 3)).toEqual([]);
        expect(stepProblems(toggleField(s, 'order_id'), 3)).toEqual(['key']);
        expect(stepProblems({ ...s, strategy: 'incremental' }, 3)).toEqual(['cursor']);
    });

    it('step 2, where the identifying columns and the change column are chosen, holds Next until they are', () => {
        const s = withInspection({ ...initialWizard(), name: 'Orders' }, INSPECTION.columns, INSPECTION.keyCandidates);
        expect(stepProblems(s, 2)).toEqual([]);
        expect(stepProblems({ ...s, key: [] }, 2)).toEqual(['key']);
        expect(stepProblems({ ...s, strategy: 'incremental', cursor: '' }, 2)).toEqual(['cursor']);
    });

    it('the arguments are app_upsert_source\'s: the connection while inspecting, the table and load after', () => {
        const s = { ...withInspection({ ...initialWizard(), name: 'Orders', rest: { url: 'https://x.test', rowsPath: '', credentialProvider: 'example_crm' } }, INSPECTION.columns, INSPECTION.keyCandidates), strategy: 'incremental' as const, cursor: 'updated_at' };
        expect(sourceArgs(s, false)).toEqual({ kind: 'rest', name: 'Orders', connection: { url: 'https://x.test', credentialProvider: 'example_crm' } });
        const whole = sourceArgs(s, true);
        expect(whole.table).toEqual({ key: 'orders_raw', name: 'Orders', fields: [{ key: 'order_id', type: 'text' }, { key: 'email', type: 'text' }, { key: 'updated_at', type: 'datetime' }], subjectFields: ['email'] });
        // The server's cursor is { field, kind }: a bare field name is refused there.
        expect(whole.load).toEqual({ strategy: 'incremental', key: ['order_id'], cursor: { field: 'updated_at', kind: 'timestamp' } });
    });

    it('offers the server\'s raw field types: a yes/no column is "bool"', () => {
        expect(WIZARD_FIELD_TYPES).toContain('bool');
        expect(WIZARD_FIELD_TYPES).not.toContain('boolean');
        const s = withInspection(initialWizard(), [{ key: 'paid', type: 'bool', filled: 1, distinct: 1, keyCandidate: false, cursorCandidate: false }], []);
        expect(s.fields).toEqual([{ key: 'paid', type: 'bool', include: true }]);
    });

    it('a key candidate counts only when all its columns are fields; a column it cannot keep is listed as skipped', () => {
        const columns = [
            { key: 'order_id', type: 'text', filled: 1, distinct: 1, keyCandidate: true, cursorCandidate: false },
            { key: 'Bad Name', type: 'text', filled: 1, distinct: 1, keyCandidate: true, cursorCandidate: false },
        ];
        const s = withInspection(initialWizard(), columns, [['Bad Name'], ['order_id']]);
        expect(s.key).toEqual(['order_id']);
        expect(s.skipped).toEqual(['Bad Name']);
    });

    it('a file\'s format follows its name, .xls included, and a sheet goes along by number or name', () => {
        expect(fileFormatOf('a.XLS')).toBe('xls');
        expect(fileFormatOf('b.ods')).toBe('ods');
        expect(fileFormatOf('c.txt')).toBeNull();
        const s = initialWizard();
        const file = { ...s.file, attachmentId: 'att_1', fileName: 'a.xlsx', format: 'xlsx' as const, skipRows: 2 };
        expect(connectionOf({ ...s, kind: 'file', file: { ...file, sheet: '2' } })).toEqual({ attachmentId: 'att_1', fileName: 'a.xlsx', format: 'xlsx', headerRow: 1, skipRows: 2, sheet: 2 });
        expect(connectionOf({ ...s, kind: 'file', file: { ...file, sheet: 'Orders' } })).toMatchObject({ sheet: 'Orders' });
    });

    it('pages, deletes and a schedule go into the load; the paged address declares its placeholder', () => {
        const base = withInspection({ ...initialWizard(), name: 'Orders', rest: { url: 'https://x.test/o?page={page}', rowsPath: '', credentialProvider: '' } }, INSPECTION.columns, INSPECTION.keyCandidates);
        const s = { ...base, paging: { kind: 'page' as const, param: 'page', path: '', pageSize: '100' }, reconcile: true, everyMinutes: '60' };
        expect(connectionOf(s)).toEqual({ url: 'https://x.test/o?page={page}', params: [{ key: 'page' }] });
        expect(sourceArgs(s, false).load).toEqual({ strategy: 'full', key: [], paging: { kind: 'page', param: 'page', pageSize: 100 } });
        expect(sourceArgs(s, true).load).toEqual({ strategy: 'full', key: ['order_id'], paging: { kind: 'page', param: 'page', pageSize: 100 }, deletes: 'reconcile', schedule: { everyMinutes: 60 } });
        expect(sourceArgs({ ...s, strategy: 'append' }, true).load?.deletes).toBeUndefined();
        expect(stepProblems({ ...s, paging: { ...s.paging, param: '' } }, 1)).toEqual(['paging']);
        expect(stepProblems({ ...s, everyMinutes: '0' }, 3)).toEqual(['schedule']);
    });

    it('a Dutch file: dates day first and amounts with a decimal comma go into the load; an ambiguous date waits for the owner', () => {
        const columns = [
            { key: 'order', type: 'text', filled: 2, distinct: 2, keyCandidate: true, cursorCandidate: false },
            { key: 'datum', type: 'date', filled: 2, distinct: 2, keyCandidate: false, cursorCandidate: false, format: {}, formatAmbiguous: true },
            { key: 'bedrag', type: 'number', filled: 2, distinct: 2, keyCandidate: false, cursorCandidate: false, format: { decimal: ',' as const } },
        ];
        const file = { ...initialWizard().file, attachmentId: 'att_1', fileName: 'orders.csv' };
        const s = { ...withInspection({ ...initialWizard(), kind: 'file' as const, name: 'Orders', file }, columns, [['order']]), everyMinutes: '60' };
        expect(stepProblems(s, 3)).toEqual(['format']);
        const chosen = setField(s, 'datum', { format: { date: 'dmy' } });
        expect(stepProblems(chosen, 3)).toEqual([]);
        // An uploaded file never changes: no schedule, though one was typed.
        expect(sourceArgs(chosen, true).load).toEqual({ strategy: 'full', key: ['order'], formats: { datum: { date: 'dmy' }, bedrag: { decimal: ',' } } });
        expect(sourceArgs(setField(chosen, 'bedrag', { type: 'text' }), true).load?.formats).toEqual({ datum: { date: 'dmy' } });
    });

    it('one answer to "is this personal data": every marked column is a subject field; what the scan could not check can be unmarked', () => {
        const unchecked = INSPECTION.columns.map((c) => (c.key === 'order_id' ? { ...c, personal: 'personal' } : c));
        const s = withInspection({ ...initialWizard(), name: 'Orders' }, unchecked, INSPECTION.keyCandidates, ['order_id']);
        expect(sourceArgs(s, true).table?.subjectFields).toEqual(['order_id', 'email']);
        const unmarked = togglePersonal(togglePersonal(s, 'order_id'), 'email');
        // A column the scan found stays marked.
        expect(sourceArgs(unmarked, true).table?.subjectFields).toEqual(['email']);
    });

    it('a test load where no row would load holds "Add source"', () => {
        expect(trialProblems({ trial: { read: 50, more: false, rows: 0, rejected: 50, rejects: [], missingKey: [] } })).toEqual(['nothing_loads']);
        expect(trialProblems({ trial: { read: 50, more: false, rows: 1, rejected: 49, rejects: [], missingKey: [] } })).toEqual([]);
        expect(trialProblems({ trial: { read: 0, more: false, rows: 0, rejected: 0, rejects: [], missingKey: [] } })).toEqual([]);
    });
});
