/**
 * Studio's JSX runtime. Each marked element stays a genuine React element:
 * additions and overrides are applied before reconciliation, never patched into
 * the DOM afterwards. Everything outside the opted-in tree uses ordinary JSX.
 */
import {
    createContext, createElement, isValidElement, useContext, useInsertionEffect, useLayoutEffect, useMemo,
    type CSSProperties, type ElementType, type ReactNode,
} from 'react';
import { jsx, jsxs, Fragment } from 'react/jsx-runtime';
import { mappedInput, readField as getValue, type InputContract } from '@shared/appDefinition/visualInputs.mts';
import { childrenByParent, type VisualPart, type VisualDesign, type VisualPatch } from '@shared/appDefinition/visualDesign.mts';

type Obj = Record<string, unknown>;
type Controls = {
    navigate: (target: string, params?: Record<string, string | number>) => void;
    emit: (name: string, payload?: unknown) => Promise<unknown>;
};
interface Scene {
    contracts?: Record<string, InputContract>;
    sites?: Record<string, string>;
    css?: string; editing?: boolean; selected?: string; version?: string; instance?: string; changes: VisualDesign;
}
interface View {
    scene: Scene;
    controls: Controls;
    values: Obj;
    added: Map<string, VisualPart[]>;
    prefix?: string;
}
const Design = createContext<View | null>(null);
// When an array returns a user-defined component its inner JSX still sees the right record.
const Row = createContext<unknown>(undefined);
const object = (value: unknown): Obj => value && typeof value === 'object' && !Array.isArray(value) ? value as Obj : {};
const EMPTY: Scene = { changes: {} };
const SELECT = '[data-bf-part]';
// A 100vh layout with padding must not grow the outer frame on each size report.
const VISUAL_DEFAULTS = ':where([data-bf-part]){box-sizing:border-box}';
const EDIT_STYLE = [
    '[data-bf-part]{cursor:default!important}',
    '[data-bf-part]:hover{outline:2px solid #6c8cff!important;outline-offset:-2px}',
    '[data-bf-selected]{outline:2px solid #3956d6!important;outline-offset:-2px}',
    '[data-bf-part][data-bf-selected]:hover{outline-color:#3956d6!important}',
].join('');

function usePartSelection({ editing, version, instance }: Scene) {
    useLayoutEffect(() => {
        if (!editing) return;
        function select(event: Event) {
            const key = event instanceof KeyboardEvent ? event.key : '';
            if (key === 'Tab') {
                event.stopImmediatePropagation();
                return;
            }
            event.preventDefault();
            event.stopImmediatePropagation();
            const activate = event.type === 'click' || (event.type === 'keydown' && (key === 'Enter' || key === ' '));
            if (!activate || !(event.target instanceof Element)) return;
            const part = event.target.closest(SELECT)?.getAttribute('data-bf-part');
            // nosemgrep: javascript.browser.security.wildcard-postmessage-configuration.wildcard-postmessage-configuration -- sealed parent, only a part identity, never displayed text or row values
            window.parent.postMessage({ type: 'bf-react-event', event: 'studio.select', value: { version, instance, part: part || null } }, '*');
        }
        const events = ['click', 'input', 'change', 'submit', 'pointerdown', 'pointerup', 'mousedown', 'mouseup', 'dblclick', 'dragstart', 'keydown', 'keyup', 'beforeinput'];
        for (const kind of events) window.addEventListener(kind, select, true);
        return () => { for (const kind of events) window.removeEventListener(kind, select, true); };
    }, [editing, instance, version]);
}

function useStyles(css: string, editing: boolean) {
    useInsertionEffect(() => {
        if (!css && !editing) return;
        const style = document.createElement('style');
        style.setAttribute('data-bf-project', '');
        style.textContent = css + (editing ? '\n' + EDIT_STYLE : '');
        document.head.appendChild(style);
        return () => style.remove();
    }, [css, editing]);
}

