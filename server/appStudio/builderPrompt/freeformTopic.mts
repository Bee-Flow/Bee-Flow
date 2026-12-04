/**
 * App Studio builder: the topic `freeform`, a worked react_block an author can copy.
 *
 * An "open orders" band: a hero with a greeting, a big count and a search box, a grid of order
 * cards, a "Mark done" button that waits for its action and shows a pending label, and "Details"
 * that opens the order's screen. The data comes in through three inputs (a records binding, a
 * counted aggregate, a formula on currentUser); the two writes leave through emit to two actions.
 *
 * The example is DATA: freeformTopic.test.js compiles the source with the repo's compiler, runs
 * the stylesheet through the block sanitiser (nothing removed), cleans the block, builds it
 * through the builder tools on a draft with an orders table and validates the definition, and
 * checks that every --bf-* variable the text names is one the frame really sets.
 */

/** Stand-ins for the ids a build reads from its own tool results. */
export const FREEFORM_TABLE = '<tbl>';
export const FREEFORM_DETAIL_SCREEN = '<detail screen id>';

/** The orders table the example reads: field key → type. */
export const FREEFORM_FIELDS: Readonly<Record<string, string>> = Object.freeze({ customer: 'text', total: 'number', due: 'date', status: 'select' });

/** Stand-ins for the action ids app_set_action returns (it makes the ids; a build reads them from its result). */
export const FREEFORM_ACTION_IDS: Readonly<Record<string, string>> = Object.freeze({ markDone: '<markDone action id>', openOrder: '<openOrder action id>' });

/** The two actions, in the order of the app_set_action batch: markDone first, openOrder second. */
export const FREEFORM_ACTIONS: Readonly<Record<string, Record<string, unknown>>> = Object.freeze({
    markDone: {
        kind: 'sequence',
        steps: [
            { kind: 'update_record', tableId: FREEFORM_TABLE, recordId: { kind: 'formula', expr: 'value.id' }, values: { status: { kind: 'static', value: 'done' } } },
            { kind: 'refresh', tableId: FREEFORM_TABLE },
            { kind: 'toast', message: 'Order marked as done', tone: 'success' },
        ],
    },
    openOrder: { kind: 'navigate', screenId: FREEFORM_DETAIL_SCREEN, params: { id: { kind: 'formula', expr: 'value.id' } } },
});

export const FREEFORM_INPUTS: Readonly<Record<string, Record<string, unknown>>> = Object.freeze({
    orders: {
        kind: 'records', tableId: FREEFORM_TABLE,
        filter: [{ field: 'status', op: 'eq', value: 'open' }],
        sort: [{ field: 'due', dir: 'asc' }],
        limit: 24,
    },
    openCount: {
        kind: 'aggregate', tableId: FREEFORM_TABLE,
        filter: [{ field: 'status', op: 'eq', value: 'open' }],
        aggregates: [{ fn: 'count', as: 'n' }],
        pick: { row: 'first', column: 'n' },
    },
    userName: { kind: 'formula', expr: 'currentUser.name' },
});

export const FREEFORM_EVENTS: Readonly<Record<string, string>> = FREEFORM_ACTION_IDS;

export const FREEFORM_SOURCE = `import { useState } from 'react';

type Order = { id: string; customer?: string; total?: number; due?: string };
type Props = {
  orders?: Order[];
  openCount?: number;
  userName?: string;
  emit: (event: string, value?: unknown) => unknown;
};

const money = (n?: number) => (typeof n === 'number' ? n.toLocaleString(undefined, { style: 'currency', currency: 'EUR' }) : '');

export default function OpenOrders({ orders = [], openCount = 0, userName = '', emit }: Props) {
  const [query, setQuery] = useState('');
  const [pending, setPending] = useState<string | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const shown = orders.filter((o) => (o.customer || '').toLowerCase().includes(query.trim().toLowerCase()));

  async function markDone(id: string) {
    setPending(id);
    setFailed(null);
    const result = (await emit('markDone', { id })) as { ok?: boolean } | undefined;
    if (result && result.ok === false) setFailed(id);
    setPending(null);
  }

  return (
    <section className="band">
      <header className="hero">
        <p className="hello">Good day{userName ? ', ' + userName.split(' ')[0] : ''}</p>
        <h1><span className="count">{openCount}</span> open orders</h1>
        <input className="search" type="search" placeholder="Search a customer" value={query}
          onChange={(e) => setQuery(e.target.value)} aria-label="Search a customer" />
      </header>
      {shown.length === 0 ? <p className="empty">Nothing open{query ? ' for this search' : ''}.</p> : (
        <ul className="grid">
          {shown.map((o) => (
            <li key={o.id} className="card">
              <strong>{o.customer || 'Unnamed customer'}</strong>
              <span className="total">{money(o.total)}</span>
              {o.due ? <span className="due">Due {o.due}</span> : null}
              {failed === o.id ? <span className="error" role="alert">Could not save. Try again.</span> : null}
              <div className="actions">
                <button className="primary" disabled={pending === o.id} onClick={() => markDone(o.id)}>
                  {pending === o.id ? 'Saving…' : 'Mark done'}
                </button>
                <button className="ghost" onClick={() => emit('openOrder', { id: o.id })}>Details</button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
`;

