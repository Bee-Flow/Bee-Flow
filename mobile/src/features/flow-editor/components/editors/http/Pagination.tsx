import React from 'react';

import { useTranslation } from '@/core/i18n';
import { NumberField, SelectField } from '@/features/flow-editor/components/fields';
import type { FormDraft } from '@/features/flow-editor/formState';

import { FIRST_READ_ONLY } from './httpModel';
import { canPage, pageModePatch, pageValue } from './httpOptions';
import { SuggestText } from '../declarative/rows/SuggestText';
import { say } from '../declarative/runtime';
import { recordOf } from '../shared/list';
import { Note } from '../shared/Note';
import type { StepEditorProps } from '../types';

interface PageFieldsProps {
    page: FormDraft;
    set: (key: string, value: string | number) => void;
    disabled: boolean;
}

function PageNumbers({ page, set, disabled }: PageFieldsProps) {
    const t = useTranslation();
    return (
        <>
            <NumberField
                label={t('automation_actions.pages.start', 'Starting value')}
                value={page.start}
                onChange={(value) => set('start', value)}
                prompt="1"
                min={0}
                max={1_000_000_000}
                integer
                allowBlank
                disabled={disabled}
                testID="http-start"
            />
            <NumberField
                label={t('automation_actions.pages.increment', 'Increase by')}
                value={page.increment}
                onChange={(value) => set('increment', value)}
                prompt="1"
                min={1}
                max={1_000_000}
                integer
                allowBlank
                disabled={disabled}
                testID="http-increment"
            />
            <NumberField
                label={t('automation_actions.pages.size', 'Expected records per page')}
                hint={t('automation_actions.pages.size_hint', 'Stop at a shorter page. Leave empty to stop at the first empty page. Set any page size parameter under Query.')}
                value={page.pageSize}
                onChange={(value) => set('pageSize', value)}
                min={1}
                max={10_000}
                integer
                allowBlank
                disabled={disabled}
                testID="http-page-size"
            />
        </>
    );
}

function PageFields({ page, set, disabled }: PageFieldsProps) {
    const t = useTranslation();
    const byUrl = page.mode === 'nextUrl';
    return (
        <>
            <SuggestText
                label={t('automation_actions.pages.items', 'List field')}
                hint={t('automation_actions.pages.path_hint', 'Use a path such as data.items, or leave empty when the response is a list.')}
                value={String(page.itemsPath ?? '')}
                prompt="data.items"
                maxLength={256}
                onChange={(value) => set('itemsPath', value)}
                disabled={disabled}
                testID="http-items-path"
            />
            {page.mode === 'page' ? <PageNumbers page={page} set={set} disabled={disabled} /> : (
                <SuggestText
                    label={byUrl ? t('automation_actions.pages.next', 'Next URL field') : t('automation_actions.pages.cursor_field', 'Next cursor field')}
                    hint={byUrl
                        ? t('automation_actions.pages.next_hint', 'Only URLs with the same scheme, host and port are followed. An empty or missing field ends pagination.')
                        : t('automation_actions.pages.cursor_hint', 'The next request sends this value as a query parameter. An empty or missing field ends pagination.')}
                    required
                    value={String(page.nextPath ?? '')}
                    prompt={byUrl ? '@odata.nextLink' : 'nextCursor'}
                    maxLength={256}
                    onChange={(value) => set('nextPath', value)}
                    disabled={disabled}
                    testID="http-next-path"
                />
            )}
            {!byUrl ? (
                <SuggestText
                    label={t('automation_actions.pages.param', 'Query parameter name')}
                    required
                    value={String(page.parameter ?? '')}
                    prompt={page.mode === 'page' ? 'page' : 'cursor'}
                    maxLength={256}
                    onChange={(value) => set('parameter', value)}
                    disabled={disabled}
                    testID="http-parameter"
                />
            ) : null}
            <NumberField
                label={t('automation_actions.pages.limit', 'Maximum pages')}
                value={page.maxPages}
                onChange={(value) => set('maxPages', value)}
                prompt="100"
                min={1}
                max={100}
                integer
                allowBlank
                disabled={disabled}
                testID="http-max-pages"
            />
            <Note>{t('automation_actions.pages.explain', 'All records appear together in data. An incomplete list fails the step. Limits are 100 pages, 10,000 records and 1 MiB.')}</Note>
        </>
    );
}

export function Pagination({ editor, first }: { editor: StepEditorProps; first: boolean }) {
    const t = useTranslation();
    const { ctx, draft, set, setMany } = editor;
    const page = recordOf(draft.httpPagination);
    const allowed = canPage(draft, first);
    const reason = first ? say(t, FIRST_READ_ONLY)
        : t('automation_actions.pages.requires', 'Pagination requires GET, JSON, private address blocking and response reuse turned off.');
    return (
        <>
            <SelectField
                label={t('automation_actions.pages.label', 'Pagination')}
                value={String(page.mode ?? 'off')}
                options={[
                    { value: 'off', label: t('automation_actions.pages.off', 'Single request') },
                    { value: 'nextUrl', label: t('automation_actions.pages.url', 'Follow the next URL'), disabled: !allowed },
                    { value: 'cursor', label: t('automation_actions.pages.cursor', 'Send a cursor'), disabled: !allowed },
                    { value: 'page', label: t('automation_actions.pages.page', 'Increase a page number or offset'), disabled: !allowed },
                ]}
                disabled={ctx.disabled || (!allowed && !draft.httpPagination)}
                hint={!allowed ? reason : null}
                error={!allowed && !!draft.httpPagination ? reason : null}
                onChange={(mode) => setMany(pageModePatch(draft, mode))}
                testID="http-pagination"
            />
            {allowed && !!draft.httpPagination ? (
                <PageFields page={page} set={(key, value) => set('httpPagination', pageValue(page, key, value))} disabled={ctx.disabled} />
            ) : null}
        </>
    );
}
