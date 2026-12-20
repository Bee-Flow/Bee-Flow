import { useState } from 'react';
import { useTranslation } from '@/hooks/useTranslation';
import { FormRow, inputClass } from '../formPrimitives';
import type { FormRecord } from '../formState/types';

type Props = { draft: FormRecord; set: (key: string, value: unknown) => void };
type Mode = 'page' | 'cursor' | 'nextUrl';
interface Pagination {
    mode: Mode;
    itemsPath?: string;
    parameter?: string;
    nextPath?: string;
    start?: number;
    increment?: number;
    pageSize?: number;
    maxPages?: number;
}
type Fields = { page: Pagination; change: (updates: Partial<Pagination>) => void };
export const DEFAULT_STATUSES = '200-299';
const HELP = 'text-[11px] text-[var(--text-secondary)]';

function ResponsePolicy({ draft, set }: Props) {
    const { t } = useTranslation();
    const [editing, setEditing] = useState(false);
    if (draft.sendWaitCallback === true) {
        return <FormRow label={t('automation_actions.http.status', 'Successful HTTP responses')}>
            <select className={inputClass()} disabled value={DEFAULT_STATUSES}>
                <option value={DEFAULT_STATUSES}>{t('automation_actions.http.default', 'Only 2xx responses')}</option>
            </select>
        </FormRow>;
    }
    const spec = draft.acceptedStatuses ?? (draft.httpPagination ? DEFAULT_STATUSES : null);
    const mode = editing ? 'custom' : statusMode(spec);
    function choose(next: string) {
        setEditing(next === 'custom');
        set('acceptedStatuses', next === 'custom' ? DEFAULT_STATUSES : next);
    }
    return <>
        <FormRow label={t('automation_actions.http.status', 'Successful HTTP responses')}>
            <select className={inputClass()} value={mode} onChange={e => choose(e.target.value)}>
                {mode === 'legacy' && <option value="legacy" disabled>{t('automation_actions.http.legacy', 'Every status (existing behavior)')}</option>}
                <option value={DEFAULT_STATUSES}>{t('automation_actions.http.default', 'Only 2xx responses')}</option>
                <option value="all">{t('automation_actions.http.all', 'Every status')}</option>
                <option value="custom">{t('automation_actions.http.custom', 'Choose status codes')}</option>
            </select>
        </FormRow>
        {mode === 'custom' && (
            <FormRow label={t('automation_actions.http.codes', 'Accepted status codes')} hint={t('automation_actions.http.ranges', 'Enter codes or inclusive ranges separated by commas.')} required>
                <input className={inputClass()} value={spec ?? ''} maxLength={200} placeholder="200-299,404"
                    onChange={e => set('acceptedStatuses', e.target.value)} />
            </FormRow>
        )}
        <p className={HELP}>{spec == null || spec === 'all' ? t('automation_actions.http.legacy_hint', 'Every response follows the success branch, even 401 or 503. The retry policy only covers failed requests such as timeouts.') : t('automation_actions.http.hint', 'Other status codes cause a step error. GET and HEAD can retry temporary failures such as 429 or 503, respecting Retry-After.')}</p>
    </>;
}

function statusMode(spec: string | null) {
    if (spec === null) return 'legacy';
    return spec === DEFAULT_STATUSES || spec === 'all' ? spec : 'custom';
}

function PageNumbers({ page, change }: Fields) {
    const { t } = useTranslation();
    return <>
        <div className="grid grid-cols-2 gap-2">
            <FormRow label={t('automation_actions.pages.start', 'Starting value')}>
                <input type="number" min={0} max={1_000_000_000} placeholder="1" value={page.start ?? ''}
                    className={inputClass()} onChange={e => change({ start: numberOf(e.target.value) })} />
            </FormRow>
            <FormRow label={t('automation_actions.pages.increment', 'Increase by')}>
                <input type="number" min={1} max={1_000_000} placeholder="1" value={page.increment ?? ''}
                    className={inputClass()} onChange={e => change({ increment: numberOf(e.target.value) })} />
            </FormRow>
        </div>
        <FormRow label={t('automation_actions.pages.size', 'Expected records per page')} hint={t('automation_actions.pages.size_hint', 'Stop at a shorter page. Leave empty to stop at the first empty page. Set any page size parameter under Query.')} optional>
            <input type="number" min={1} max={10_000} value={page.pageSize ?? ''}
                className={inputClass()} onChange={e => change({ pageSize: numberOf(e.target.value) })} />
        </FormRow>
    </>;
}

