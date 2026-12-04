import { Check, Copy } from 'lucide-react';
import { useCallback, useState } from 'react';
import type { ReactNode } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import AiTranslateControl, { AiTranslateResult } from './AiTranslateControl';
import { LANGUAGES_API } from './useLanguages';
import useAiTranslate, { translateRequest } from '@/hooks/useAiTranslate';
import { useTranslation } from '@/hooks/useTranslation';
import { getLanguages, sendLanguagesJson } from '@/api/languages';
import { logger } from '@/utils/logger';
import useAdjustOnChange from '@/hooks/useAdjustOnChange';
import SaveStatus from '@/components/shared/SaveStatus';
import { Button } from '@/ui/Button';
import { cx, FOCUS_RING_INSET, TEXT_MD, TEXT_SM, TEXT_XS } from '@/ui/cx';
import { FIELD } from '@/ui/fields';
import ProgressFill from './ProgressFill';

/** GET /api/languages/:locale/prompts */
interface PromptData {
    promptIds?: string[];
    categories?: Record<string, string[]>;
    labels?: Record<string, string>;
    defaults?: Record<string, string>;
    translations?: Record<string, string>;
    stats?: { translated?: number; total?: number; missing?: number };
}

const pct = (translated: number | undefined, total: number | undefined) =>
    (total || 0) > 0 ? Math.round(((translated || 0) / (total as number)) * 100) : 0;

interface PromptListProps {
    data: PromptData;
    translations: Record<string, string>;
    selectedPrompt: string | null;
    onSelect: (id: string) => void;
}

/** Left: the prompts by category, each marked translated or not. */
function PromptList({ data, translations, selectedPrompt, onSelect }: PromptListProps) {
    const { t } = useTranslation();
    const labels = data.labels || {};
    const stats = data.stats || {};
    return (
        <div className="w-56 shrink-0 overflow-y-auto rounded-[var(--ui-radius-lg)] border border-[var(--ui-border)] [scrollbar-width:thin]">
            <div className="border-b border-[var(--ui-border)] px-3 py-2">
                <span className={cx('text-[var(--ui-text-muted)]', TEXT_SM)}>
                    {t('admin_languages.prompt_stats', '{translated} / {total} translated', { translated: stats.translated || 0, total: stats.total || 0 })}
                </span>
            </div>
            {Object.entries(data.categories || {}).map(([cat, ids]) => (
                <div key={cat} className="p-1">
                    <div className={cx('px-2 pb-1 pt-2 font-medium text-[var(--ui-text-subtle)]', TEXT_XS)}>{cat}</div>
                    {ids.map(id => {
                        const active = selectedPrompt === id;
                        return (
                            <button
                                key={id}
                                type="button"
                                onClick={() => onSelect(id)}
                                aria-current={active ? 'true' : undefined}
                                className={cx(
                                    'flex h-8 w-full items-center gap-2 rounded-[var(--ui-radius-md)] px-2 text-left transition-colors',
                                    active ? 'bg-[var(--ui-bg-selected)] font-medium text-[var(--ui-text)]' : 'text-[var(--ui-text-muted)] hover:bg-[var(--ui-bg-hover)] hover:text-[var(--ui-text)]',
                                    TEXT_MD, FOCUS_RING_INSET,
                                )}
                            >
                                <span className="flex-1 truncate">{labels[id] || id}</span>
                                {translations[id] ? (
                                    <Check className="size-4 shrink-0 text-[var(--ui-success)]" aria-hidden="true" />
                                ) : (
                                    <span className="size-1.5 shrink-0 rounded-full bg-[var(--ui-text-subtle)] opacity-60" aria-hidden="true" />
                                )}
                            </button>
                        );
                    })}
                </div>
            ))}
        </div>
    );
}

interface PromptSideBySideProps {
    locale: string;
    label: string;
    defaultText: string;
    editText: string;
    setEditText: (v: string) => void;
    saveState: 'idle' | 'saving' | 'saved' | 'error';
    savedAt: Date | null;
    onSave: () => void;
}

