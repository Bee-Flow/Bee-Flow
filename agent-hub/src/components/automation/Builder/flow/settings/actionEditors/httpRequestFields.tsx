// The http_request editor: the call itself (URL, method, credential, headers,
// body), its options, and the two Advanced ticks about not calling twice.
import { Plus, X } from 'lucide-react';
import { type TranslateFn, type TranslateParams, useTranslation } from '@/hooks/useTranslation';
import TemplateField from '@/components/automation/Builder/mapping/TemplateField';
import AccordionSection from '../../AccordionSection';
import { ForEachSection, RetrySection, retryIsSet, type StepEditorProps } from '../collectionEditors';
import { FormRow, inputClass } from '../formPrimitives';
import HttpAuthPicker from '../HttpAuthPicker';
import { AskOnceRow } from './askOnceRow';
import { CacheIntoRow } from './cacheIntoRow';
import { useState } from 'react';
import { CurlImportDialog } from './CurlImportDialog';
import { mergeMovedQuery, type HttpQuery } from './httpQueryLib';
import { HttpQuerySection } from './httpQuerySection';
import { DEFAULT_STATUSES, HttpResponseOptions } from './httpResponseOptions';
import type { ActionCatalog } from './integrationActionFields';
import type { CurlImport } from './curlImport';
import { FormRecord } from '../formState/types';

const HTTP_METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD'];
const HTTP_WRITE_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

interface HttpRequestFieldsProps extends StepEditorProps {
    mainFlow?: boolean;
    catalog?: ActionCatalog | null;
}

/** What the two "reuse the answer" ticks may do for this method and SSRF setting. */
function cacheGates(method: string, blockPrivateTargets: boolean, reuseReason: string | null) {
    if (reuseReason) {
        const gate = { disabled: true, disabledReason: reuseReason };
        return { askOnce: gate, cacheInto: gate };
    }
    const writeCaution = HTTP_WRITE_METHODS.has(method)
        ? `A ${method} is not promised to be a look-up — if this call creates or changes something, reusing the answer skips it.`
        : null;
    const askOnce = !blockPrivateTargets
        ? { disabled: true, disabledReason: 'Not while private targets are allowed.' }
        : { disabled: false, disabledReason: writeCaution };
    // The SAME refusal, worded for the other tick. Not the same sentence: two
    // controls whose reasons read identically leave the author unable to tell
    // which one is being explained.
    const cacheInto = !blockPrivateTargets
        ? { disabled: true, disabledReason: 'Nothing is kept while private targets are allowed.' }
        : { disabled: false, disabledReason: writeCaution };
    return { askOnce, cacheInto };
}

interface HttpHeadersSectionProps {
    headers: Record<string, string>;
    set: (key: string, value: unknown) => void;
    onFocusField: HttpRequestFieldsProps['onFocusField'];
    previewSample: HttpRequestFieldsProps['previewSample'];
    errorSections: Set<string>;
}

function HttpHeadersSection({ headers, set, onFocusField, previewSample, errorSections }: HttpHeadersSectionProps) {
    const { t } = useTranslation();
    const headerEntries = Object.entries(headers);
    const renameHeader = (oldKey: string, newKey: string) => {
        if (!newKey || newKey === oldKey) return;
        const next: Record<string, string> = {};
        for (const [k, v] of headerEntries) next[k === oldKey ? newKey : k] = v;
        set('headers', next);
    };
    const setHeaderValue = (key: string, value: string) => set('headers', { ...headers, [key]: value });
    const removeHeader = (key: string) => {
        const next = { ...headers };
        delete next[key];
        set('headers', next);
    };
    const addHeader = () => {
        let name = 'Header';
        let i = 1;
        while (Object.prototype.hasOwnProperty.call(headers, name)) name = `Header-${i++}`;
        set('headers', { ...headers, [name]: '' });
    };

    return (
            <AccordionSection stepType="http_request" sectionKey="headers" title={t('automations.http_request_fields.headers', 'Headers')} forceOpen={errorSections.has('headers')} hasContent={headerEntries.length > 0}>
                {headerEntries.length === 0 && (
                    <div className="text-xs text-[var(--text-tertiary)] italic mb-2">{t('automations.http_request_fields.no_headers_set', 'No headers set.')}</div>
                )}
                {headerEntries.map(([key, value]) => (
                    // Two columns that share the row: the name a bounded
                    // third, the value (pills and all) the rest. As a flex row
                    // the name input's own `w-full` won over its width and the
                    // value field was squeezed off the edge.
                    <div key={key} className="grid grid-cols-[minmax(6rem,32%)_minmax(0,1fr)_auto] items-start gap-2 mb-2" data-testid="http-header-row">
                        <input
                            type="text"
                            defaultValue={key}
                            onBlur={(e) => renameHeader(key, e.target.value)}
                            className={inputClass() + ' min-w-0 font-mono'}
                            placeholder={t('automations.http_request_fields.header_name', 'Header-Name')}
                        />
                        <div className="min-w-0" data-testid="http-header-value">
                            <TemplateField
                                value={value}
                                onChange={(next) => setHeaderValue(key, next)}
                                rows={1}
                                onFocusField={onFocusField}
                                previewSample={previewSample}
                                placeholder={t('automations.http_request_fields.value', 'value')}
                                listAs="json"
                            />
                        </div>
                        <button
                            type="button"
                            onClick={() => removeHeader(key)}
                            title={t('automations.http_request_fields.remove_header', 'Remove header')}
                            aria-label={t('automations.http_request_fields.remove_header', 'Remove header')}
                            className="p-1.5 rounded text-[var(--text-tertiary)] hover:text-red-500 hover:bg-[var(--bg-tertiary)] transition"
                        >
                            <X size={14} />
                        </button>
                    </div>
                ))}
                <button
                    type="button"
                    onClick={addHeader}
                    className="flex items-center gap-1 text-xs text-[var(--accent)] hover:opacity-80 transition"
                >
                    <Plus size={12} /> {t('automations.http_request_fields.add_header', 'Add header')}
                </button>
            </AccordionSection>
    );
}