function numberOf(text: string) {
    return text ? Number(text) : undefined;
}

function PageFields({ page, change }: Fields) {
    const { t } = useTranslation();
    const byUrl = page.mode === 'nextUrl';
    return <div className="space-y-2 border-l-2 border-[var(--border-default)] pl-3">
        <FormRow label={t('automation_actions.pages.items', 'List field')} hint={t('automation_actions.pages.path_hint', 'Use a path such as data.items, or leave empty when the response is a list.')} optional>
            <input value={page.itemsPath ?? ''} className={inputClass()} maxLength={256} placeholder="data.items"
                onChange={e => change({ itemsPath: e.target.value })} />
        </FormRow>
        {page.mode === 'page' ? <PageNumbers page={page} change={change} /> :
            <FormRow label={byUrl ? t('automation_actions.pages.next', 'Next URL field') : t('automation_actions.pages.cursor_field', 'Next cursor field')} required>
                <input value={page.nextPath ?? ''} className={inputClass()} maxLength={256} placeholder={byUrl ? '@odata.nextLink' : 'nextCursor'}
                    onChange={e => change({ nextPath: e.target.value })} />
                <p className={HELP}>{byUrl ? t('automation_actions.pages.next_hint', 'Only URLs with the same scheme, host and port are followed. An empty or missing field ends pagination.') : t('automation_actions.pages.cursor_hint', 'The next request sends this value as a query parameter. An empty or missing field ends pagination.')}</p>
            </FormRow>}
        {!byUrl && <FormRow label={t('automation_actions.pages.param', 'Query parameter name')} required>
            <input value={page.parameter ?? ''} className={inputClass()} maxLength={256} placeholder={page.mode}
                onChange={e => change({ parameter: e.target.value })} />
        </FormRow>}
        <FormRow label={t('automation_actions.pages.limit', 'Maximum pages')}>
            <input type="number" min={1} max={100} placeholder="100" value={page.maxPages ?? ''}
                className={inputClass()} onChange={e => change({ maxPages: numberOf(e.target.value) })} />
        </FormRow>
        <p className={HELP}>{t('automation_actions.pages.explain', 'All records appear together in data. An incomplete list fails the step. Limits are 100 pages, 10,000 records and 1 MiB.')}</p>
    </div>;
}

function canPage(draft: FormRecord) {
    return !draft.sendWaitCallback && (draft.method || 'GET').toUpperCase() === 'GET' && draft.parseResponse !== 'never'
        && draft.blockPrivateTargets !== false && !draft.cacheInto && !draft.askOnce;
}

export function HttpResponseOptions({ draft, set }: Props) {
    const { t } = useTranslation();
    const page: Pagination | null = draft.httpPagination;
    const allowed = canPage(draft);
    function choose(mode: string) {
        if (mode === 'off') return set('httpPagination', null);
        if (draft.acceptedStatuses == null) set('acceptedStatuses', DEFAULT_STATUSES);
        set('httpPagination', { mode, itemsPath: page?.itemsPath, maxPages: page?.maxPages });
    }
    return <>
        <ResponsePolicy key={draft.sendWaitCallback ? 'callback' : 'regular'} draft={draft} set={set} />
        <FormRow label={t('automation_actions.pages.label', 'Pagination')}>
            <select className={inputClass()} value={page?.mode || 'off'} onChange={e => choose(e.target.value)} disabled={!page && !allowed}>
                <option value="off">{t('automation_actions.pages.off', 'Single request')}</option>
                <option value="nextUrl" disabled={!allowed}>{t('automation_actions.pages.url', 'Follow the next URL')}</option>
                <option value="cursor" disabled={!allowed}>{t('automation_actions.pages.cursor', 'Send a cursor')}</option>
                <option value="page" disabled={!allowed}>{t('automation_actions.pages.page', 'Increase a page number or offset')}</option>
            </select>
            {!allowed && <p className={page ? 'text-xs text-[var(--error)]' : HELP}>{t('automation_actions.pages.requires', 'Pagination requires GET, JSON, private address blocking and response reuse turned off.')}</p>}
        </FormRow>
        {page && <PageFields page={page} change={patch => set('httpPagination', { ...page, ...patch })} />}
    </>;
}