export function projectRoot(Component: ElementType, controls: Controls) {
    return function StudioProject({ __bfStudio, ...values }: Obj) {
        const scene = (__bfStudio as Scene | undefined) || EMPTY;
        const added = useMemo(() => childrenByParent(scene.changes), [scene.changes]);
        useStyles(VISUAL_DEFAULTS + (scene.css || '') + '\n@media (max-width: 600px){[data-bf-compact]{display:flex!important;flex-direction:column!important;width:100%!important}}', scene.editing === true);
        usePartSelection(scene);
        const view = useMemo(() => ({ scene, added, values, controls }), [scene, added, values]);
        return <Design.Provider value={view}>{createElement(Component, values)}</Design.Provider>;
    };
}

function editedStyle(original: unknown, patch: VisualPatch): CSSProperties {
    const { color, background, fontSize, weight, padding, radius, gap, align, direction, width } = patch;
    const style: CSSProperties = { ...object(original) };
    if (color) style.color = color;
    if (background) style.background = background;
    if (fontSize) style.fontSize = fontSize;
    if (weight) style.fontWeight = weight;
    if (padding !== undefined) style.padding = padding;
    if (radius !== undefined) style.borderRadius = radius;
    if (gap !== undefined) style.gap = gap;
    if (align) style.textAlign = align;
    if (direction) Object.assign(style, { display: 'flex', flexDirection: direction });
    if (width) style.width = width === 'full' ? '100%' : 'auto';
    return style;
}

interface ElementProps { tag: string; part: string; original: Obj; row?: unknown; control?: ElementType }

function Site({ id, children }: { id: string; children?: ReactNode }) {
    const view = useContext(Design);
    const scoped = useMemo(() => view && {
        ...view, prefix: ((view.prefix || '') + id + '_').slice(-14 * 12),
    }, [view, id]);
    return <Design.Provider value={scoped}>{children}</Design.Provider>;
}

function resolvePart(view: View, part: string) {
    return view.prefix && view.scene.sites?.[view.prefix + part] || part;
}

function childPart(child: ReactNode, view: View): string | undefined {
    if (!isValidElement<ElementProps & { id: string }>(child)) return;
    if (child.type === Site) return view.scene.sites?.[(view.prefix || '') + child.props.id + '_'];
    return child.type === EditableElement ? resolvePart(view, child.props.part) : undefined;
}

function withLabel(children: ReactNode, label: string | undefined): ReactNode {
    if (label === undefined) return children;
    if (isValidElement(children)) return [label, children];
    if (!Array.isArray(children)) return label;
    const first = children.findIndex(x => typeof x === 'string' || typeof x === 'number');
    if (first < 0) return [label, ...children];
    return children.map((item, index) => index === first ? label : item);
}

function childNodes(view: View, part: string, row: unknown, children: ReactNode): ReactNode {
    const additions = view.added.get(part);
    if (!additions && !Array.isArray(children)) return children;
    const elements = Array.isArray(children) ? [...children] : [children];
    for (const child of additions || []) {
        const defaults = child.tag === 'button' ? { className: 'bf-btn bf-btn--primary', type: 'button' } : {};
        elements.push(<EditableElement key={child.id} row={row} part={child.id} tag={child.tag} original={defaults} />);
    }
    const rows = elements.map((child, idx) => {
        const id = childPart(child, view);
        return { child, order: id ? view.scene.changes[id]?.order ?? idx : idx };
    });
    return rows.sort((a, b) => a.order - b.order).map(r => r.child);
}

