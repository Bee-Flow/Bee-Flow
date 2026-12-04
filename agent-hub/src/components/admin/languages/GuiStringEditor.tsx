import { useCallback, useDeferredValue, useMemo, useRef, useState } from 'react';
import AiTranslateControl, { AiTranslateResult } from './AiTranslateControl';
import GuiStringRow from './GuiStringRow';
import { LANGUAGES_API } from './useLanguages';
import { filterKeys, GUI_PAGE_SIZE, lastPageOffset, useGuiStrings, type FilterState, type GuiStats, type ShowOnly } from './guiStrings';
import useAiTranslate, { translateRequest } from '@/hooks/useAiTranslate';
import { useTranslation } from '@/hooks/useTranslation';
import Pager from '@/components/shared/Pager';
import { cx, TEXT_MD, TEXT_SM } from '@/ui/cx';
import { SearchField, Select } from '@/ui/fields';
import ProgressFill from './ProgressFill';

const TH = cx('border-b border-[var(--ui-border)] px-3 py-2 text-left font-medium text-[var(--ui-text-muted)]', TEXT_SM);

interface GuiFiltersProps extends FilterState {
    setSearch: (v: string) => void;
    setNamespace: (v: string) => void;
    setShowOnly: (v: ShowOnly) => void;
    namespaces: string[];
    keyCount: number;
    stats: GuiStats;
}

function GuiFilters({ search, setSearch, namespace, setNamespace, showOnly, setShowOnly, namespaces, keyCount, stats }: GuiFiltersProps) {
    const { t } = useTranslation();
    return (
        <div className="flex shrink-0 flex-wrap items-center gap-2">
            <SearchField value={search} onChange={setSearch} label={t('admin_languages.search_keys', 'Search keys or values...')} wrapperClassName="min-w-48 flex-1" />
            <Select value={namespace} onChange={e => setNamespace(e.target.value)} wrapperClassName="w-48">
                <option value="all">{t('admin_languages.all_sections', 'All Sections')}</option>
                {namespaces.map(ns => <option key={ns} value={ns}>{ns}</option>)}
            </Select>
            <Select value={showOnly} onChange={e => setShowOnly(e.target.value as ShowOnly)} wrapperClassName="w-44">
                <option value="all">{t('admin_languages.filter_all', 'All ({n})', { n: keyCount })}</option>
                <option value="missing">{t('admin_languages.filter_missing', 'Missing ({n})', { n: stats.missing || 0 })}</option>
                <option value="translated">{t('admin_languages.filter_translated', 'Translated ({n})', { n: stats.translated || 0 })}</option>
            </Select>
        </div>
    );
}

/**
 * The filter, the page of the filtered list on screen, and the rows edited
 * since the filter last changed. Any filter change starts at the first page
 * and forgets the edited rows; a save changes neither, so the row just edited
 * stays where it was (see filterKeys for why it also stays under Missing).
 */
function useGuiTable(index: Parameters<typeof filterKeys>[0], translations: Record<string, string>) {
    const [search, setSearchValue] = useState('');
    const [namespace, setNamespaceValue] = useState('all');
    const [showOnly, setShowOnlyValue] = useState<ShowOnly>('all');
    const [offset, setOffset] = useState(0);
    const [kept, setKept] = useState<ReadonlySet<string>>(() => new Set());
    // Typing stays at keyboard speed; the filter over every key follows a moment later.
    const deferredSearch = useDeferredValue(search);
    const restart = () => { setOffset(0); setKept(new Set()); };
    const setSearch = (v: string) => { setSearchValue(v); restart(); };
    const setNamespace = (v: string) => { setNamespaceValue(v); restart(); };
    const setShowOnly = (v: ShowOnly) => { setShowOnlyValue(v); restart(); };
    const keep = useCallback((key: string) => setKept(prev => (prev.has(key) ? prev : new Set(prev).add(key))), []);

    const filteredKeys = useMemo(
        () => filterKeys(index, translations, { search: deferredSearch, namespace, showOnly }, kept),
        [index, translations, deferredSearch, namespace, showOnly, kept],
    );
    // A list that shrank under the current page shows its last page.
    const at = Math.min(offset, lastPageOffset(filteredKeys.length));
    const pageKeys = filteredKeys.slice(at, at + GUI_PAGE_SIZE);
    return { search, setSearch, namespace, setNamespace, showOnly, setShowOnly, filteredKeys, pageKeys, at, setOffset, keep };
}

interface GuiTableProps {
    table: ReturnType<typeof useGuiTable>;
    defaults: Record<string, string>;
    translations: Record<string, string>;
    savedKey: string | null;
    onSave: (key: string, value: string) => void;
    isEnglish: boolean;
}

