/**
 * The Bee Flow catalogue's extra components (./figures.tsx, ./table.tsx, ./chart.tsx, ./timeline.tsx, the Text type
 * scale in ./display.tsx), each drawn from a surface the way the chat draws it, plus the compositions the widget
 * tools build from them.
 */
import { act, cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { API_BASE } from '@/utils/helpers';
import { AnswerA2ui } from './MessageA2ui';

// The Bee Flow catalogue (the core's BEEFLOW_CATALOG_ID); the renderer draws by component name, whatever the catalogue.
const BEEFLOW_CATALOG = 'https://beeflow.nl/a2ui/catalogs/beeflow/v1';

let surfaceCount = 0;

/** Draw one surface whose root Card holds `components` under a Column; `data` is its data model. */
function showSurface(components: Array<Record<string, unknown>>, data?: Record<string, unknown>) {
    surfaceCount += 1;
    const surfaceId = `s${surfaceCount}`;
    const ids = components.filter(c => !c.nested).map(c => c.id);
    const list = components.map(({ nested: _nested, ...c }) => c);
    const a2ui = [
        { version: '1.0', createSurface: { surfaceId, catalogId: BEEFLOW_CATALOG } },
        {
            version: '1.0', updateComponents: {
                surfaceId,
                components: [{ id: 'root', component: 'Card', child: 'body' }, { id: 'body', component: 'Column', children: ids }, ...list],
            },
        },
        ...(data ? [{ version: '1.0', updateDataModel: { surfaceId, path: '/', value: data } }] : []),
    ];
    const msg = { id: `m${surfaceCount}`, role: 'assistant', content: '', a2ui };
    render(<AnswerA2ui msg={msg} allMessages={[msg]} onReply={null} />);
    return screen.getByTestId('a2ui-surface');
}

const marks = (root: HTMLElement, kind: string) => root.querySelectorAll(`[data-mark="${kind}"]`);

/** An image that could not load, as the browser reports it. */
function failToLoad(img: Element) {
    act(() => {
        img.dispatchEvent(new Event('error'));
    });
}

describe('Text type scale', () => {
    it('draws display, headings and label as plain text in their own size; headings are headings', () => {
        const surface = showSurface([
            { id: 'd', component: 'Text', text: '21°', variant: 'display' },
            { id: 'h1', component: 'Text', text: '# Quarter in review', variant: 'h1' },
            { id: 'h2', component: 'Text', text: 'Revenue', variant: 'h2' },
            { id: 'h3', component: 'Text', text: 'By region', variant: 'h3' },
            { id: 'l', component: 'Text', text: 'Updated 10:00', variant: 'label' },
        ]);
        expect(within(surface).getByRole('heading', { level: 2, name: 'Quarter in review' })).toBeInTheDocument();
        expect(within(surface).getByRole('heading', { level: 3, name: 'Revenue' })).toBeInTheDocument();
        expect(within(surface).getByRole('heading', { level: 4, name: 'By region' })).toBeInTheDocument();
        const display = within(surface).getByText('21°');
        expect(display).toHaveAttribute('data-variant', 'display');
        expect(display.className).toContain('a2ui-figure');
        expect(within(surface).queryByRole('heading', { name: '21°' })).toBeNull();
        expect(within(surface).getByText('Updated 10:00')).toHaveAttribute('data-variant', 'label');
        // Plain text: no Markdown renderer inside the type scale.
        expect(surface.querySelector('[data-variant="h1"] .markdown-content')).toBeNull();
    });
});

describe('Stat', () => {
    it('shows label, value, unit and change, with the direction for a screen reader', () => {
        const surface = showSurface([{ id: 's', component: 'Stat', label: 'Revenue', value: { '@path': '/rev' }, unit: 'EUR', delta: '+12% vs last month', trend: 'up', icon: 'euro' }], { rev: '48,200' });
        const stat = surface.querySelector('[data-a2ui="Stat"]') as HTMLElement;
        expect(stat).toHaveTextContent('Revenue');
        expect(stat).toHaveTextContent('48,200');
        expect(stat).toHaveTextContent('EUR');
        expect(stat).toHaveTextContent('Up +12% vs last month');
        expect(stat.querySelector('svg')).not.toBeNull();
    });
});

describe('KeyValue', () => {
    it('draws literal pairs and bound pairs as a description list', () => {
        const surface = showSurface([
            { id: 'kv1', component: 'KeyValue', items: [{ label: 'Status', value: 'Active' }, { label: 'Owner', value: { '@path': '/owner' } }] },
            { id: 'kv2', component: 'KeyValue', items: { '@path': '/fields' } },
        ], { owner: 'Ada', fields: [{ label: 'City', value: 'Utrecht' }] });
        const lists = surface.querySelectorAll('dl');
        expect(lists).toHaveLength(2);
        expect(within(lists[0] as HTMLElement).getAllByRole('term').map(t => t.textContent)).toEqual(['Status', 'Owner']);
        expect(within(lists[0] as HTMLElement).getAllByRole('definition').map(d => d.textContent)).toEqual(['Active', 'Ada']);
        expect(lists[1]).toHaveTextContent('CityUtrecht');
    });
});

describe('Badge and Callout', () => {
    it('a tone is a text colour and an outline, never a background', () => {
        const surface = showSurface([
            { id: 'b1', component: 'Badge', text: 'Paid', tone: 'positive' },
            { id: 'b2', component: 'Badge', text: 'Overdue', tone: 'negative' },
            { id: 'b3', component: 'Badge', text: 'Draft' },
            { id: 'c1', component: 'Callout', title: 'Heads up', text: 'The **office** is closed on Friday.', tone: 'warning' },
        ]);
        const toned = [...surface.querySelectorAll<HTMLElement>('[data-a2ui="Badge"], [data-a2ui="Callout"]')];
        expect(toned).toHaveLength(4);
        for (const el of toned) {
            expect(el.className).not.toMatch(/(^|\s)bg-/);
            expect(el.className).toContain('border');
        }
        expect(within(surface).getByText('Paid').closest('[data-a2ui="Badge"]')).toHaveClass('text-[var(--ui-success)]');
        expect(within(surface).getByText('Draft').closest('[data-a2ui="Badge"]')).toHaveAttribute('data-tone', 'neutral');
        const note = within(surface).getByRole('note');
        expect(note).toHaveTextContent('Heads up');
        expect(within(note).getByText('office').tagName).toBe('STRONG');
    });
});

describe('Progress and Avatar', () => {
    it('Progress is a progressbar with its share as a percentage, clamped to 0..100', () => {
        showSurface([
            { id: 'p1', component: 'Progress', value: 0.42, label: 'Budget used' },
            { id: 'p2', component: 'Progress', value: { '@path': '/over' } },
        ], { over: 1.7 });
        const [first, second] = screen.getAllByRole('progressbar');
        expect(first).toHaveAccessibleName('Budget used');
        expect(first).toHaveAttribute('aria-valuenow', '42');
        expect(second).toHaveAttribute('aria-valuenow', '100');
        expect(second).toHaveAccessibleName('Progress');
    });

    it('Avatar: initials in a ring without a picture; a remote picture is not fetched; one from this server is', () => {
        const surface = showSurface([
            { id: 'a1', component: 'Avatar', name: 'Ada Lovelace' },
            { id: 'a2', component: 'Avatar', name: 'Grace Hopper', url: 'https://elsewhere.example/g.png' },
            { id: 'a3', component: 'Avatar', name: 'Linus', url: '/api/storage/file/abc' },
        ]);
        expect(within(surface).getByRole('img', { name: 'Ada Lovelace' })).toHaveTextContent('AL');
        expect(within(surface).getByRole('img', { name: 'Grace Hopper' })).toHaveTextContent('GH');
        expect(within(surface).getByRole('img', { name: 'Linus' })).toHaveAttribute('src', `${API_BASE}/api/storage/file/abc`);
        expect(surface.querySelector('img[src^="https://elsewhere"]')).toBeNull();
        for (const el of surface.querySelectorAll<HTMLElement>('[data-a2ui="Avatar"]')) expect(el.className).not.toMatch(/(^|\s)bg-/);
    });

    it('Avatar: a stored picture is cut around the focal point its address carries', () => {
        const surface = showSurface([
            { id: 'a', component: 'Avatar', name: 'Ada', url: '/api/storage/file/users/u/images/web-a.jpg#focus=30,10' },
            { id: 'b', component: 'Avatar', name: 'Grace', url: '/api/storage/file/users/u/images/web-b.jpg' },
        ]);
        expect(within(surface).getByRole('img', { name: 'Ada' }).style.objectPosition).toBe('30% 10%');
        expect(within(surface).getByRole('img', { name: 'Grace' }).style.objectPosition).toBe('');
    });

    it('Avatar: a picture that fails to load gives way to the initials', () => {
        const surface = showSurface([{ id: 'a', component: 'Avatar', name: 'Linus Torvalds', url: '/api/storage/file/gone' }]);
        failToLoad(within(surface).getByRole('img', { name: 'Linus Torvalds' }));
        expect(within(surface).getByRole('img', { name: 'Linus Torvalds' })).toHaveTextContent('LT');
        expect(surface.querySelector('img')).toBeNull();
    });
});

describe('Table', () => {
    const columns = [
        { key: 'item', label: 'Item' },
        { key: 'qty', label: 'Quantity', format: 'number' },
        { key: 'price', label: 'Price', format: 'currency' },
        { key: 'share', label: 'Share', format: 'percent' },
        { key: 'due', label: 'Due', format: 'date' },
    ];

    it('has column headers and row headers, and formats figures in the locale', () => {
        const surface = showSurface([{
            id: 't', component: 'Table', caption: 'Open orders', currency: 'EUR', columns,
            rows: [{ item: 'Desk', qty: 1200, price: 1234.5, share: 0.25, due: '2026-03-01' }, { item: 'Chair', qty: '3', price: 'n/a', share: 0.075, due: 'soon' }],
        }]);
        const table = within(surface).getByRole('table', { name: 'Open orders' });
        expect(within(table).getAllByRole('columnheader').map(h => h.textContent)).toEqual(['Item', 'Quantity', 'Price', 'Share', 'Due']);
        expect(within(table).getAllByRole('rowheader').map(h => h.textContent)).toEqual(['Desk', 'Chair']);
        const [desk, chair] = within(table).getAllByRole('row').slice(1);
        const cells = within(desk).getAllByRole('cell').map(c => c.textContent);
        expect(cells).toEqual(['1,200', '€1,234.50', '25%', 'Mar 1, 2026']);
        // What does not fit its format shows as sent.
        expect(within(chair).getAllByRole('cell').map(c => c.textContent)).toEqual(['3', 'n/a', '7.5%', 'soon']);
        expect(within(table).getByRole('columnheader', { name: 'Price' })).toHaveClass('text-right');
    });

    it('reads bound rows, and array rows by position', () => {
        const surface = showSurface([
            { id: 't1', component: 'Table', columns: columns.slice(0, 2), rows: { '@path': '/rows' } },
            { id: 't2', component: 'Table', columns: columns.slice(0, 2), rows: [['Lamp', 7]] },
        ], { rows: [{ item: 'Shelf', qty: 2 }] });
        const [t1, t2] = within(surface).getAllByRole('table');
        expect(within(t1).getByRole('rowheader')).toHaveTextContent('Shelf');
        expect(within(t2).getByRole('rowheader')).toHaveTextContent('Lamp');
        expect(within(t2).getByRole('cell')).toHaveTextContent('7');
    });

    it('names each row by its first text column, not by a rank in front of it', () => {
        const surface = showSurface([{
            id: 't', component: 'Table',
            columns: [{ key: 'rank', label: '#', format: 'number' }, { key: 'city', label: 'City' }, { key: 'pop', label: 'People', format: 'number' }],
            rows: [{ rank: 1, city: 'Amsterdam', pop: 941927 }, { rank: 2, city: 'Rotterdam', pop: 664311 }],
        }]);
        const table = within(surface).getByRole('table');
        expect(within(table).getAllByRole('rowheader').map(h => h.textContent)).toEqual(['Amsterdam', 'Rotterdam']);
        expect(within(within(table).getAllByRole('row')[1]).getAllByRole('cell').map(c => c.textContent)).toEqual(['1', '941,927']);
        // As wide as its content, not the card.
        expect(table).toHaveClass('w-auto');
    });

    it("writes its figures in the table's own locale when it has a valid one, else in the person's", () => {
        const surface = showSurface([
            { id: 't1', component: 'Table', locale: 'nl-NL', currency: 'EUR', columns: [{ key: 'n', label: 'N' }, { key: 'v', label: 'V', format: 'number' }, { key: 'p', label: 'P', format: 'currency' }], rows: [{ n: 'A', v: 941927.5, p: 243.65 }] },
            { id: 't2', component: 'Table', locale: 'not a locale!', columns: [{ key: 'n', label: 'N' }, { key: 'v', label: 'V', format: 'number' }], rows: [{ n: 'A', v: 941927.5 }] },
        ]);
        const [dutch, fallback] = within(surface).getAllByRole('table');
        const [figure, amount] = within(dutch).getAllByRole('cell').map(c => c.textContent);
        expect(figure).toBe('941.927,5');
        expect(amount).toMatch(/^€\s?243,65$/);
        expect(within(fallback).getByRole('cell')).toHaveTextContent('941,927.5');
    });
});

describe('Chart', () => {
    const labels = ['Jan', 'Feb', 'Mar'];
    const series = [{ name: 'Revenue', values: [10, 20, 15] }, { name: 'Costs', values: [8, 12, 9] }];

    it('a grouped bar chart draws one bar per value; stacked as well', () => {
        const surface = showSurface([
            { id: 'c1', component: 'Chart', kind: 'bar', labels, series },
            { id: 'c2', component: 'Chart', kind: 'bar', labels, series, stacked: true },
        ]);
        const [grouped, stacked] = surface.querySelectorAll<HTMLElement>('[data-a2ui="Chart"]');
        expect(marks(grouped, 'bar')).toHaveLength(6);
        expect(marks(stacked, 'bar')).toHaveLength(6);
    });

    it('a line chart draws one line per series and an end dot each; an area adds its wash', () => {
        const surface = showSurface([
            { id: 'c1', component: 'Chart', kind: 'line', labels, series },
            { id: 'c2', component: 'Chart', kind: 'area', labels, series: [series[0]] },
        ]);
        const [line, area] = surface.querySelectorAll<HTMLElement>('[data-a2ui="Chart"]');
        expect(marks(line, 'line')).toHaveLength(2);
        expect(marks(line, 'dot')).toHaveLength(2);
        expect(marks(area, 'area')).toHaveLength(1);
        expect(marks(area, 'line')).toHaveLength(1);
    });

    it('a pie and a donut draw a slice per positive value, from bound data', () => {
        const surface = showSurface([
            { id: 'c1', component: 'Chart', kind: 'pie', labels: { '@path': '/labels' }, series: [{ name: 'Share', values: { '@path': '/values' } }] },
            { id: 'c2', component: 'Chart', kind: 'donut', labels: ['A', 'B'], series: [{ name: 'Split', values: [1, 3] }], unit: 'h' },
        ], { labels: ['North', 'South', 'East', 'West'], values: [5, 3, 0, 2] });
        const [pie, donut] = surface.querySelectorAll<HTMLElement>('[data-a2ui="Chart"]');
        expect(marks(pie, 'slice')).toHaveLength(3);
        expect(marks(donut, 'slice')).toHaveLength(2);
        expect(donut).toHaveTextContent('75%');
    });

    it('a pie folds the slices past eight into one, so no colour repeats', () => {
        const many = Array.from({ length: 11 }, (_, i) => `L${i}`);
        const surface = showSurface([{ id: 'c', component: 'Chart', kind: 'pie', labels: many, series: [{ name: 'n', values: many.map(() => 1) }] }]);
        expect(marks(surface, 'slice')).toHaveLength(8);
        expect(surface).toHaveTextContent('Other');
    });

    it('has a text alternative: a named image and a table of every value', () => {
        const surface = showSurface([{ id: 'c', component: 'Chart', kind: 'bar', labels, series, unit: 'k' }]);
        expect(within(surface).getByRole('img', { name: 'Chart: Revenue, Costs' })).toBeInTheDocument();
        const table = within(surface).getByRole('table');
        expect(within(table).getAllByRole('columnheader').map(h => h.textContent)).toEqual(['Label', 'Revenue', 'Costs']);
        expect(within(table).getAllByRole('rowheader').map(h => h.textContent)).toEqual(labels);
        expect(within(table).getAllByRole('cell')[0]).toHaveTextContent('10 k');
    });

    it('hovering a point shows its label and values above the plot', async () => {
        const surface = showSurface([{ id: 'c', component: 'Chart', kind: 'line', labels, series }]);
        const svg = within(surface).getByRole('img', { name: /Chart/ });
        const targets = svg.querySelectorAll('rect[fill="transparent"]');
        expect(targets).toHaveLength(3);
        await userEvent.hover(targets[1]);
        const readout = surface.querySelector('[data-a2ui="Chart"] > div') as HTMLElement;
        expect(readout).toHaveTextContent('Feb');
        expect(readout).toHaveTextContent('20');
        expect(readout).toHaveTextContent('12');
    });

    it('writes ticks in its own locale with a real minus sign, and draws a stronger zero line below zero', () => {
        const surface = showSurface([
            { id: 'c1', component: 'Chart', kind: 'bar', labels, series: [{ name: 'Result', values: [-10, 2500, 7000] }], locale: 'nl-NL' },
            { id: 'c2', component: 'Chart', kind: 'bar', labels, series: [series[0]] },
        ]);
        const [nl, plain] = surface.querySelectorAll<HTMLElement>('[data-a2ui="Chart"]');
        const ticks = [...nl.querySelectorAll('svg[role="img"] text')].map(t => t.textContent);
        expect(ticks).toContain('\u22122.000');
        expect(ticks).toContain('8.000');
        expect(ticks.join(' ')).not.toContain('-');
        expect(marks(nl, 'zero')).toHaveLength(1);
        expect(marks(plain, 'zero')).toHaveLength(0);
    });

    it('a group of bars is wider than the old thin bars, and the unit shows once, quietly', async () => {
        const surface = showSurface([{ id: 'c', component: 'Chart', kind: 'bar', labels, series, unit: 'k€' }]);
        const units = surface.querySelectorAll('[data-chart-unit]');
        expect(units).toHaveLength(1);
        expect(units[0]).toHaveTextContent('k€');
        const svg = within(surface).getByRole('img', { name: /Chart/ });
        await userEvent.hover(svg.querySelectorAll('rect[fill="transparent"]')[0]);
        const readout = surface.querySelector('[data-a2ui="Chart"] > div') as HTMLElement;
        expect(readout).toHaveTextContent('Jan');
        expect(readout.textContent?.match(/k€/g)).toHaveLength(1);
    });

    it('draws nothing for an unknown kind or without series', () => {
        const surface = showSurface([
            { id: 'c1', component: 'Chart', kind: 'radar', labels, series },
            { id: 'c2', component: 'Chart', kind: 'bar', labels, series: [] },
        ]);
        expect(surface.querySelector('[data-a2ui="Chart"]')).toBeNull();
    });
});

describe('Timeline', () => {
    it('lists moments in order with time, title and text', () => {
        const surface = showSurface([{
            id: 't', component: 'Timeline',
            items: [{ time: '09:00', title: 'Kick-off', text: 'With the whole team', icon: 'users' }, { time: { '@path': '/t' }, title: 'Review' }],
        }], { t: '14:30' });
        const items = within(within(surface).getByRole('list')).getAllByRole('listitem');
        expect(items).toHaveLength(2);
        expect(items[0]).toHaveTextContent('09:00Kick-offWith the whole team');
        expect(items[1]).toHaveTextContent('14:30Review');
    });
});

describe('the widget compositions', () => {
    it('a forecast: display temperature beside its icon, hour Stats in a Row, day rows', () => {
        const surface = showSurface([
            { id: 'now', component: 'Row', align: 'center', children: ['temp', 'sky'] },
            { id: 'temp', component: 'Text', text: '18°', variant: 'display', nested: true },
            { id: 'sky', component: 'Icon', name: 'cloudSun', nested: true },
            { id: 'hours', component: 'Row', children: { componentId: 'hour', path: '/hours' } },
            { id: 'hour', component: 'Stat', label: { '@path': 'time' }, value: { '@path': 'temp' }, unit: '°', icon: { '@path': 'icon' }, nested: true },
            { id: 'days', component: 'List', children: { componentId: 'day', path: '/days' } },
            { id: 'day', component: 'Row', justify: 'spaceBetween', children: ['dayName', 'dayIcon', 'dayRange'], nested: true },
            { id: 'dayName', component: 'Text', text: { '@path': 'day' }, nested: true },
            { id: 'dayIcon', component: 'Icon', name: { '@path': 'icon' }, nested: true },
            { id: 'dayRange', component: 'Text', text: { '@path': 'range' }, nested: true },
        ], {
            hours: [{ time: '13:00', temp: '18', icon: 'sun' }, { time: '14:00', temp: '19', icon: 'cloud' }, { time: '15:00', temp: '17', icon: 'cloudRain' }],
            days: [{ day: 'Tue', icon: 'cloudSun', range: '12° / 19°' }, { day: 'Wed', icon: 'cloudRain', range: '10° / 15°' }],
        });
        expect(surface.querySelectorAll('[data-a2ui="Stat"]')).toHaveLength(3);
        expect(surface.querySelectorAll('[data-a2ui="Icon"]').length).toBeGreaterThanOrEqual(3);
        expect(surface).toHaveTextContent('12° / 19°');
        expect(within(surface).getByText('18°')).toHaveAttribute('data-variant', 'display');
    });

    it('a record card, a comparison and a gallery', () => {
        const surface = showSurface([
            { id: 'head', component: 'Row', align: 'center', children: ['avatar', 'who', 'badge'] },
            { id: 'avatar', component: 'Avatar', name: 'Acme Ltd', nested: true },
            { id: 'who', component: 'Text', text: 'Acme Ltd', variant: 'h2', nested: true },
            { id: 'badge', component: 'Badge', text: 'Customer', tone: 'info', nested: true },
            { id: 'fields', component: 'KeyValue', items: [{ label: 'City', value: 'Delft' }] },
            { id: 'criteria', component: 'Table', columns: [{ key: 'c', label: 'Criterion' }, { key: 'a', label: 'Option A' }, { key: 'b', label: 'Option B' }], rows: [{ c: 'Price', a: 'Low', b: 'High' }] },
            { id: 'gallery', component: 'Row', children: ['i1', 'i2'] },
            { id: 'i1', component: 'Image', url: '/api/storage/file/1', description: 'One', nested: true },
            { id: 'i2', component: 'Image', url: '/api/storage/file/2', description: 'Two', nested: true },
        ]);
        expect(within(surface).getByRole('heading', { name: 'Acme Ltd' })).toBeInTheDocument();
        expect(within(surface).getByRole('img', { name: 'Acme Ltd' })).toHaveTextContent('AL');
        expect(within(surface).getByRole('table')).toHaveTextContent('Option B');
        expect(within(surface).getByRole('img', { name: 'One' })).toHaveAttribute('src', `${API_BASE}/api/storage/file/1`);
    });

    it('a list whose rows only partly have a picture keeps the picture\'s room in the others; without pictures there is none', () => {
        /** A list row: an avatar picture (when given), the title in a growing column, as show_list builds it. */
        const item = (id: string, picture: boolean) => [
            { id, component: 'Row', align: 'center', children: picture ? [`${id}p`, `${id}t`] : [`${id}t`] },
            ...(picture ? [{ id: `${id}p`, component: 'Image', url: `/api/storage/file/${id}`, variant: 'avatar', nested: true }] : []),
            { id: `${id}t`, component: 'Column', weight: 1, children: [`${id}h`], nested: true },
            { id: `${id}h`, component: 'Text', text: `Place ${id}`, variant: 'h3', nested: true },
        ];
        const listColumn = (surface: HTMLElement) => surface.querySelector('[data-a2ui="Card"] > [data-a2ui="Column"]');
        const mixed = showSurface([...item('a', true), ...item('b', false), ...item('c', false)]);
        expect(listColumn(mixed)).toHaveAttribute('data-picture-column');
        cleanup();
        const bare = showSurface([...item('d', false), ...item('e', false)]);
        expect(listColumn(bare)).not.toHaveAttribute('data-picture-column');
    });

    it('a table column with an empty label keeps an empty header; a column without a label shows its key', () => {
        const surface = showSurface([
            { id: 'cmp', component: 'Table', columns: [{ key: 'criterion', label: '' }, { key: 'a', label: 'Option A' }, { key: 'b' }], rows: [{ criterion: 'Price', a: 'Low', b: 'High' }] },
        ]);
        const headers = within(surface).getAllByRole('columnheader');
        expect(headers.map((h) => h.textContent)).toEqual(['', 'Option A', 'b']);
        expect(surface).not.toHaveTextContent('criterion');
    });

    it('forecast day rows: weighted cells line up, the icon cell needs no text-sized minimum, low and high sit on a baseline', () => {
        const surface = showSurface([
            { id: 'days', component: 'List', children: { componentId: 'day', path: '/days' } },
            { id: 'day', component: 'Row', align: 'center', children: ['dayName', 'dayIcon', 'dayText', 'dayTemps'], nested: true },
            { id: 'dayName', component: 'Text', text: { '@path': 'day' }, weight: 2, nested: true },
            { id: 'dayIcon', component: 'Icon', name: { '@path': 'icon' }, weight: 1, nested: true },
            { id: 'dayText', component: 'Text', text: { '@path': 'text' }, variant: 'caption', weight: 5, nested: true },
            { id: 'dayTemps', component: 'Row', justify: 'end', children: ['low', 'high'], weight: 2, nested: true },
            { id: 'low', component: 'Text', text: { '@path': 'low' }, variant: 'caption', nested: true },
            { id: 'high', component: 'Text', text: { '@path': 'high' }, nested: true },
        ], { days: [{ day: 'Tue', icon: 'cloudRain', text: 'Showers', low: '6°', high: '8°' }] });
        const icon = surface.querySelector('[data-a2ui="Icon"]') as Element;
        expect(icon).toHaveClass('min-w-6', 'grow', 'basis-0');
        expect(within(surface).getByText('Tue').closest('[data-a2ui="Text"]')).toHaveClass('min-w-[min(100%,9rem)]', 'grow-[2]');
        const temps = within(surface).getByText('8°').closest('[data-a2ui="Row"]');
        expect(temps).toHaveClass('items-baseline', 'justify-end');
        expect(temps).toHaveTextContent('6°8°');
    });

    it('a source link: a borderless button is a small muted link that opens its address', async () => {
        const open = vi.spyOn(window, 'open').mockImplementation(() => null);
        const surface = showSurface([
            { id: 'source', component: 'Row', align: 'center', children: ['srcIcon', 'srcLink'] },
            { id: 'srcIcon', component: 'Icon', name: 'link', nested: true },
            { id: 'srcLink', component: 'Button', variant: 'borderless', child: 'srcText', action: { functionCall: { '@call': 'openUrl', args: { url: 'https://weather.example/today' } } }, nested: true },
            { id: 'srcText', component: 'Text', text: 'weather.example', nested: true },
        ]);
        const link = within(surface).getByRole('button', { name: 'weather.example' });
        expect(link).toHaveClass('a2ui-link');
        expect(link.className).not.toMatch(/(^|\s)(bg-|border|h-\[var\(--ui-height-control\)\])/);
        await userEvent.click(link);
        expect(open).toHaveBeenCalledWith('https://weather.example/today', '_blank', 'noopener,noreferrer');
        open.mockRestore();
    });

    it('a calculator: changing an input changes the outcome at once; no outcome is a dash, never NaN', async () => {
        const user = userEvent.setup();
        const values = { amount: { '@path': '/in/amount' }, factor: { '@path': '/in/factor' } };
        const outcome = (formula: string) => ({ '@call': 'formatNumber', args: { value: { '@call': 'calculate', args: { formula, values } }, decimals: 0 } });
        const surface = showSurface([
            { id: 'amount', component: 'TextField', label: 'Amount', variant: 'number', value: { '@path': '/in/amount' } },
            {
                id: 'factor', component: 'ChoicePicker', label: 'Factor', variant: 'mutuallyExclusive', value: { '@path': '/in/factor' },
                options: [{ label: 'Double', value: '2' }, { label: 'Triple', value: '3' }],
            },
            { id: 'total', component: 'Stat', label: 'Total', value: outcome('amount * factor') },
            { id: 'share', component: 'Stat', label: 'Share', value: outcome('100 / (amount - 250)'), unit: '%' },
        ], { in: { amount: 100, factor: ['2'] } });
        const stat = (label: string) => within(surface).getByText(label).closest('[data-a2ui="Stat"]') as HTMLElement;
        expect(stat('Total')).toHaveTextContent('Total200');
        const field = within(surface).getByLabelText('Amount');
        await user.clear(field);
        await user.type(field, '250');
        expect(stat('Total')).toHaveTextContent('Total500');
        expect(stat('Share')).toHaveTextContent('Share—');
        expect(stat('Share')).not.toHaveTextContent('%');
        await user.click(within(surface).getByRole('radio', { name: 'Triple' }));
        expect(stat('Total')).toHaveTextContent('Total750');
        await user.clear(field);
        expect(stat('Total')).toHaveTextContent('Total—');
        expect(surface).not.toHaveTextContent(/NaN|Infinity/);
    });

    it('an image that fails to load collapses instead of leaving an empty box', () => {
        const surface = showSurface([{ id: 'hero', component: 'Image', url: '/api/storage/file/missing', variant: 'header', description: 'Storefront' }]);
        failToLoad(within(surface).getByRole('img', { name: 'Storefront' }));
        expect(within(surface).queryByRole('img', { name: 'Storefront' })).toBeNull();
        expect(surface.querySelector('[data-a2ui="Image"]')).toBeNull();
    });
});

describe('Image crop', () => {
    const image = (surface: HTMLElement, name: string) => within(surface).getByRole('img', { name }) as HTMLImageElement;

    it('crops around the focal point its address carries; an explicit focus wins', () => {
        const surface = showSurface([
            { id: 'auto', component: 'Image', url: '/api/storage/file/users/u/images/web-a.jpg#focus=30,10', variant: 'header', description: 'Auto' },
            { id: 'top', component: 'Image', url: '/api/storage/file/users/u/images/web-b.jpg#focus=30,90', variant: 'header', focus: 'top', description: 'Top' },
            { id: 'plain', component: 'Image', url: '/api/storage/file/users/u/images/web-c.jpg', variant: 'header', description: 'Plain' },
        ]);
        expect(image(surface, 'Auto').style.objectPosition).toBe('30% 10%');
        expect(image(surface, 'Top').style.objectPosition).toBe('50% 0%');
        expect(image(surface, 'Plain').getAttribute('style')).toBeNull();
    });

    it('an aspect shapes the frame and crops (cover) unless a fit is given', () => {
        const surface = showSurface([
            { id: 'wide', component: 'Image', url: '/api/storage/file/w.jpg', aspect: '16:9', description: 'Wide' },
            { id: 'whole', component: 'Image', url: '/api/storage/file/x.jpg', aspect: '1:1', fit: 'contain', description: 'Whole' },
        ]);
        expect(image(surface, 'Wide').style.aspectRatio).toBe('16 / 9');
        expect(image(surface, 'Wide')).toHaveClass('object-cover');
        expect(image(surface, 'Whole')).toHaveClass('object-contain');
    });

    it('a focus bound per item of a list crops each picture on its own', () => {
        const surface = showSurface([
            { id: 'list', component: 'Column', children: { componentId: 'pic', path: '/items' } },
            { id: 'pic', component: 'Image', url: { '@path': 'url' }, focus: { '@path': 'focus' }, description: { '@path': 'title' }, nested: true },
        ], { items: [{ url: '/api/storage/file/1.jpg', focus: '20% 80%', title: 'First' }, { url: '/api/storage/file/2.jpg#focus=70,30', title: 'Second' }] });
        expect(image(surface, 'First').style.objectPosition).toBe('20% 80%');
        expect(image(surface, 'Second').style.objectPosition).toBe('70% 30%');
    });
});