function reuseRestriction(draft: FormRecord, t: TranslateFn) {
    if (draft.sendWaitCallback) return t('automation_callback.reuse', 'Callback requests cannot reuse or store responses.');
    return draft.httpPagination ? t('automation_actions.pages.reuse', 'Turn off pagination to reuse responses.') : null;
}

function advancedConfigured(draft: FormRecord) {
    return !!(draft.forEach || draft.askOnce || draft.cacheInto) || retryIsSet(draft);
}

function CallbackDelivery({ method, draft, set, mainFlow }: Pick<HttpRequestFieldsProps, 'draft' | 'set' | 'mainFlow'> & { method: string }) {
    const { t } = useTranslation();
    const enabled = draft.sendWaitCallback === true;
    // Keep an invalid existing setting reachable so an author can turn it off.
    if (!enabled && (method !== 'POST' || !mainFlow || draft.forEach || draft.httpPagination)) return null;
    const setPolicy = () => set('acceptedStatuses', DEFAULT_STATUSES);
    function toggle(checked: boolean) {
        if (checked) setPolicy();
        set('sendWaitCallback', checked);
    }
    return <>
        <label className="flex items-start gap-2 py-2 text-sm text-[var(--text-primary)]">
            <input type="checkbox" className="mt-1" checked={enabled} onChange={(e) => toggle(e.target.checked)} />
            <span>
                {t('automation_waits.send', 'Send the next wait’s callback URL and token')}
                <span className="mt-1 block text-xs text-[var(--text-secondary)]">
                    {t('automation_waits.delivery', 'Use a fixed HTTPS POST to a trusted recipient. The request sends X-BeeFlow-Callback-Url and X-BeeFlow-Callback-Token. Only the response status is kept.')}
                    {' '}{t('automation_callback.policy', 'Turning this on sets success to 2xx responses only. Bee Flow sends a fresh request every time.')}
                </span>
            </span>
        </label>
        {enabled && draft.acceptedStatuses !== DEFAULT_STATUSES && (
            <button type="button" className="text-xs underline" onClick={setPolicy}>
                {t('automation_callback.apply', 'Apply the required 2xx policy and disable automatic retries')}
            </button>
        )}
    </>;
}

