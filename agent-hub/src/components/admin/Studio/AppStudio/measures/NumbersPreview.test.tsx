import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import NumbersPreview from './NumbersPreview';
import { answeredFromOf } from './measurePreview';

// The numbers of a measure say when a summary table answered them in place of the measure's table.

describe('NumbersPreview: the table that answered', () => {
    it('reads the summary that answered a read of the data batch, and nothing when the table did', () => {
        const data = { rows: [], answeredFrom: { tableId: 'tbl_sum001', name: 'Sales · month × Region', level: 'month', by: [{ key: 'region', name: 'Region' }] } };
        expect(answeredFromOf(data)).toEqual({ tableId: 'tbl_sum001', name: 'Sales · month × Region', level: 'month', by: ['Region'] });
        expect(answeredFromOf({ rows: [] })).toBeNull();
    });

    it('says which summary answered under the numbers', () => {
        const preview = { rows: [{ period: null, value: 120, kind: 'total' as const }], percent: false, answeredFrom: { tableId: 'tbl_sum001', name: 'Sales · month', level: 'month', by: [] } };
        render(<NumbersPreview preview={preview} loading={false} error={null} />);
        expect(screen.getByTestId('answered-from')).toHaveTextContent('Answered from a summary by month (Sales · month): the same numbers, read faster.');
    });

    it('says nothing about a summary when the measure\'s own table answered', () => {
        render(<NumbersPreview preview={{ rows: [{ period: null, value: 120, kind: 'total' }], percent: false }} loading={false} error={null} />);
        expect(screen.queryByTestId('answered-from')).toBeNull();
    });
});
