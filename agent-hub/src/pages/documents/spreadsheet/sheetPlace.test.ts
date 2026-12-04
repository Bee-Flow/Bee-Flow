// @vitest-environment node
import { afterEach, describe, expect, it } from 'vitest';
import { clearSheetPlace, publishSheetPlace, sheetPlaceOf } from './sheetPlace';

describe('sheetPlace', () => {
    afterEach(() => clearSheetPlace('d1'));

    it('holds the tab and selection of the sheet open beside the chat, per document', () => {
        expect(sheetPlaceOf('d1')).toBeNull();
        publishSheetPlace('d1', { tab: 't2', selection: 'B2:B40', selectionKind: 'range' });
        expect(sheetPlaceOf('d1')).toEqual({ tab: 't2', selection: 'B2:B40', selectionKind: 'range' });
        expect(sheetPlaceOf('d2')).toBeNull();
    });

    it('forgets a sheet once it is closed', () => {
        publishSheetPlace('d1', { tab: 't1', selection: 'A1', selectionKind: 'cell' });
        clearSheetPlace('d1');
        expect(sheetPlaceOf('d1')).toBeNull();
    });
});