function HttpRequestFields({ mainFlow = true, draft, set, groups = [], onFocusField, previewSample, errorSections = new Set(), catalog = null }: HttpRequestFieldsProps) {
    const { t } = useTranslation();
    const [curlOpen, setCurlOpen] = useState(false);
    const method = (draft.method || 'GET').toUpperCase();
    const headers: Record<string, string> = draft.headers || {};
    const blockPrivateTargets = draft.blockPrivateTargets !== false;
    // The METHOD no longer gates either tick. Many look-up APIs are POST by
    // design (DataForSEO, GraphQL, Elasticsearch) because the query does not fit
    // in a URL, and refusing those refused the very calls a cache is for.
    //
    // What stays a REFUSAL is the SSRF toggle: with private targets allowed a
    // cache hit would launder an answer past a control a reviewer later switches
    // back on, because no fetch happens on a hit. That one is disabled rather
    // than merely ignored — a step that silently never reuses anything looks
    // exactly like a slow step.
    //
    // For a write method the tick is ENABLED and carries a caution instead. The
    // author is the only one who knows whether their POST searches or creates;
    // the validator warns on the same condition, and neither blocks.
    const { askOnce, cacheInto } = cacheGates(method, blockPrivateTargets, reuseRestriction(draft, t));
    const hasAdvanced = advancedConfigured(draft);

    // Secrets were already left out by the parser; headers merge over the existing ones.
    const applyCurl = (p: CurlImport) => {
        set('method', p.method);
        set('url', p.url);
        if (p.query) {
            const q = draft.query;
            const hasExisting = !!q && ((q.mode === 'json' && (q.json || '').trim()) || (q.items || []).some((r: { key: string; }) => r.key.trim()));
            const asJson: HttpQuery = p.query.mode === 'json' ? p.query : { mode: 'json', json: JSON.stringify(Object.fromEntries((p.query.items || []).map((r) => [r.key, r.value]))), arrayFormat: 'indices' };
            set('query', hasExisting ? (mergeMovedQuery(q, asJson) || p.query) : p.query);
        }
        if (Object.keys(p.headers).length) set('headers', { ...headers, ...p.headers });
        if (p.body) set('body', p.body);
    };

    return (
        <>
            <AccordionSection stepType="http_request" sectionKey="request" title={t('automations.http_request_fields.request', 'Request')} defaultOpen forceOpen={errorSections.has('request')}>
                <FormRow label={t('automations.http_request_fields.url', 'URL')} required hint={t('automations.http_request_fields.click_a_value_in_the_right', 'Click a value in the right panel to insert it, e.g. https://api.example.com/users/{{trigger.output.id}}.')}>
                    <TemplateField
                        value={draft.url || ''}
                        onChange={(next) => set('url', next)}
                        rows={1}
                        onFocusField={onFocusField}
                        previewSample={previewSample}
                        placeholder="https://api.example.com/endpoint"
                        listAs="json"
                    />
                </FormRow>
                <button type="button" onClick={() => setCurlOpen(true)} className="text-xs text-[var(--accent)] hover:opacity-80 transition mb-2">
                    {t('http_query.curl_button', 'Import cURL')}
                </button>
                <CurlImportDialog open={curlOpen} onClose={() => setCurlOpen(false)} onApply={applyCurl} />
                <FormRow label={t('automations.http_request_fields.method', 'Method')} required>
                    <select value={method} onChange={(e) => set('method', e.target.value)} className={inputClass()}>
                        {HTTP_METHODS.map(m => <option key={m} value={m}>{m}</option>)}
                    </select>
                </FormRow>
            </AccordionSection>

            <HttpQuerySection draft={draft} set={set} onFocusField={onFocusField} previewSample={previewSample} errorSections={errorSections} />

            <AccordionSection
                stepType="http_request"
                sectionKey="auth"
                title={t('automations.http_request_fields.authentication', 'Authentication')}
                defaultOpen={!!(draft.auth && draft.auth.connectionId)}
                forceOpen={errorSections.has('auth')}
            >
                <FormRow label={t('automations.http_request_fields.credential', 'Credential')}>
                    <HttpAuthPicker
                        value={draft.auth?.connectionId || ''}
                        onChange={(connectionId) => set('auth', connectionId ? { connectionId } : null)}
                    />
                </FormRow>
            </AccordionSection>

            <CallbackDelivery mainFlow={mainFlow} method={method} draft={draft} set={set} />

            <HttpHeadersSection headers={headers} set={set} onFocusField={onFocusField} previewSample={previewSample} errorSections={errorSections} />

            {HTTP_WRITE_METHODS.has(method) && (
                <AccordionSection stepType="http_request" sectionKey="body" title={t('automations.http_request_fields.body', 'Body')} forceOpen={errorSections.has('body')}>
                    <FormRow label={t('automations.http_request_fields.body', 'Body')} hint={t('automations.http_request_fields.raw_text_or_json_click_a', 'Raw text or JSON. Click a value in the right panel to insert it.')}>
                        <TemplateField
                            value={draft.body || ''}
                            onChange={(next) => set('body', next)}
                            rows={6}
                            onFocusField={onFocusField}
                            previewSample={previewSample}
                            placeholder={'{"key": "{{trigger.output.value}}"}'}
                            listAs="json"
                        />
                    </FormRow>
                </AccordionSection>
            )}

            <HttpRequestFieldsAccordionSection t={t} errorSections={errorSections} draft={draft} set={set} blockPrivateTargets={blockPrivateTargets} />

            <AccordionSection
                stepType="http_request" sectionKey="advanced" title={t('automations.http_request_fields.advanced', 'Advanced')}
                defaultOpen={hasAdvanced}
                forceOpen={errorSections.has('advanced')}
                hasContent={hasAdvanced}
            >
                <ForEachSection draft={draft} set={set} groups={groups} onFocusField={onFocusField} />
                <HttpRetry method={method} draft={draft} set={set} />
                <AskOnceRow
                    draft={draft} set={set}
                    label={t('automations.http_request_fields.ask_this_service_only_once_per', 'Ask this service only once per run')}
                    disabled={askOnce.disabled}
                    disabledReason={askOnce.disabledReason}
                />
                <CacheIntoRow
                    draft={draft} set={set} catalog={catalog}
                    disabled={cacheInto.disabled}
                    disabledReason={cacheInto.disabledReason}
                />
            </AccordionSection>
        </>
    );
}