/** Right: the English default (read-only) next to the editable translation. */
function PromptSideBySide({ locale, label, defaultText, editText, setEditText, saveState, savedAt, onSave }: PromptSideBySideProps) {
    const { t } = useTranslation();
    return (
        <div className="flex min-w-0 flex-1 flex-col gap-3 overflow-hidden">
            <div className="flex shrink-0 flex-wrap items-center justify-between gap-2">
                <h3 className="m-0 text-[length:var(--ui-text-lg)] font-semibold leading-[var(--ui-leading-lg)] text-[var(--ui-text)]">{label}</h3>
                <div className="flex items-center gap-2">
                    <SaveStatus saveState={saveState} lastSavedAt={savedAt} onRetry={onSave} />
                    <Button
                        variant="secondary"
                        size="sm"
                        icon={Copy}
                        onClick={() => setEditText(defaultText)}
                        title={t('admin_languages.copy_default_title', 'Copy English default into editor')}
                    >
                        {t('admin_languages.copy_default', 'Copy Default')}
                    </Button>
                    <Button variant="primary" size="sm" onClick={onSave} busy={saveState === 'saving'}>
                        {t('admin_languages.save', 'Save')}
                    </Button>
                </div>
            </div>

            <div className="flex min-h-0 flex-1 gap-3 overflow-hidden">
                <PromptColumn
                    label={t('admin_languages.english_default', 'English Default')}
                    count={t('admin_languages.chars', '{n} chars', { n: defaultText.length })}
                >
                    <textarea
                        value={defaultText}
                        readOnly
                        className={cx(FIELD, 'h-auto w-full flex-1 resize-none bg-[var(--ui-bg-subtle)] py-2 font-mono text-[var(--ui-text-muted)] [scrollbar-width:thin]')}
                    />
                </PromptColumn>
                <PromptColumn
                    label={t('admin_languages.translation_locale', 'Translation ({locale})', { locale: locale.toUpperCase() })}
                    count={t('admin_languages.chars', '{n} chars', { n: editText.length })}
                >
                    <textarea
                        value={editText}
                        onChange={e => setEditText(e.target.value)}
                        placeholder={t('admin_languages.enter_translation', 'Enter translation...')}
                        className={cx(FIELD, 'h-auto w-full flex-1 resize-none py-2 font-mono [scrollbar-width:thin]')}
                    />
                </PromptColumn>
            </div>
        </div>
    );
}

/** One side of the side-by-side: a quiet label, the text area, its length. */
function PromptColumn({ label, count, children }: { label: string; count: string; children: ReactNode }) {
    return (
        <div className="flex min-w-0 flex-1 flex-col gap-1 overflow-hidden">
            <div className={cx('font-medium text-[var(--ui-text-subtle)]', TEXT_XS)}>{label}</div>
            {children}
            <div className={cx('text-[var(--ui-text-subtle)]', TEXT_XS)}>{count}</div>
        </div>
    );
}

const NO_TRANSLATIONS: Record<string, string> = {};

/** The picked prompt, or until one is picked the first one the server lists. */
function shownPrompt(picked: string | null, data: PromptData | null): string | null {
    return picked || data?.promptIds?.[0] || null;
}

/** One locale's prompts and their translations; a save writes the translation into the cached read. */
function usePromptTranslations(locale: string, onSaved: (ok: boolean) => void) {
    const queryClient = useQueryClient();
    const key = ['languages', locale, 'prompts'] as const;
    const query = useQuery<PromptData>({
        queryKey: key,
        staleTime: 0,
        retry: false,
        queryFn: async () => (await getLanguages(`${locale}/prompts`)).json(),
    });
    const { refetch } = query;
    const fetchData = useCallback(() => { void refetch(); }, [refetch]);
    const save = useMutation({
        mutationFn: async ({ promptId, text }: { promptId: string; text: string }) => {
            const res = await sendLanguagesJson('PUT', `${locale}/prompts/${promptId}`, { text });
            return res.ok;
        },
        onSuccess: (ok, { promptId, text }) => {
            onSaved(ok);
            if (!ok) return;
            queryClient.setQueryData<PromptData>(key, (prev) => (prev ? { ...prev, translations: { ...prev.translations, [promptId]: text } } : prev));
        },
        onError: (err) => {
            logger.warn('prompt translation save failed', err);
            onSaved(false);
        },
    });
    return { data: query.data ?? null, translations: query.data?.translations ?? NO_TRANSLATIONS, fetchData, save };
}

