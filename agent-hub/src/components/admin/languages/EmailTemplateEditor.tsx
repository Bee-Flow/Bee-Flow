import { AlertCircle, Check, RotateCcw, Send } from 'lucide-react';
import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import useDebouncedValue from '@/hooks/useDebouncedValue';
import AiTranslateControl, { AiTranslateResult } from './AiTranslateControl';
import useAiTranslate, { translateRequest } from '@/hooks/useAiTranslate';
import { useTranslation } from '@/hooks/useTranslation';
import type { TranslateFn } from '@/hooks/useTranslation';
import { LANGUAGES_API, getLanguages, sendLanguagesJson } from '@/api/languages';
import { errorMessage } from '@/utils/caughtError';
import { logger } from '@/utils/logger';
import SaveStatus from '@/components/shared/SaveStatus';
import { Button } from '@/ui/Button';
import { cx, TEXT_MD, TEXT_SM, TEXT_XS } from '@/ui/cx';
import { FIELD, TextField } from '@/ui/fields';
import { SegmentedControl } from '@/ui/SegmentedControl';

// Structured-field editor for the verification + welcome emails, per locale.
// Fields are plain text rendered into the branded shell; a live preview shows
// exactly what recipients will see. Empty field = fall back to the English
// default.

type Fields = Record<string, string>;

/** GET /api/languages/:locale/email-templates */
interface EmailTemplatesData {
    templateIds?: string[];
    fields?: string[];
    labels?: Record<string, string>;
    /** This locale's raw overrides per template. */
    templates?: Record<string, Fields>;
    defaults?: Record<string, Fields>;
    variables?: Record<string, string[]>;
    stats?: { missing?: number };
}

/** A quiet label over a block: sentence case, 12 px. */
const GROUP_LABEL = cx('font-medium text-[var(--ui-text-subtle)]', TEXT_XS);

const getFieldMeta = (t: TranslateFn): Record<string, { label: string; type: 'input' | 'textarea' }> => ({
    subject: { label: t('admin_languages.field_subject', 'Subject'), type: 'input' },
    title: { label: t('admin_languages.field_title', 'Title (header)'), type: 'input' },
    intro: { label: t('admin_languages.field_intro', 'Intro / greeting'), type: 'input' },
    body: { label: t('admin_languages.field_body', 'Body'), type: 'textarea' },
    ctaLabel: { label: t('admin_languages.field_ctalabel', 'Button label'), type: 'input' },
});

/**
 * The templates, the selected one's fields, save, and the debounced live
 * preview of the current (unsaved) edits.
 */
function useEmailTemplates(locale: string) {
    const queryClient = useQueryClient();
    const [selected, setSelected] = useState('verification');
    const [fields, setFields] = useState<Fields>({});
    // When the open template was last stored, and whether the last save failed.
    const [savedAt, setSavedAt] = useState<Date | null>(null);
    const [saveFailed, setSaveFailed] = useState(false);
    const [previewHtml, setPreviewHtml] = useState('');

    // The reload is also the AI control's onReload, so it reads the template
    // that is selected at call time rather than being rebuilt per selection.
    const selectedRef = useRef(selected);
    useEffect(() => { selectedRef.current = selected; }, [selected]);
    const key = ['languages', locale, 'email-templates'] as const;
    const query = useQuery<EmailTemplatesData>({
        queryKey: key,
        staleTime: 0,
        retry: false,
        queryFn: async () => {
            const d: EmailTemplatesData = await (await getLanguages(`${locale}/email-templates`)).json();
            // Prefill with this locale's raw overrides; empty = use default (shown as placeholder).
            setFields({ ...(d.templates?.[selectedRef.current] || {}) });
            return d;
        },
    });
    const data = query.data ?? null;
    const { refetch } = query;
    const fetchData = useCallback(() => { void refetch(); }, [refetch]);

    // Debounced live preview reflecting current (unsaved) edits; a failed or empty answer keeps the last preview.
    const previewOf = useDebouncedValue(JSON.stringify({ selected, fields }), 400);
    useQuery<string | null>({
        queryKey: ['languages', locale, 'emailPreview', previewOf],
        enabled: !!data,
        staleTime: 0,
        gcTime: 0,
        retry: false,
        queryFn: async () => {
            const { selected: id, fields: shown } = JSON.parse(previewOf) as { selected: string; fields: Fields };
            try {
                const d: { html?: string } = await (await sendLanguagesJson('POST', `${locale}/email-templates/${id}/preview`, { fields: shown })).json();
                if (d.html) setPreviewHtml(d.html);
                return d.html || null;
            } catch {
                return null;
            }
        },
    });

    const save = useMutation({
        mutationFn: async () => {
            const res = await sendLanguagesJson('PUT', `${locale}/email-templates`, { templateId: selected, fields });
            return res.ok ? res.json() : null;
        },
        onSuccess: (d: { templates?: EmailTemplatesData['templates'] } | null) => {
            setSaveFailed(!d);
            if (!d) return;
            queryClient.setQueryData<EmailTemplatesData>(key, (prev) => ({ ...prev, templates: d.templates }));
            setSavedAt(new Date());
        },
        onError: (err) => {
            logger.debug('email template save failed', err);
            setSaveFailed(true);
        },
    });
    const saveState = save.isPending ? 'saving' : saveFailed ? 'error' : savedAt ? 'saved' : 'idle';
    const handleSave = () => save.mutate();
    /** A different template is open: its save status starts over. */
    const resetSaveStatus = () => { setSavedAt(null); setSaveFailed(false); };

    return { data, selected, setSelected, fields, setFields, saveState, savedAt, resetSaveStatus, previewHtml, fetchData, handleSave };
}