function bindClick(out: Obj, patch: VisualPatch, view: View, props: ElementProps) {
    if (!patch.event && !patch.target) return;
    const { row, tag, part } = props;
    const contract = view.scene.contracts?.[part];
    const payload = contract ? mappedInput(contract, patch.inputs, view.values, row) : undefined;
    const missing = !!contract && payload === undefined;
    if (missing) out['aria-disabled'] = true;
    const activate = (e: React.SyntheticEvent) => {
        e.preventDefault();
        e.stopPropagation();
        if (missing || out.disabled || view.scene.editing) return;
        if (patch.event) void view.controls.emit(patch.event, contract ? payload : row ?? null);
        else if (patch.target) {
            const id = object(row).id;
            const params = contract ? payload as Record<string, string | number> : typeof id === 'string' ? { id } : {};
            view.controls.navigate(patch.target, params);
        }
    };
    out.onClick = activate;
    if (['p', 'div', 'span', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'li', 'strong'].includes(tag)) {
        out.role = 'button';
        out.tabIndex = 0;
        out.onKeyDown = (e: React.KeyboardEvent) => {
            if (e.currentTarget === e.target && (e.key === 'Enter' || e.key === ' ')) activate(e);
        };
    }
}

const VOID_TAGS = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr']);

function partProps(props: ElementProps, view: View, patch: VisualPatch) {
    const { original, row, part } = props;
    const out: Obj = { ...original, 'data-bf-part': part };
    if (view.scene.editing && view.scene.selected === part) out['data-bf-selected'] = '';
    if (patch.compact) out['data-bf-compact'] = '';
    if (Object.keys(patch).length) out.style = editedStyle(original.style, patch);
    bindClick(out, patch, view, props);
    const value = patch.field ? getValue(patch.field, view.values, row) : patch.text;
    const text = value === undefined && !patch.field ? undefined : String(value ?? '');
    return withContent(props, view, text, out);
}

function withContent(props: ElementProps, view: View, text: string | undefined, out: Obj) {
    const { tag, original, row, part } = props;
    if (props.control && tag.endsWith('Field')) {
        if (text !== undefined) out.label = text;
    } else if (tag === 'input' || tag === 'textarea') {
        if (text !== undefined) out.placeholder = text;
    } else if (tag === 'img') {
        if (text !== undefined) out.alt = text;
    } else if (!VOID_TAGS.has(tag)) {
        const children = withLabel(original.children as ReactNode, text);
        out.children = childNodes(view, part, row, children);
    }
    return out;
}

function EditableElement(props: ElementProps): ReactNode {
    const view = useContext(Design);
    const parentRow = useContext(Row);
    const row = props.row ?? parentRow;
    const type = props.control ?? props.tag;
    if (!view) return createElement(type, props.original);
    const part = resolvePart(view, props.part);
    const patch = view.scene.changes[part] || {};
    if (patch.hidden || patch.removed) return null;
    if (patch.when && !getValue(patch.when, view.values, row)) return null;
    return createElement(type, partProps({ ...props, part, row }, view, patch));
}

function recordKey(value: unknown, fallback?: string) {
    const id = object(value).id;
    return typeof id === 'string' || typeof id === 'number' ? (fallback || 'row') + '-' + id : fallback;
}

function editable(factory: typeof jsx) {
    return (type: ElementType, props: Obj, key?: string | number) => {
        if (!props || !['data-bf-part', 'data-bf-row', 'data-bf-use'].some(k => Object.hasOwn(props, k))) return factory(type, props, key);
        const { 'data-bf-part': part, 'data-bf-row': row, 'data-bf-control': tag, 'data-bf-use': id, ...original } = props;
        if (typeof id === 'string') {
            const content = factory(type, original);
            const children = row === undefined ? content : jsx(Row.Provider, { value: row, children: content });
            return jsx(Site, { id, children }, key ?? recordKey(row, id));
        }
        const control = typeof tag === 'string' && typeof type !== 'string' ? type : undefined;
        if (typeof part === 'string' && (typeof type === 'string' || control)) {
            return factory(EditableElement, { tag: control ? tag : type, control, part, row, original }, key ?? recordKey(row, part));
        }
        if (row === undefined) return factory(type, props, key);
        return jsx(Row.Provider, { value: row, children: factory(type, original) }, key ?? recordKey(row));
    };
}
export const visualJsx = { Fragment, jsx: editable(jsx), jsxs: editable(jsxs) };
