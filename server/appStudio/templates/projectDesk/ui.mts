import { formula } from './actions.mts';
import { PLANNERS } from './model.mts';

export function block(id: string, type: string, props: object, extra = {}) {
    return { id: 'cmp_pd' + id, type, props, style: type === 'tab' ? { gap: 3, padding: 0 } : { span: 12 }, ...extra };
}
export const onlyPlanner = { visibleToRoles: PLANNERS };
export const field = (key: string, label: string, format = 'text') => ({ key, label, format });
export const from = (tableId: string, field: string, filter: object[] = []) => ({
    kind: 'records', tableId, filter, sort: [{ field, dir: 'asc' }], limit: 100,
});
export const selected = (key: string, name: string) => ({
    field: key, op: 'eq', value: formula('vars.' + name), required: true,
});
export function grid(id: string, source: object, columns: object[], extra = {}) {
    return block(id, 'data_grid', {
        source, columns, framed: true, density: 'comfortable', pagination: 'loadMore',
        pageSize: 25, emptyText: 'Nog geen gegevens.',
    }, extra);
}
export function page(info: { id: string; name: string; icon: string; description: string }, children: object[], options = {}) {
    return {
        ...info, id: 'scr_pd' + info.id, showInNav: true, maxWidth: 'full', ...options,
        sections: [{ id: 'sec_pd' + info.id, style: { padding: 4, gap: 3, background: 'none' }, children }],
    };
}
export function header(id: string, title: string, subtitle: string, children: object[] = [], titleFrom?: object) {
    return block(id + 'hdr', 'page_header', { title, subtitle, showDivider: false, ...(titleFrom ? { titleFrom } : {}) }, { children });
}
export function button(id: string, label: string, action: string, iconLeft = 'Plus', planner = true) {
    return block(id, 'button', { label, iconLeft, variant: planner ? 'primary' : 'ghost' }, {
        onClick: 'act_pd' + action, style: { span: 3 }, ...(planner ? onlyPlanner : {}),
    });
}
export function input(id: string, type: string, name: string, label: string, options: Record<string, unknown> = {}) {
    const { span = 6, ...settings } = options;
    return block(id, 'input_' + type, { name, label, required: true, ...settings }, { style: { span, spanSm: 12 } });
}
export function form(name: string, action: string, submitLabel: string, children: object[], extra = {}) {
    return block(name + 'fm', 'form', { name, submitLabel, showReset: false, validateOn: 'blur', ...extra }, {
        style: { span: 12, gap: 3, padding: 0 }, onSubmit: 'act_pd' + action, children,
    });
}
export function card(id: string, title: string, children: object[], span = 12) {
    return block(id, 'card', { title }, { style: { span, spanMd: 12, spanSm: 12, padding: 4, gap: 3 }, children });
}
