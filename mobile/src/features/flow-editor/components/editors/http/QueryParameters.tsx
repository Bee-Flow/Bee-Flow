/** Request page size and other query values are sent separately from the pagination stop condition. */
import React from 'react';

import { useTranslation } from '@/core/i18n';
import { BindingInput, SelectField, ToggleField } from '@/features/flow-editor/components/fields';
import type { FormDraft } from '@/features/flow-editor/formState';
import { useConfirm } from '@/shared/patterns';

import { AddButton } from '../shared/AddButton';
import { Band } from '../shared/Band';
import { listOf, patchAt, recordOf, removeAt } from '../shared/list';
import { Note } from '../shared/Note';
import { RowCard } from '../shared/RowCard';
import type { StepEditorProps } from '../types';

interface Params {
    query: FormDraft;
    patch: (change: FormDraft) => void;
    disabled: boolean;
}

function ParamRows({ query, patch, disabled }: Params) {
    const t = useTranslation();
    const rows = listOf(query.items);
    const change = (index: number, entry: FormDraft) => patch({ items: patchAt(rows, index, entry) });
    return (
        <>
            {!rows.length ? <Note>{t('http_query.none', 'No parameters yet.')}</Note> : null}
            {rows.map((entry, index) => (
                <RowCard
                    key={index}
                    title={String(index + 1)}
                    disabled={disabled}
                    removeLabel={t('http_query.remove', 'Remove parameter')}
                    onRemove={() => patch({ items: removeAt(rows, index) })}
                >
                    <BindingInput
                        label={t('http_query.key', 'Parameter name')}
                        mode="template"
                        literal="code"
                        value={entry?.key ?? ''}
                        prompt={t('http_query.key_placeholder', 'name, or list[0][name]')}
                        onChange={(key) => change(index, { key: String(key) })}
                        disabled={disabled}
                        testID={'http-query-key-' + index}
                    />
                    <BindingInput
                        label={t('automation_mobile_http.value', 'Parameter value')}
                        mode="template"
                        literal="code"
                        value={entry?.value ?? ''}
                        prompt={t('http_query.value_placeholder', 'value')}
                        onChange={(value) => change(index, { value: String(value) })}
                        disabled={disabled}
                        testID={'http-query-value-' + index}
                    />
                </RowCard>
            ))}
            <AddButton
                label={t('http_query.add', 'Add parameter')}
                onPress={() => patch({ items: [...rows, { key: '', value: '' }] })}
                disabled={disabled}
                testID="http-query-add"
            />
        </>
    );
}

function JsonParams({ query, patch, disabled }: Params) {
    const t = useTranslation();
    const text = String(query.json ?? '');
    let error = null;
    // The server checks literal objects now and resolves inserted values at execution.
    if (text.trim() && !text.includes('{{')) {
        try {
            const parsed: unknown = JSON.parse(text);
            if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
                error = t('http_query.json_not_object', 'The parameters must be a JSON object, like {"page": 1}.');
            }
        } catch {
            error = t('http_query.json_invalid', 'This is not valid JSON yet. Check commas, quotes and brackets.');
        }
    }
    return (
        <BindingInput
            label={t('http_query.json', 'JSON')}
            hint={t('automation_mobile_http.json', 'Enter a JSON object. Tap Insert data to use values from earlier steps.')}
            mode="template"
            literal="code"
            value={text}
            onChange={(json) => patch({ json: String(json) })}
            error={error}
            multiline
            disabled={disabled}
            testID="http-query-json"
        />
    );
}

function hasValues(query: FormDraft) {
    if (query.mode === 'json') return !!String(query.json ?? '').trim();
    return listOf(query.items).some((item) => item?.key || item?.value);
}

export function QueryParameters({ editor }: { editor: StepEditorProps }) {
    const t = useTranslation();
    const confirm = useConfirm();
    const { ctx, draft, set } = editor;
    const on = !!draft.query;
    const query = recordOf(draft.query);
    const props = { query, disabled: ctx.disabled, patch: (change: FormDraft) => set('query', { ...query, ...change }) };
    const mode = String(query.mode ?? 'fields');
    const replace = async (next: string | null) => {
        if (hasValues(query) && !await confirm({
            title: t('common.are_you_sure', 'Are you sure?'),
            message: t('automation_mobile_http.clear', 'This clears the current query parameters.'),
            confirmLabel: t('common.clear', 'Clear'),
        })) return;
        const arrayFormat = query.arrayFormat ? { arrayFormat: query.arrayFormat } : {};
        set('query', next ? { mode: next, ...arrayFormat, ...(next === 'json' ? { json: '' } : { items: [] }) } : null);
    };
    return (
        <Band editor={editor} sectionKey="query" title={t('http_query.title', 'Query parameters')} defaultOpen={on} hasContent={on}>
            <ToggleField
                label={t('http_query.send', 'Send query parameters')}
                value={on}
                onChange={(enabled) => void replace(enabled ? 'fields' : null)}
                disabled={ctx.disabled}
                testID="http-send-query"
            />
            {on ? (
                <>
                    <SelectField
                        label={t('http_query.mode', 'Specify parameters')}
                        value={mode}
                        options={[
                            { value: 'fields', label: t('http_query.mode.fields', 'Using fields') },
                            { value: 'json', label: t('http_query.mode.json', 'Using JSON') },
                        ]}
                        onChange={(next) => void replace(next)}
                        disabled={ctx.disabled}
                        testID="http-query-mode"
                    />
                    {mode === 'json' ? <JsonParams {...props} /> : <ParamRows {...props} />}
                    <SelectField
                        label={t('http_query.array_format', 'Lists in the address')}
                        value={String(query.arrayFormat ?? 'indices')}
                        options={[
                            { value: 'indices', label: t('http_query.format.indices', 'Numbered: a[0]=x&a[1]=y (default)') },
                            { value: 'brackets', label: t('http_query.format.brackets', 'Brackets: a[]=x&a[]=y') },
                            { value: 'repeat', label: t('http_query.format.repeat', 'Repeated: a=x&a=y') },
                            { value: 'comma', label: t('http_query.format.comma', 'Comma separated: a=x,y') },
                        ]}
                        onChange={(arrayFormat) => props.patch({ arrayFormat })}
                        disabled={ctx.disabled}
                        testID="http-array-format"
                    />
                </>
            ) : null}
        </Band>
    );
}