export { HttpRequestFields };

function HttpRetry({ method, draft, set }: { method: string; draft: FormRecord; set: (key: string, value: unknown) => void }) {
    const { t } = useTranslation();
    const writes = HTTP_WRITE_METHODS.has(method);
    if (writes && draft.acceptedStatuses != null) {
        return <p className="text-xs text-[var(--text-secondary)]">{t('automation_actions.http.writes', 'Automatic retries are off for this method to prevent duplicate changes.')}</p>;
    }
    return <>
        <RetrySection draft={draft} set={set} />
        {writes && <p className="text-xs text-amber-700 dark:text-amber-400">{t('automation_actions.http.legacy_writes', 'This request can repeat a write after a timeout. Select a response policy to prevent duplicate changes.')}</p>}
    </>;
}

function hasOptions(draft: FormRecord) {
    return !!draft.httpPagination || draft.acceptedStatuses != null || !!draft.encodeUrlValues || (draft.timeoutMs != null && draft.timeoutMs !== 10000)
        || !!(draft.parseResponse && draft.parseResponse !== 'auto');
}

    function HttpRequestFieldsAccordionSection({ t, errorSections, draft, set, blockPrivateTargets }: { t: (key: string | undefined, fallbackOrParams?: string | TranslateParams, params?: TranslateParams | null) => string; errorSections: Set<string>; draft: FormRecord; set: (key: string, value: unknown) => void; blockPrivateTargets: boolean; }) {
        return <AccordionSection stepType="http_request" sectionKey="options" title={t('automations.http_request_fields.options', 'Options')} forceOpen={errorSections.has('options')} hasContent={hasOptions(draft)}>
            <FormRow label={t('automations.http_request_fields.timeout_ms', 'Timeout (ms)')}>
                <input
                    type="number"
                    min={1000}
                    max={60000}
                    step={500}
                    value={draft.timeoutMs ?? 10000}
                    onChange={(e) => set('timeoutMs', Number(e.target.value))}
                    className={inputClass()} />
            </FormRow>
            {/* `body` is always the raw text. `data` is the same thing
            parsed, and it is what a later step binds a LIST to — so
            this control decides whether the response is usable as a
            table at all. */}
            {!draft.sendWaitCallback && <FormRow
                label={t('automations.http_request_fields.response', 'Response')}
                hint={t('automations.http_request_fields.a_json_answer_is_also_offered', 'A JSON answer is also offered parsed, as `data`, so a later step can work through it as a list.')}
            >
                <select
                    value={draft.parseResponse || 'auto'}
                    onChange={(e) => set('parseResponse', e.target.value)}
                    className={inputClass()}
                >
                    <option value="auto">{t('automations.http_request_fields.read_json_automatically', 'Read JSON automatically')}</option>
                    <option value="always">{t('automations.http_request_fields.always_read_it_as_json', 'Always read it as JSON')}</option>
                    <option value="never">{t('automations.http_request_fields.leave_it_as_plain_text', 'Leave it as plain text')}</option>
                </select>
                <div className="text-xs text-[var(--text-tertiary)] mt-1">
                    {t('automations.http_request_fields.pick_always_when_the_service_sends', 'Pick “always” when the service sends JSON but labels it as text.')}
                </div>
            </FormRow>}
            <HttpResponseOptions draft={draft} set={set} />
            <label className="flex items-start gap-2 text-sm text-[var(--text-primary)]">
                <input type="checkbox" className="mt-1" checked={!!draft.encodeUrlValues} onChange={(e) => set('encodeUrlValues', e.target.checked)} />
                {t('automation_actions.http.encode', 'Encode each mapped URL value and reject empty or relative path segments.')}
            </label>
            <FormRow label={t('automations.http_request_fields.security', 'Security')}>
                <label className="flex items-center gap-2 text-sm text-[var(--text-primary)]">
                    <input
                        type="checkbox"
                        checked={blockPrivateTargets}
                        onChange={(e) => set('blockPrivateTargets', e.target.checked)} />
                    {t('automations.http_request_fields.block_requests_to_private_internal_network', 'Block requests to private/internal network addresses')}
                </label>
                <div className="text-xs text-[var(--text-tertiary)] mt-1">
                    {t('automations.http_request_fields.recommended_on_only_turn_this_off', 'Recommended: on. Only turn this off if this step specifically needs to reach an internal service (e.g. on your own self-hosted network) — disabling it lets this step reach localhost, private IP ranges, and cloud metadata endpoints.')}
                </div>
            </FormRow>
        </AccordionSection>;
    }
