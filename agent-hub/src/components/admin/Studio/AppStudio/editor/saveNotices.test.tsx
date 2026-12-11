import { render } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { BlockerList } from './BlockerList';
import { toSaveNotices } from './saveNotices';

// A finding the server words with a key and values (`msg`) is said in the person's language in the
// save list and in the publication's list; its English message and hint are for the AI builder.

const FINDING = {
    code: 'chart.measure_column_unknown', path: 'screens[0].sections[0].children[0].props.series[0].key',
    message: 'The chart reads "change_pct", which its measures binding does not answer: the chart stays empty.',
    hint: 'Its columns: split ordered_on_month (for xKey); measures revenue (for series[].key).',
    msg: { key: 'studio_measures.chart_column_gone', values: { name: 'change_pct', columns: 'ordered_on_month, revenue' } },
};

describe('a finding with a key', () => {
    it('travels with the save notices', () => {
        expect(toSaveNotices({ errors: [FINDING] })[0].msg).toEqual(FINDING.msg);
        expect(toSaveNotices({ errors: [{ ...FINDING, msg: 'not a sentence' }] })[0].msg).toBeUndefined();
    });

    it('is said in words in the publication list, without the builder\'s hint', () => {
        const { container } = render(<BlockerList errors={[FINDING]} warnings={[]} revealTarget={() => null} onReveal={vi.fn()} />);
        expect(container.textContent).toContain('The chart shows "change_pct", which its numbers do not have');
        expect(container.textContent).not.toContain('for xKey');
    });
});