export const FREEFORM_CSS = [
    '.band { font-family: var(--bf-font); color: var(--bf-text); padding: 32px; display: grid; gap: 24px; }',
    '.hero { padding: 32px; border-radius: var(--bf-radius); color: var(--bf-primary-contrast); background: linear-gradient(135deg, var(--bf-primary), var(--bf-accent)); box-shadow: var(--bf-shadow-lg); display: grid; gap: 8px; }',
    '.hello { margin: 0; opacity: 0.85; }',
    '.hero h1 { margin: 0; font-family: var(--bf-font-heading); font-size: 28px; line-height: 1.1; }',
    '.count { font-size: 56px; margin-right: 8px; }',
    '.search { max-width: 360px; padding: 10px 14px; border-radius: var(--bf-radius); border: 1px solid transparent; background: var(--bf-surface); color: var(--bf-text); font: inherit; }',
    '.grid { list-style: none; margin: 0; padding: 0; display: grid; gap: 16px; grid-template-columns: repeat(auto-fill, minmax(220px, 1fr)); }',
    '.card { display: grid; gap: 6px; padding: 16px; border-radius: var(--bf-radius); background: var(--bf-surface); border: 1px solid var(--bf-border); box-shadow: var(--bf-shadow); }',
    '.total { font-size: 22px; font-weight: 600; }',
    '.due, .empty { color: var(--bf-text-muted); }',
    '.error { color: var(--bf-danger); }',
    '.actions { display: flex; gap: 8px; margin-top: 8px; }',
    'button { font: inherit; padding: 8px 12px; border-radius: var(--bf-radius); cursor: pointer; border: 1px solid var(--bf-border); background: transparent; color: var(--bf-text); }',
    'button.primary { background: var(--bf-primary); color: var(--bf-primary-contrast); border-color: transparent; }',
    'button.ghost:hover { background: var(--bf-primary-soft); }',
    'button[disabled] { opacity: 0.6; cursor: default; }',
    '@media (max-width: 640px) { .band, .hero { padding: 16px; } .count { font-size: 40px; } }',
].join('\n');

/** JSON with bare keys, as the catalogue writes shapes. */
function lit(value: unknown): string {
    if (Array.isArray(value)) return `[${value.map(lit).join(',')}]`;
    if (value !== null && typeof value === 'object') return `{${Object.entries(value).map(([k, v]) => `${k}:${lit(v)}`).join(',')}}`;
    return JSON.stringify(value);
}

/** The topic `freeform`. */
export function renderFreeformTopic(): string {
    return [
        'FREE-FORM SURFACES: a react_block draws a band, a showpiece or a whole screen as your own React UI when the catalog would make it generic. The user never sees the code; data and writes stay governed.',
        'USE IT FOR: a hero or landing band, a bespoke header over a dashboard, custom cards, a custom list or visual, a whole custom screen. KEEP ON THE CATALOG: forms with several fields (validation, required fields, field rules), tables people sort and filter, per-field permissions, and whatever the user should tweak in the inspector. Small controls inside a block (search, "Mark done", a rating, a quick add) are fine.',
        'RULES: data comes in ONLY through block.inputs (bindings, resolved for the viewer under their access); writes, navigation, variables and toasts go out ONLY through emit(name, value) to an action wired in block.events, which reads value (value.id, value.<field>). No fetch, no storage, no import but react. Never vh inside the block: size a tall block with the node\'s height knob (heightMode "vh"). Never inside a list, kanban or repeater template: draw the whole list in one block. About three per screen. A public screen lets anonymous visitors run every wired event: wire only actions that are safe there. The phone app does not draw it: for an app meant for phones, say so.',
        'LOOK: the frame cannot see the app\'s CSS; use the --bf-* variables (they follow light and dark): --bf-primary, --bf-primary-contrast, --bf-primary-soft, --bf-accent, --bf-surface, --bf-background, --bf-text, --bf-text-muted, --bf-border, --bf-danger, --bf-shadow, --bf-shadow-lg, --bf-radius, --bf-font, --bf-font-heading. The stylesheet takes @media, @supports and @container, no @keyframes or @font-face, url() only data:image.',
        'PENDING: emit returns a promise that settles with { ok } once the wired action has finished; await it to show "Saving…" and an error when ok is false.',
        'THE CALLS, in order:',
        `1. app_set_action {actions:[{action:<markDone>},{action:<openOrder>}]}, one batch; read the two new ids from its result. markDone: ${lit(FREEFORM_ACTIONS.markDone)}. openOrder: ${lit(FREEFORM_ACTIONS.openOrder)}.`,
        '2. app_add_section {screenId, style:{padding:0}}, then app_add_components {parentId:<that section>, components:[{type:"react_block", style:{span:12}}]} (a screen with maxWidth "full" takes it edge to edge).',
        `3. app_edit_react_block {nodeId, source, css, inputs, events} with inputs ${lit(FREEFORM_INPUTS)} and events ${lit(FREEFORM_EVENTS)}; save again (sourceEdits) until the answer says compiled: true.`,
        '4. app_screenshot of the screen, and of the node alone {nodeId}, once with appearance "light" and once "dark"; fix what reads badly and shoot again.',
        `"${FREEFORM_TABLE}", "${FREEFORM_DETAIL_SCREEN}", "${FREEFORM_ACTION_IDS.markDone}" and "${FREEFORM_ACTION_IDS.openOrder}" stand for the real ids from your tool results. The orders table has customer (text), total (number), due (date) and status (select: open, done).`,
        'SOURCE:',
        FREEFORM_SOURCE,
        'CSS:',
        FREEFORM_CSS,
    ].join('\n');
}