/** Send the selected template (with its saved text) to an address. */
function TestEmailSender({ locale, selected, result, setResult }: {
    locale: string;
    selected: string;
    result: { ok?: boolean; error?: string } | null;
    setResult: (r: { ok?: boolean; error?: string } | null) => void;
}) {
    const { t } = useTranslation();
    const [testRecipient, setTestRecipient] = useState('');
    const [testing, setTesting] = useState(false);
    const inputId = useId();

    const handleTest = async () => {
        if (!testRecipient.trim()) return;
        setTesting(true);
        setResult(null);
        try {
            const res = await sendLanguagesJson('POST', `${locale}/email-templates/${selected}/test`, { testRecipient: testRecipient.trim() });
            const d = await res.json();
            setResult(res.ok ? { ok: true } : { error: d.error || t('admin_languages.email_error_send', 'Failed to send') });
        } catch (err) {
            setResult({ error: errorMessage(err) });
        }
        setTesting(false);
    };

    return (
        <div className="flex flex-col gap-2 border-t border-[var(--ui-border)] pt-4">
            <label htmlFor={inputId} className={cx('font-medium text-[var(--ui-text)]', TEXT_SM)}>{t('admin_languages.send_test_email', 'Send a test email')}</label>
            <div className="flex items-center gap-2">
                <TextField
                    id={inputId}
                    type="email"
                    value={testRecipient}
                    onChange={e => setTestRecipient(e.target.value)}
                    placeholder="you@example.com"
                    className="flex-1"
                />
                <Button variant="secondary" icon={Send} busy={testing} disabled={!testRecipient.trim()} onClick={handleTest}>
                    {t('admin_languages.send_test', 'Send test')}
                </Button>
            </div>
            {result && (
                <div className={cx('flex items-center gap-1.5', result.error ? 'text-[var(--ui-danger)]' : 'text-[var(--ui-success)]', TEXT_SM)} role={result.error ? 'alert' : 'status'}>
                    {result.error ? (<><AlertCircle className="size-4" aria-hidden="true" /> {result.error}</>) : (<><Check className="size-4" aria-hidden="true" /> {t('admin_languages.test_sent', 'Test email sent')}</>)}
                </div>
            )}
        </div>
    );
}

/** One template field; empty means the English default (shown as placeholder). */
function TemplateField({ fieldKey, value, placeholder, onChange }: { fieldKey: string; value: string; placeholder: string; onChange: (v: string) => void }) {
    const { t } = useTranslation();
    const meta = getFieldMeta(t)[fieldKey] || { label: fieldKey, type: 'input' };
    const id = useId();
    return (
        <div className="flex flex-col gap-1">
            <div className="flex min-h-7 items-center justify-between gap-2">
                <label htmlFor={id} className={cx('font-medium text-[var(--ui-text)]', TEXT_SM)}>{meta.label}</label>
                {value && (
                    <Button variant="ghost" size="sm" icon={RotateCcw} onClick={() => onChange('')} title={t('admin_languages.reset_title', 'Reset to default')}>
                        {t('admin_languages.reset', 'Reset')}
                    </Button>
                )}
            </div>
            {meta.type === 'textarea' ? (
                <textarea
                    id={id}
                    value={value}
                    onChange={e => onChange(e.target.value)}
                    placeholder={placeholder}
                    rows={5}
                    className={cx(FIELD, 'h-auto w-full resize-y py-2')}
                />
            ) : (
                <TextField
                    id={id}
                    value={value}
                    onChange={e => onChange(e.target.value)}
                    placeholder={placeholder}
                    className="w-full"
                />
            )}
        </div>
    );
}

