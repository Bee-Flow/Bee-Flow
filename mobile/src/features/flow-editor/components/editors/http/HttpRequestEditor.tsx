/**
 * The HTTP request step — the web's HttpRequestFields
 * (actionEditors/httpRequestFields.tsx). The request, delivery policy,
 * response controls and reuse settings must agree before the step runs.
 */

import React from 'react';

import { useTranslation } from '@/core/i18n';
import { BindingInput, NumberField, SelectField, ToggleField } from '@/features/flow-editor/components/fields';
import { readableExample } from '@/features/flow-editor/components/outline/readableText';

import { CacheIntoRow } from './CacheIntoRow';
import { HttpAuth } from './HttpAuth';
import { addHeader, cacheIntoOf, FIRST_READ_ONLY, HTTP_METHODS, HTTP_WRITE_METHODS, methodOf, removeHeader, renameHeader, reuseAvailability } from './httpModel';
import { firstResponse, hasResponseOptions } from './httpOptions';
import { Pagination } from './Pagination';
import { QueryParameters } from './QueryParameters';
import { CallbackDelivery, ResponsePolicy } from './ResponsePolicy';
import { AskOnceRow } from '../declarative/rows/AskOnceRow';
import { say } from '../declarative/runtime';
import { FOR_EACH, retryIsSet, RETRY } from '../declarative/specs/common';
import { AddButton } from '../shared/AddButton';
import { Band } from '../shared/Band';
import { CommitText } from '../shared/CommitText';
import { recordOf } from '../shared/list';
import { Note } from '../shared/Note';
import { RowCard } from '../shared/RowCard';
import { SpecFields } from '../shared/SpecFields';
import { Warn } from '../shared/Warn';
import type { StepEditorProps } from '../types';

/** The examples in the empty boxes: addresses and JSON, not copy. */
const URL_EXAMPLE = 'https://api.example.com/endpoint';
const HEADER_EXAMPLE = 'Header-Name';
/** Shown as its pill reads: `{"key": "‹Trigger ▸ Value›"}`. */
const BODY_EXAMPLE = '{"key": "{{trigger.output.value}}"}';
/** The hint's example address, with its data as the pill reads. */
const URL_WITH_DATA = 'https://api.example.com/users/{{trigger.output.id}}';

function Headers({ editor }: { editor: StepEditorProps }) {
    const t = useTranslation();
    const { draft, set, ctx } = editor;
    const headers = recordOf(draft.headers);
    const entries = Object.entries(headers);
    return (
        <Band editor={editor} sectionKey="headers" title={t('automations.versions.setting.headers', 'Headers')} hasContent={entries.length > 0}>
            {entries.length === 0 ? <Note>{t('automations.http_request_fields.no_headers_set', 'No headers set.')}</Note> : null}
            {entries.map(([key, value]) => (
                <RowCard key={key} title={key} onRemove={() => set('headers', removeHeader(headers, key))} removeLabel={t('automations.http_request_fields.remove_header', 'Remove header')} disabled={ctx.disabled}>
                    <CommitText value={key} onCommit={(next) => set('headers', renameHeader(headers, key, next) ?? headers)} placeholder={HEADER_EXAMPLE} disabled={ctx.disabled} />
                    <BindingInput mode="template" literal="code" value={value} onChange={(v) => set('headers', { ...headers, [key]: v })} disabled={ctx.disabled} />
                </RowCard>
            ))}
            <AddButton label={t('automations.http_request_fields.add_header', 'Add header')} onPress={() => set('headers', addHeader(headers))} disabled={ctx.disabled} testID="http-header-add" />
        </Band>
    );
}

type HttpSection = { editor: StepEditorProps; first: boolean };

