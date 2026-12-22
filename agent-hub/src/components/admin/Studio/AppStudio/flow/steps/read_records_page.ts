import { ListFilter } from 'lucide-react';
import type { StepKindModule } from '../stepKinds';

const NS = 'studio_apps_step_page';

const entry: StepKindModule = {
    kind: 'read_records_page',
    meta: {
        label: 'Read a page of records', labelKey: `${NS}.label`, group: 'Data', icon: ListFilter,
        blurb: 'Read up to 200 records at a time and continue from the last record.',
        blurbKey: `${NS}.blurb`,
        server: true,
    },
    newStep: () => ({ kind: 'read_records_page', source: { kind: 'records', tableId: '', limit: 100 }, resultVar: 'page' }),
    phrase: { texts: { read_records_page: 'reads a page of records' } },
    fields: {
        source: { hint: [`${NS}.source`, 'Choose an app table and any filters. Records are ordered by ID.'] },
        cursor: {
            label: [`${NS}.cursor`, 'Continue from'],
            hint: [`${NS}.cursor_hint`, 'Leave empty for the first page. For the next page, use the previous nextCursor.'],
        },
        resultVar: { hint: [`${NS}.result`, 'Process the records, then check hasMore before requesting the next page.'] },
    },
};

export default entry;