/** One page of the filtered keys, with the pager under it; a page change scrolls back to the top. */
function GuiTable({ table, defaults, translations, savedKey, onSave, isEnglish }: GuiTableProps) {
    const { t } = useTranslation();
    const scrollRef = useRef<HTMLDivElement>(null);
    const goTo = (next: number) => {
        table.setOffset(next);
        scrollRef.current?.scrollTo?.({ top: 0 });
    };
    return (
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-[var(--ui-radius-lg)] border border-[var(--ui-border)]">
            <div ref={scrollRef} className="min-h-0 flex-1 overflow-y-auto [scrollbar-width:thin]">
                <table className="w-full table-fixed">
                    <thead className="sticky top-0 z-10 bg-[var(--ui-bg-subtle)]">
                        <tr>
                            <th className={cx(TH, 'w-1/4')}>{t('admin_languages.col_key', 'Key')}</th>
                            <th className={cx(TH, 'w-[37.5%]')}>{t('admin_languages.english_default', 'English Default')}</th>
                            <th className={cx(TH, 'w-[37.5%]')}>{t('admin_languages.col_translation', 'Translation')}</th>
                        </tr>
                    </thead>
                    <tbody>
                        {table.pageKeys.map(key => (
                            <GuiStringRow
                                key={key}
                                stringKey={key}
                                defaultValue={defaults[key]}
                                translation={translations[key] || ''}
                                onSave={onSave}
                                isSaved={savedKey === key}
                                isEnglish={isEnglish}
                            />
                        ))}
                        {table.filteredKeys.length === 0 && (
                            <tr><td colSpan={3} className={cx('py-8 text-center text-[var(--ui-text-muted)]', TEXT_MD)}>{t('admin_languages.no_keys', 'No matching keys')}</td></tr>
                        )}
                    </tbody>
                </table>
            </div>
            <Pager
                offset={table.at}
                limit={GUI_PAGE_SIZE}
                total={table.filteredKeys.length}
                onOffset={goTo}
                testId="gui-strings-pager"
                className="shrink-0 border-t border-[var(--ui-border)]"
            />
        </div>
    );
}

/**
 * GUI translate hits two endpoints in parallel (GUI strings + system prompts)
 * and folds the prompt count into the success message; the other sub-panels
 * translate a single endpoint (see useAiTranslate).
 */
function useGuiAiTranslate(locale: string, reload: () => void) {
    const { t } = useTranslation();
    return useAiTranslate({
        request: async (tier) => {
            const [result, promptResult] = await Promise.all([
                translateRequest(`${LANGUAGES_API}/${locale}/ai-translate`, tier),
                // Don't fail GUI translation if prompts fail.
                translateRequest(`${LANGUAGES_API}/${locale}/ai-translate-prompts`, tier).catch(() => null),
            ]);
            if (result.success && promptResult?.success && (promptResult.translated as number) > 0) {
                return { ...result, message: t('admin_languages.ai_plus_prompts', '{message} + {n} system prompts', { message: result.message, n: promptResult.translated }) };
            }
            return result;
        },
        onReload: reload,
    });
}

/** Every GUI string of one locale, filterable over the whole set, a page at a time, edited inline. */
export default function GuiStringEditor({ locale }: { locale: string }) {
    const { t } = useTranslation();
    const { data, defaults, index, translations, savedKey, reload, saveTranslation } = useGuiStrings(locale);
    const table = useGuiTable(index, translations);
    const { keep } = table;
    const onSave = useCallback((key: string, value: string) => {
        keep(key);
        saveTranslation(key, value);
    }, [keep, saveTranslation]);
    const ai = useGuiAiTranslate(locale, reload);

    if (!data) return <div className={cx('flex h-full items-center justify-center text-[var(--ui-text-muted)]', TEXT_MD)}>{t('common.loading', 'Loading...')}</div>;

    const stats = data.stats || {};

    return (
        <div className="flex h-full flex-col gap-3 overflow-hidden pt-4">
            <div className="flex shrink-0 flex-wrap items-center gap-4">
                <ProgressFill percent={stats.progress || 0} />
                <span className={cx('shrink-0 tabular-nums text-[var(--ui-text-muted)]', TEXT_SM)}>
                    {stats.translated || 0} / {stats.total || 0} ({stats.progress || 0}%)
                </span>
                {locale !== 'en' && (
                    <AiTranslateControl tier={ai.tier} onTierChange={ai.setTier} onTranslate={ai.run} translating={ai.translating} missing={stats.missing} />
                )}
            </div>
            <AiTranslateResult result={ai.result} />

            <GuiFilters
                search={table.search} setSearch={table.setSearch}
                namespace={table.namespace} setNamespace={table.setNamespace}
                showOnly={table.showOnly} setShowOnly={table.setShowOnly}
                namespaces={data.namespaces || []}
                keyCount={index.length}
                stats={stats}
            />

            <GuiTable table={table} defaults={defaults} translations={translations} savedKey={savedKey} onSave={onSave} isEnglish={locale === 'en'} />
        </div>
    );
}