function ResponseFormat({ editor }: { editor: StepEditorProps }) {
    const t = useTranslation();
    const { draft, set, ctx } = editor;
    const parse = typeof draft.parseResponse === 'string' && draft.parseResponse ? draft.parseResponse : 'auto';
    return (
        <>
            <SelectField
                label={t('mobile.flow.http.response', 'Response')}
                hint={t('automations.http_request_fields.a_json_answer_is_also_offered', 'A JSON answer is also offered parsed, as `data`, so a later step can work through it as a list.')}
                value={parse}
                options={[
                    { value: 'auto', label: t('automations.http_request_fields.read_json_automatically', 'Read JSON automatically') },
                    { value: 'always', label: t('automations.http_request_fields.always_read_it_as_json', 'Always read it as JSON') },
                    { value: 'never', label: t('automations.http_request_fields.leave_it_as_plain_text', 'Leave it as plain text'), disabled: !!draft.httpPagination },
                ]}
                onChange={(v) => set('parseResponse', v)}
                testID="http-parse"
                disabled={ctx.disabled}
            />
            <Note>{t('automations.http_request_fields.pick_always_when_the_service_sends', 'Pick “always” when the service sends JSON but labels it as text.')}</Note>
        </>
    );
}

function Options({ editor, first }: HttpSection) {
    const t = useTranslation();
    const { draft, set, ctx } = editor;
    return (
        <Band editor={editor} sectionKey="options" title={t('mobile.flow.section.options', 'Options')} hasContent={hasResponseOptions(draft)}>
            <NumberField label={t('automations.http_request_fields.timeout_ms', 'Timeout (ms)')} value={draft.timeoutMs ?? 10_000} onChange={(n) => set('timeoutMs', n === '' ? 10_000 : n)} min={1000} max={60_000} integer disabled={ctx.disabled} />
            {!draft.sendWaitCallback ? <ResponseFormat editor={editor} /> : null}
            <ResponsePolicy key={draft.sendWaitCallback ? 'callback' : 'regular'} editor={editor} first={first} />
            <Pagination editor={editor} first={first} />
            <ToggleField
                label={t('automation_actions.http.encode', 'Encode each mapped URL value and reject empty or relative path segments.')}
                value={draft.encodeUrlValues === true}
                onChange={(on) => set('encodeUrlValues', on)}
                disabled={ctx.disabled}
                testID="http-encode"
            />
            <ToggleField
                label={t('automations.http_request_fields.block_requests_to_private_internal_network', 'Block requests to private/internal network addresses')}
                description={t(
                    'automations.http_request_fields.recommended_on_only_turn_this_off',
                    'Recommended: on. Only turn this off if this step specifically needs to reach an internal service (e.g. on your own self-hosted network) — disabling it lets this step reach localhost, private IP ranges, and cloud metadata endpoints.',
                )}
                value={draft.blockPrivateTargets !== false}
                onChange={(on) => set('blockPrivateTargets', on)}
                disabled={ctx.disabled || (!!draft.httpPagination && draft.blockPrivateTargets !== false)}
                testID="http-block-private"
            />
        </Band>
    );
}

function Attempts({ editor, first }: HttpSection) {
    const t = useTranslation();
    const { draft } = editor;
    const writes = HTTP_WRITE_METHODS.has(methodOf(draft));
    if (first) return null;
    if (writes && draft.acceptedStatuses != null) {
        return <Note>{t('automation_actions.http.writes', 'Automatic retries are off for this method to prevent duplicate changes.')}</Note>;
    }
    return (
        <>
            <SpecFields editor={editor} fields={[RETRY]} />
            {writes ? <Warn>{t('automation_actions.http.legacy_writes', 'This request can repeat a write after a timeout. Select a response policy to prevent duplicate changes.')}</Warn> : null}
        </>
    );
}

