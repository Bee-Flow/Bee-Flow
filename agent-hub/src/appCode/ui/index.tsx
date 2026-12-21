/**
 * `@beeflow/ui` inside the sealed frame of a code component (src/appCode/runtime/entry.ts): a
 * table that draws only the rows in view, buttons and form fields in the app's look (the frame's
 * --bf-* variables). Its declarations are the server's (server/appStudio/code/envTypes.mts
 * FRAME_MODULE_TYPES); this is the implementation.
 *
 * The frame has no stylesheet of the app, so the module brings its own, once per frame, as one
 * <style> element (the sealed frame's policy allows inline styles and nothing else).
 */
import { controlPart } from './controlPart';
import { useRef, type CSSProperties, type KeyboardEvent, type ReactElement, type ReactNode } from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';

export { WorkQueue } from './operations/WorkQueue';
export { EstimateSheet } from './operations/EstimateSheet';
export { ResourcePlanner } from './operations/ResourcePlanner';

const STYLE_ID = 'bf-ui-style';
// Lines are the text colour, faded: the frame's theme names no border colour of its own.
const STYLES = `
.bf-ui-button{font:inherit;border-radius:var(--bf-radius,8px);padding:6px 12px;border:1px solid color-mix(in srgb,var(--bf-text,#18181b) 20%,transparent);background:transparent;color:var(--bf-text,#18181b);cursor:pointer}
.bf-ui-button[data-variant=primary]{background:var(--bf-primary,#2563eb);border-color:var(--bf-primary,#2563eb);color:var(--bf-background,#fff)}
.bf-ui-button:disabled{opacity:.5;cursor:default}
.bf-ui-field{display:flex;flex-direction:column;gap:4px;font-size:14px;color:var(--bf-text,#18181b)}
.bf-ui-field input,.bf-ui-field select{font:inherit;padding:6px 8px;border-radius:var(--bf-radius,8px);border:1px solid color-mix(in srgb,var(--bf-text,#18181b) 20%,transparent);background:var(--bf-surface,#fff);color:inherit}
.bf-ui-check{display:inline-flex;align-items:center;gap:6px;font-size:14px;color:var(--bf-text,#18181b)}
.bf-ui-table{overflow:auto;border:1px solid color-mix(in srgb,var(--bf-text,#18181b) 14%,transparent);border-radius:var(--bf-radius,8px);font-size:14px;color:var(--bf-text,#18181b)}
.bf-ui-table__head{display:flex;position:sticky;top:0;z-index:1;background:var(--bf-surface,#fff);border-bottom:1px solid color-mix(in srgb,var(--bf-text,#18181b) 14%,transparent);font-weight:600}
.bf-ui-table__row{display:flex;position:absolute;left:0;right:0;border-bottom:1px solid color-mix(in srgb,var(--bf-text,#18181b) 8%,transparent)}
.bf-ui-table__row[data-clickable=true]{cursor:pointer}
.bf-ui-table__cell{flex:1 1 0;min-width:0;padding:6px 10px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
`;

/** The module's stylesheet, once per document. */
export function ensureStyles(doc: Document): void {
    if (doc.getElementById(STYLE_ID)) return;
    const el = doc.createElement('style');
    el.id = STYLE_ID;
    el.textContent = STYLES;
    doc.head.appendChild(el);
}

export interface Column<Row> { key: string; label: string; width?: number; render?: (row: Row) => ReactNode }

export interface VirtualTableProps<Row extends { id: string }> {
    rows: readonly Row[];
    columns: Array<Column<Row>>;
    rowHeight?: number;
    height?: number;
    onRowClick?: (row: Row) => void;
}

const cellStyle = (width?: number): CSSProperties | undefined => (width ? { flex: `0 0 ${width}px` } : undefined);
const rowStyle = (size: number, start: number): CSSProperties => ({ height: size, transform: `translateY(${start}px)` });
const boxStyle = (height: number): CSSProperties => ({ height });
const bodyStyle = (total: number): CSSProperties => ({ height: total, position: 'relative' });