/** The system prompts of one locale: pick one, translate it side by side. */
export default function PromptEditor({ locale }: { locale: string }) {
    const { t } = useTranslation();
    // When the open prompt's translation was last stored; null until a save of THIS prompt.
    const [savedAt, setSavedAt] = useState<Date | null>(null);
    const [saveFailed, setSaveFailed] = useState(false);
    const { data, translations, fetchData, save } = usePromptTranslations(locale, (ok) => {
        setSaveFailed(!ok);
        if (ok) setSavedAt(new Date());
    });
    const [pickedPrompt, setSelectedPrompt] = useState<string | null>(null);
    const selectedPrompt = shownPrompt(pickedPrompt, data);
    const [editText, setEditText] = useState('');
    // A new read refills the editor; only ANOTHER prompt starts the save status
    // over. A save writes its text into the cached read, and resetting the
    // status on that change would wipe the "Saved" it just set.
    useAdjustOnChange([selectedPrompt, translations], ([previousPrompt]) => {
        if (selectedPrompt) {
            setEditText(translations[selectedPrompt] || '');
            if (previousPrompt !== selectedPrompt) {
                setSavedAt(null);
                setSaveFailed(false);
            }
        }
    });

    const saveState = save.isPending ? 'saving' : saveFailed ? 'error' : savedAt ? 'saved' : 'idle';
    const handleSave = () => {
        if (!selectedPrompt) return;
        save.mutate({ promptId: selectedPrompt, text: editText });
    };

    const ai = useAiTranslate({
        request: (tier) => translateRequest(`${LANGUAGES_API}/${locale}/ai-translate-prompts`, tier),
        onReload: fetchData,
    });

    if (!data) return <div className={cx('flex h-full items-center justify-center text-[var(--ui-text-muted)]', TEXT_MD)}>{t('common.loading', 'Loading...')}</div>;

    const stats = data.stats || {};

    return (
        <div className="flex h-full flex-col gap-3 overflow-hidden pt-4">
            {locale !== 'en' && (
                <div className="flex shrink-0 flex-wrap items-center gap-4">
                    <ProgressFill percent={pct(stats.translated, stats.total)} />
                    <span className={cx('shrink-0 tabular-nums text-[var(--ui-text-muted)]', TEXT_SM)}>
                        {stats.translated || 0} / {stats.total || 0} ({pct(stats.translated, stats.total)}%)
                    </span>
                    <AiTranslateControl tier={ai.tier} onTierChange={ai.setTier} onTranslate={ai.run} translating={ai.translating} missing={stats.missing} />
                </div>
            )}
            <AiTranslateResult result={ai.result} />

            <div className="flex min-h-0 flex-1 gap-4 overflow-hidden">
                <PromptList data={data} translations={translations} selectedPrompt={selectedPrompt} onSelect={setSelectedPrompt} />
                {selectedPrompt ? (
                    <PromptSideBySide
                        locale={locale}
                        label={(data.labels || {})[selectedPrompt] || selectedPrompt}
                        defaultText={(data.defaults || {})[selectedPrompt] || ''}
                        editText={editText}
                        setEditText={setEditText}
                        saveState={saveState}
                        savedAt={savedAt}
                        onSave={handleSave}
                    />
                ) : (
                    <div className="flex flex-1 items-center justify-center text-[var(--ui-text-muted)]">
                        <p className={cx('m-0', TEXT_MD)}>{t('admin_languages.select_prompt', 'Select a prompt to translate')}</p>
                    </div>
                )}
            </div>
        </div>
    );
}