function Advanced({ editor, first }: HttpSection) {
    const t = useTranslation();
    const { draft, set, ctx } = editor;
    const reuse = reuseAvailability(draft, first);
    const busy = !!(draft.forEach || draft.askOnce || draft.cacheInto) || retryIsSet(draft);
    return (
        <Band editor={editor} sectionKey="advanced" title={t('mobile.flow.section.advanced', 'Advanced')} defaultOpen={busy} hasContent={busy}>
            {(!first && !draft.sendWaitCallback) || !!draft.forEach ? <SpecFields editor={editor} fields={[FOR_EACH]} /> : null}
            <Attempts editor={editor} first={first} />
            <AskOnceRow
                value={draft.askOnce as never}
                onChange={(next) => set('askOnce', next)}
                blocked={null}
                appLabel={null}
                label={t('automations.http_request_fields.ask_this_service_only_once_per', 'Ask this service only once per run')}
                reason={reuse.askOnce.reason ? say(t, reuse.askOnce.reason) : null}
                disabled={ctx.disabled}
                removeOnly={reuse.askOnce.disabled}
            />
            <CacheIntoRow
                current={cacheIntoOf(draft)}
                onChange={(next) => set('cacheInto', next)}
                tables={ctx.catalog?.datatables ?? []}
                disabled={ctx.disabled}
                removeOnly={reuse.cacheInto.disabled}
                reason={reuse.cacheInto.reason ? say(t, reuse.cacheInto.reason) : null}
            />
        </Band>
    );
}

export function HttpRequestEditor(editor: StepEditorProps) {
    const t = useTranslation();
    const { draft, set, ctx } = editor;
    const method = methodOf(draft);
    const first = firstResponse(editor);
    const fixedMethod = first || draft.httpPagination ? 'GET' : draft.sendWaitCallback ? 'POST' : null;
    const connectionId = (draft.auth as { connectionId?: string } | null)?.connectionId ?? '';
    return (
        <>
            <Band editor={editor} sectionKey="request" title={t('automations.http_request_fields.request', 'Request')} defaultOpen>
                <BindingInput
                    mode="template"
                    literal="url"
                    required
                    label={t('automations.http_request_fields.url', 'URL')}
                    hint={t('mobile.flow.http.url_hint', 'Tap Insert data to put in a value from an earlier step, e.g. {example}.', { example: readableExample(URL_WITH_DATA) })}
                    value={typeof draft.url === 'string' ? draft.url : ''}
                    onChange={(v) => set('url', String(v))}
                    prompt={URL_EXAMPLE}
                    disabled={ctx.disabled}
                    testID="http-url"
                />
                <SelectField
                    required
                    label={t('automations.versions.setting.method', 'Method')}
                    value={method}
                    options={HTTP_METHODS.map((m) => ({ value: m, label: m, disabled: !!fixedMethod && fixedMethod !== m }))}
                    onChange={(m) => set('method', m)}
                    disabled={ctx.disabled}
                    testID="http-method"
                />
                {first ? <Note>{say(t, FIRST_READ_ONLY)}</Note> : null}
                {draft.httpPagination ? <Note>{t('automation_mobile_http.page_method', 'To change the method or use plain text, turn off pagination in Options.')}</Note> : null}
                <CallbackDelivery editor={editor} />
            </Band>
            <QueryParameters editor={editor} />
            <Band editor={editor} sectionKey="auth" title={t('automations.http_request_fields.authentication', 'Authentication')} defaultOpen={!!connectionId} hasContent={!!connectionId}>
                <HttpAuth value={connectionId} onChange={(id) => set('auth', id ? { connectionId: id } : null)} disabled={ctx.disabled} />
            </Band>
            <Headers editor={editor} />
            {HTTP_WRITE_METHODS.has(method) ? (
                <Band editor={editor} sectionKey="body" title={t('automations.http_request_fields.body', 'Body')}>
                    <BindingInput
                        mode="template"
                        literal="code"
                        multiline
                        label={t('automations.http_request_fields.body', 'Body')}
                        hint={t('mobile.flow.http.body_hint', 'Raw text or JSON. Tap Insert data to put in a value from an earlier step.')}
                        value={typeof draft.body === 'string' ? draft.body : ''}
                        onChange={(v) => set('body', String(v))}
                        prompt={readableExample(BODY_EXAMPLE)}
                        disabled={ctx.disabled}
                        testID="http-body"
                    />
                </Band>
            ) : null}
            <Options editor={editor} first={first} />
            <Advanced editor={editor} first={first} />
        </>
    );
}