function cellText(row: object, key: string): string {
    const v: unknown = (row as Record<string, unknown>)[key];
    if (v === null || v === undefined) return '';
    return typeof v === 'object' ? JSON.stringify(v) : String(v);
}

/** A table that draws only the rows in view: ten thousand rows cost what a screenful costs. */
/** Enter or space on a focused row does what a click does. */
function rowKeys<Row>(row: Row, onRowClick?: (row: Row) => void) {
    if (!onRowClick) return {};
    return {
        tabIndex: 0,
        onClick: () => onRowClick(row),
        onKeyDown: (e: KeyboardEvent<HTMLDivElement>) => {
            if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onRowClick(row); }
        },
    };
}

export function VirtualTable<Row extends { id: string }>({ rows, columns, rowHeight = 36, height = 400, onRowClick, ...part }: VirtualTableProps<Row>): ReactElement {
    ensureStyles(document);
    const scroller = useRef<HTMLDivElement | null>(null);
    const virtualizer = useVirtualizer({ count: rows.length, getScrollElement: () => scroller.current, estimateSize: () => rowHeight, overscan: 8 });
    return (
        <div ref={scroller} className="bf-ui-table" role="table" {...controlPart(part, boxStyle(height))}>
            <div className="bf-ui-table__head" role="row">
                {columns.map((c) => <div key={c.key} className="bf-ui-table__cell" role="columnheader" style={cellStyle(c.width)}>{c.label}</div>)}
            </div>
            <div style={bodyStyle(virtualizer.getTotalSize())} data-bf-ui-rows={rows.length}>
                {virtualizer.getVirtualItems().map((item) => {
                    const row = rows[item.index];
                    return (
                        <div key={row.id} className="bf-ui-table__row" role="row" data-clickable={onRowClick ? 'true' : 'false'}
                            style={rowStyle(item.size, item.start)} {...rowKeys(row, onRowClick)}>
                            {columns.map((c) => (
                                <div key={c.key} className="bf-ui-table__cell" role="cell" style={cellStyle(c.width)}>
                                    {c.render ? c.render(row) : cellText(row, c.key)}
                                </div>
                            ))}
                        </div>
                    );
                })}
            </div>
        </div>
    );
}

export function Button({ children, onClick, variant = 'ghost', disabled = false, ...part }: { children?: ReactNode; onClick?: () => void; variant?: 'primary' | 'ghost'; disabled?: boolean }): ReactElement {
    ensureStyles(document);
    return <button {...controlPart(part)} type="button" className="bf-ui-button" data-variant={variant} disabled={disabled} onClick={onClick}>{children}</button>;
}

export function TextField({ label, value, onChange, placeholder, ...part }: { label?: string; value: string; onChange: (value: string) => void; placeholder?: string }): ReactElement {
    ensureStyles(document);
    return (
        <label {...controlPart(part)} className="bf-ui-field">
            {label ? <span>{label}</span> : null}
            <input type="text" value={value} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} />
        </label>
    );
}

export function SelectField({ label, value, options, onChange, ...part }: { label?: string; value: string; options: Array<{ value: string; label: string }>; onChange: (value: string) => void }): ReactElement {
    ensureStyles(document);
    return (
        <label {...controlPart(part)} className="bf-ui-field">
            {label ? <span>{label}</span> : null}
            <select value={value} onChange={(e) => onChange(e.target.value)}>
                {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
            </select>
        </label>
    );
}

export function CheckboxField({ label, checked, onChange, ...part }: { label?: string; checked: boolean; onChange: (checked: boolean) => void }): ReactElement {
    ensureStyles(document);
    return (
        <label {...controlPart(part)} className="bf-ui-check">
            <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
            {label ? <span>{label}</span> : null}
        </label>
    );
}