function EmailPreview({ html }: { html: string }) {
    const { t } = useTranslation();
    return (
        <div className="flex min-w-0 flex-1 flex-col gap-1 overflow-hidden">
            <div className={GROUP_LABEL}>{t('admin_languages.live_preview', 'Live preview')}</div>
            {/* The email's own canvas colour, not the theme: the preview shows what a recipient sees. */}
            <div className="flex-1 overflow-hidden rounded-[var(--ui-radius-lg)] border border-[var(--ui-border)] [background:#f5f5f5]">
                <iframe
                    title={t('admin_languages.email_preview', 'Email preview')}
                    srcDoc={html}
                    sandbox=""
                    className="w-full h-full [border:none] [background:#f5f5f5]"
                />
            </div>
        </div>
    );
}

/** The verification and welcome emails of one locale, with a live preview and a test send. */
export default function EmailTemplateEditor({ locale }: { locale: string }) {
    const { t } = useTranslation();
    const { data, selected, setSelected, fields, setFields, saveState, savedAt, resetSaveStatus, previewHtml, fetchData, handleSave } = useEmailTemplates(locale);
    const [testResult, setTestResult] = useState<{ ok?: boolean; error?: string } | null>(null);

    // When switching template, repopulate from the loaded overrides.
    const [shownTemplate, setShownTemplate] = useState(selected);
    if (shownTemplate !== selected) {
        setShownTemplate(selected);
        if (data) setFields({ ...(data.templates?.[selected] || {}) });
        resetSaveStatus();
        setTestResult(null);
    }

    const ai = useAiTranslate({
        request: (tier) => translateRequest(`${LANGUAGES_API}/${locale}/ai-translate-emails`, tier),
        onReload: fetchData,
    });

    if (!data) return <div className={cx('flex h-full items-center justify-center text-[var(--ui-text-muted)]', TEXT_MD)}>{t('common.loading', 'Loading...')}</div>;

    const defaults = data.defaults?.[selected] || {};
    const labels = data.labels || {};
    const variables = data.variables?.[selected] || [];
    const setField = (key: string, val: string) => setFields(prev => ({ ...prev, [key]: val }));

    return (
        <div className="flex h-full flex-col gap-3 overflow-hidden pt-4">
            <div className="flex shrink-0 flex-wrap items-center gap-2">
                <SegmentedControl
                    options={(data.templateIds || []).map(id => ({ id, label: labels[id] || id }))}
                    value={selected}
                    onChange={setSelected}
                    label={t('admin_languages.tab_emails', 'Email Templates')}
                />
                {locale !== 'en' && (
                    <AiTranslateControl
                        className="ml-auto flex items-center gap-2"
                        tier={ai.tier}
                        onTierChange={ai.setTier}
                        onTranslate={ai.run}
                        translating={ai.translating}
                        missing={data.stats?.missing}
                        showCount={false}
                    />
                )}
            </div>
            <AiTranslateResult result={ai.result} />

            <div className="flex min-h-0 flex-1 gap-6 overflow-hidden">
                <div className="flex min-w-0 flex-1 flex-col gap-4 overflow-y-auto pr-1 [scrollbar-width:thin]">
                    {variables.length > 0 && (
                        <div className="flex flex-wrap items-center gap-1.5">
                            <span className={cx('text-[var(--ui-text-muted)]', TEXT_XS)}>{t('platform_panels.email_variables', 'Variables:')}</span>
                            {variables.map(v => (
                                <code key={v} className={cx('rounded-[var(--ui-radius-sm)] bg-[var(--ui-bg-subtle)] px-1.5 py-0.5 text-[var(--ui-text-muted)]', TEXT_XS)}>{`{{${v}}}`}</code>
                            ))}
                        </div>
                    )}
                    {(data.fields || []).map(key => (
                        <TemplateField key={key} fieldKey={key} value={fields[key] ?? ''} placeholder={defaults[key] || ''} onChange={(v) => setField(key, v)} />
                    ))}

                    <div className="flex flex-wrap items-center gap-2">
                        <Button variant="primary" onClick={handleSave} busy={saveState === 'saving'}>
                            {t('admin_languages.save', 'Save')}
                        </Button>
                        <SaveStatus saveState={saveState} lastSavedAt={savedAt} onRetry={handleSave} />
                    </div>

                    <TestEmailSender locale={locale} selected={selected} result={testResult} setResult={setTestResult} />
                </div>

                <EmailPreview html={previewHtml} />
            </div>
        </div>
    );
}
