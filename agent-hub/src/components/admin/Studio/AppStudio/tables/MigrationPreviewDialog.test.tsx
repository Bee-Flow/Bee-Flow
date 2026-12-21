import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import MigrationPreviewDialog, { CodeCheckDialog, GoLiveSaveDialog } from './MigrationPreviewDialog';
import { codeApp, inCodeEditor } from '../code/codeEditor.testkit';
import { asBuilder } from '../collab/buildRights.testkit';

/**
 * The dialogs around a data model save: values that cannot be converted, and the check of the live
 * app. Both name a table, a field and the places that read it the way the person named them.
 */

const IN_PLACE = /Live as soon as you save: the live app gets this change at once/;
const TABLES = [{ id: 'tbl_o', key: 'orders', name: 'Deals', fields: [{ id: 'fld_a', key: 'amount', name: 'Amount' }] }];

describe('the dialogs around a save', () => {
    it('shows affected components by name and keeps the original diagnostic available on request', async () => {
        const user = userEvent.setup();
        const onSaveAnyway = vi.fn();
        const definition = codeApp({ codeComponents: { PartA: { visual: true, label: 'Weekly overview' } } });
        const errors = [{ file: 'components/PartA/index.tsx', line: 12, col: 7, code: 'TS2339', message: 'Unknown field' }];
        render(inCodeEditor(<CodeCheckDialog errors={errors} saving={false} onCancel={vi.fn()} onSaveAnyway={onSaveAnyway} />, definition));
        expect(screen.getByText(/Affected components include Weekly overview/)).toBeVisible();
        const detail = screen.getByTestId('code-check-errors');
        expect(detail).not.toBeVisible();
        await user.click(screen.getByText('Technical details'));
        expect(detail).toBeVisible();
        expect(detail).toHaveTextContent('TS2339');
        expect(onSaveAnyway).not.toHaveBeenCalled();
        await user.click(screen.getByRole('button', { name: 'Save anyway' }));
        expect(onSaveAnyway).toHaveBeenCalledTimes(1);
    });

    it('under the off policy the conversion dialog says a save is live at once', () => {
        const conversions = [{ table: 'orders', field: 'amount', unconvertible: 2, rows: 10, to: 'number' }];
        const { rerender } = render(<MigrationPreviewDialog conversions={conversions} saving={false} policy="off" onCancel={() => {}} onClearAndSave={() => {}} />);
        expect(screen.getByText(IN_PLACE)).toBeTruthy();
        rerender(<MigrationPreviewDialog conversions={conversions} saving={false} policy="warn" onCancel={() => {}} onClearAndSave={() => {}} />);
        expect(screen.queryByText(IN_PLACE)).toBeNull();
    });

    it('a value that cannot be converted is named by the table and the field, not their keys', () => {
        const conversions = [{ tableId: 'tbl_o', table: 'orders', fieldId: 'fld_a', field: 'amount', unconvertible: 2, rows: 10, to: 'number' }];
        render(<MigrationPreviewDialog conversions={conversions} tables={TABLES} saving={false} onCancel={() => {}} onClearAndSave={() => {}} />);
        expect(screen.getByText(/^Deals › Amount: 2 of 10 values/)).toBeTruthy();
        expect(screen.queryByText(/orders\.amount/)).toBeNull();
    });

    it('for a live app the safe route comes first, by name, and the dialog says where cleared values go', async () => {
        const onChangeSafely = vi.fn();
        const conversions = [{ tableId: 'tbl_o', table: 'orders', fieldId: 'fld_a', field: 'amount', unconvertible: 2, rows: 10, to: 'number' }];
        render(<MigrationPreviewDialog conversions={conversions} tables={TABLES} saving={false} live kept="They are kept in a restore point until 10 Jan 2027."
            onChangeSafely={onChangeSafely} onCancel={() => {}} onClearAndSave={() => {}} />);
        expect(screen.getByText(/This app is live: a change in place reaches the live version as soon as you save/)).toBeTruthy();
        expect(screen.getByText(/every other value is converted\. They are kept in a restore point until 10 Jan 2027\./)).toBeTruthy();
        await userEvent.click(screen.getByRole('button', { name: 'Change Deals › Amount safely' }));
        expect(onChangeSafely).toHaveBeenCalledWith(expect.objectContaining({ fieldId: 'fld_a', to: 'number' }));
    });

    it('a builder of the app is not offered the safe route: it is the owner\'s', () => {
        const conversions = [{ tableId: 'tbl_o', table: 'orders', fieldId: 'fld_a', field: 'amount', unconvertible: 2, rows: 10, to: 'number' }];
        render(asBuilder(<MigrationPreviewDialog conversions={conversions} tables={TABLES} saving={false} live onChangeSafely={vi.fn()} onCancel={() => {}} onClearAndSave={() => {}} />));
        expect(screen.queryByRole('button', { name: /safely/ })).toBeNull();
    });

    it('a type change of a field the live version reads says, in one sentence, what saving it in place does', () => {
        const refusal = { code: 'golive.needs_ack', sentence: 'The live version reads Deals › Amount.', goLive: {
            changeRoute: [{ kind: 'change_field', table: 'orders', field: 'amount', tableId: 'tbl_o', fieldId: 'fld_a', screens: [], to: 'number', fieldName: 'Deals › Amount' }],
        } };
        render(<GoLiveSaveDialog refusal={refusal} kept="They are kept in a restore point until 10 Jan 2027." saving={false} onCancel={() => {}} onSave={() => {}} onChangeSafely={() => {}} />);
        expect(screen.queryByTestId('golive-save-kept')).toBeNull();
        expect(screen.getByTestId('golive-save-converts').textContent).toBe('Saved in place, Deals › Amount becomes Number in the live version at once. A value that does not fit is cleared. They are kept in a restore point until 10 Jan 2027.');
    });

    it('without a safe change to take here (the owner deciding about a held change), it says what this save does, never "in place" and never nothing', () => {
        const route = { kind: 'change_field', table: 'orders', field: 'amount', tableId: 'tbl_o', fieldId: 'fld_a', screens: [], fieldName: 'Deals › Amount' };
        const refusal = (to?: string) => ({ code: 'golive.needs_ack', sentence: 'The live version reads Deals › Amount.', goLive: { changeRoute: [{ ...route, to }] } });
        const { rerender } = render(<GoLiveSaveDialog refusal={refusal('number')} kept="They are kept in a restore point until 10 Jan 2027." saving={false} onCancel={() => {}} onSave={() => {}} />);
        expect(screen.queryByRole('button', { name: /safely/ })).toBeNull();
        expect(screen.getByTestId('golive-save-converts').textContent).toBe('Deals › Amount becomes Number in the live version as soon as this is saved. A value that does not fit is cleared. They are kept in a restore point until 10 Jan 2027.');
        rerender(<GoLiveSaveDialog refusal={refusal()} saving={false} onCancel={() => {}} onSave={() => {}} />);
        expect(screen.getByTestId('golive-save-converts').textContent).toBe('The live version reads Deals › Amount: it gets this change as soon as this is saved.');
    });

    it('a save that removes a field says its values are kept, and until when', () => {
        const refusal = { code: 'golive.needs_reason', sentence: 'Give a reason.', goLive: {
            lines: [{ key: 'name_removed:field:orders.amount', code: 'name_removed', need: 'reason', text: 'Gone since the last publication: the field “Deals › Amount”.' }],
        } };
        render(<GoLiveSaveDialog refusal={refusal as never} kept="They are kept in a restore point until 10 Jan 2027." saving={false} onCancel={() => {}} onSave={() => {}} />);
        expect(screen.getByTestId('golive-save-kept').textContent).toBe('A removed field or table keeps its values. They are kept in a restore point until 10 Jan 2027.');
    });

    it('a removed name says "Gone since the last publication" once: as the heading, not again in its line', () => {
        const thing = { key: 'studio_golive.thing_field', values: { name: 'Deals › Amount' } };
        const refusal = { code: 'golive.needs_reason', sentence: 'Give a reason.', goLive: {
            lines: [{ key: 'name_removed:field:orders.amount', code: 'name_removed', need: 'reason', text: 'Gone since the last publication: the field “Deals › Amount”.',
                msg: { key: 'studio_golive.removed_name', values: { thing } } }],
        } };
        render(<GoLiveSaveDialog refusal={refusal as never} saving={false} onCancel={() => {}} onSave={() => {}} />);
        const dialog = screen.getByTestId('golive-save').textContent || '';
        expect(dialog.split('Gone since the last publication').length - 1).toBe(1);
        expect(dialog).toContain('Removed: the field “Deals › Amount”.');
    });

    it('a field the check refused to change in place opens the safe change, named as the person knows it', async () => {
        const onChangeSafely = vi.fn();
        const refusal = { code: 'golive.blocked', sentence: 'The live version reads Deals › Amount.', goLive: {
            changeRoute: [{ kind: 'change_field', table: 'orders', field: 'amount', tableId: 'tbl_o', fieldId: 'fld_a', screens: ['scr_crmdeal'], to: 'number', fieldName: 'Deals › Amount' }],
        } };
        render(<GoLiveSaveDialog refusal={refusal} saving={false} onCancel={() => {}} onSave={() => {}} onChangeSafely={onChangeSafely} />);
        await userEvent.click(screen.getByRole('button', { name: 'Change Deals › Amount safely' }));
        expect(onChangeSafely).toHaveBeenCalledWith(expect.objectContaining({ tableId: 'tbl_o', fieldId: 'fld_a' }));
    });

    it('a field to retire says which screens and actions read it by their names, never their ids', () => {
        const refusal = { code: 'golive.blocked', sentence: 'The live version reads Deals › Amount.', goLive: {
            changeRoute: [{
                kind: 'retire_field', table: 'orders', field: 'amount', screens: ['scr_crmdeal'], fieldName: 'Deals › Amount',
                where: ['Pipeline', { key: 'studio_golive.action_unnamed' }],
            }],
        } };
        render(<GoLiveSaveDialog refusal={refusal} saving={false} onCancel={() => {}} onSave={() => {}} />);
        expect(screen.getByText(/Retire Deals › Amount first: take it off Pipeline, an action without a name/)).toBeTruthy();
        expect(screen.queryByText(/scr_crmdeal/)).toBeNull();
    });
});
