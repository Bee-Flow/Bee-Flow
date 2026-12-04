import { Check, Pencil, Download, AlertCircle, Sparkles } from 'lucide-react';
import React, { useState, useCallback, useId, useMemo } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { iconPackKeys, useIconPackListQuery, type IconPackList } from '@/api/queries/iconPacks';
import { TranslateParams, useTranslation } from '@/hooks/useTranslation';
import { useComposerOrgSettings } from '@/api/queries/composerSettings';
import IconPickerModal from '@/components/icons/IconPickerModal';
import useConfirm from '@/components/shared/useConfirm';
import type { CustomIcon } from '@/hooks/useIconPack';
import type { BulkGenerateModalProps, BulkOptions, BulkResult, IconCategory, IconCellProps, IconEntry, IconPack, PackEditorProps } from './IconsEditor.types';
import { errorMessage } from '@/utils/caughtError';
import { ApiError } from '@/api/mutate';
import { apiFetch, apiRequest } from '@/api/typedRequest';
import { ALERT_ERROR, ALERT_SUCCESS } from '@/components/mcpLibrary/ui';
import { Button } from '@/ui/Button';
import { cx, FOCUS_RING, TEXT_MD, TEXT_SM, TEXT_XS } from '@/ui/cx';
import { Dialog } from '@/ui/Dialog';
import { Checkbox, FIELD, SearchField, Select } from '@/ui/fields';
import { Tag } from '@/ui/Tag';

export const PackEditor = ({ packId, categories, isActive, onExport, onPackChanged }: PackEditorProps) => {
    const { t } = useTranslation();
    const { confirm, confirmDialog } = useConfirm();
    const packsQuery = useIconPackListQuery<IconPack>();
    const qc = useQueryClient();
    const pack = packsQuery.data?.packs?.find((p: IconPack) => p.id === packId) || null;
    // An edit shows at once: the pack is changed in the list the editors share, a failure reads it again.
    const setPack = useCallback((change: (prev: IconPack | null) => IconPack | null) => {
        qc.setQueryData<IconPackList<IconPack, unknown>>(iconPackKeys.list(), (prev) => prev && {
            ...prev,
            packs: (prev.packs || []).map((p: IconPack) => (p.id === packId ? (change(p) ?? p) : p)),
        });
    }, [qc, packId]);
    const [search, setSearch] = useState('');
    const [showOnly, setShowOnly] = useState('all');
    const [editingIconKey, setEditingIconKey] = useState<string | null>(null);
    // AI generation runs on the image models the server is configured with; without one it is not offered.
    const { hasImageGen, imageModels } = useComposerOrgSettings();
    const [bulkOpen, setBulkOpen] = useState(false);
    const [bulkRunning, setBulkRunning] = useState(false);
    const [bulkResult, setBulkResult] = useState<BulkResult | null>(null);

    const refetchPacks = packsQuery.refetch;
    const fetchPack = useCallback(async () => { await refetchPacks(); }, [refetchPacks]);

    const allEntries = useMemo(() => categories.flatMap((c: IconCategory) => c.entries || []), [categories]);
    const stats = useMemo(() => {
        const total = allEntries.length;
        const customized = allEntries.filter((e: IconEntry) => (pack?.icons || {})[e.id]).length;
        return { total, customized, progress: total ? Math.round((customized / total) * 100) : 0 };
    }, [allEntries, pack]);

    const editingEntry = useMemo(
        () => allEntries.find((e: IconEntry) => e.id === editingIconKey) || null,
        [allEntries, editingIconKey]
    );

    const setIcon = useCallback(async (iconKey: string, iconData: CustomIcon | null) => {
        if (!pack) return;
        const optimistic = { ...(pack.icons || {}) };
        if (iconData === null) delete optimistic[iconKey];
        else optimistic[iconKey] = iconData;
        setPack((prev: IconPack | null) => prev ? { ...prev, icons: optimistic } : prev);
        onPackChanged({ icons: optimistic });

        try {
            const res = await apiFetch('PATCH /api/icons/{id}/icons/{key}', {
                params: { id: pack.id, key: iconKey },
                body: iconData || {},
            });
            if (!res.ok) await fetchPack();
        } catch {
            await fetchPack();
        }
    }, [pack, onPackChanged, fetchPack, setPack]);

    const handleResetAll = async () => {
        if (!(await confirm({ title: 'Remove ALL custom icons from this pack?', confirmLabel: 'Remove all', destructive: true }))) return;
        try { // nosemgrep: ajinabraham.njsscan.generic.error_disclosure.generic_error_disclosure -- browser-side console log of a failed request; nothing reaches another user or a response
            const res = await apiRequest('PUT /api/icons/{id}', {
                params: { id: (pack as IconPack).id },
                body: { icons: {} },
            }).catch((err: unknown) => {
                if (err instanceof ApiError) return null;
                throw err;
            });
            if (res) {
                setPack((prev: IconPack | null) => prev ? { ...prev, icons: {} } : prev);
                onPackChanged({ icons: {} });
            }
        } catch (e) {
            console.error(e);
        }
    };

    const runBulkGenerate = async ({ style, model, overwrite }: BulkOptions) => {
        setBulkRunning(true);
        setBulkResult(null);
        try {
            const res = await apiFetch('POST /api/icons/{id}/bulk-generate', {
                params: { id: (pack as IconPack).id },
                body: { style, model, overwrite },
            });
            const data = await res.json();
            if (res.ok) {
                setBulkResult({ ok: true, message: data.message });
                await fetchPack();
                onPackChanged({});
                setTimeout(() => setBulkResult(null), 8000);
            } else {
                setBulkResult({ ok: false, message: data.error || t('icon_gen.bulk_failed', 'Generating the icons failed.') });
            }
        } catch (e) {
            setBulkResult({ ok: false, message: errorMessage(e) });
        }
        setBulkRunning(false);
    };

    if (!pack) {
        return <div className={cx('flex flex-1 items-center justify-center text-[var(--ui-text-muted)]', TEXT_MD)}>{t('appearance.icons_editor_loading_pack', 'Loading pack...')}</div>;
    }

    return (
        <div className="flex h-full flex-col overflow-hidden">
            <PackEditorSection t={t} pack={pack} isActive={isActive} canGenerate={hasImageGen} setBulkOpen={setBulkOpen} onExport={onExport} handleResetAll={handleResetAll} />

            <div className="flex shrink-0 flex-wrap items-center gap-3 py-3">
                <div className="h-2 min-w-48 flex-1 overflow-hidden rounded-full bg-[var(--ui-bg-subtle)]">
                    {/* The width is the share of the catalogue this pack covers (data). */}
                    <div className={cx('h-full rounded-full transition-all', stats.progress >= 100 ? 'bg-[var(--ui-success)]' : 'bg-[var(--ui-primary)]')} style={{ width: `${stats.progress}%` }} />
                </div>
                <span className={cx('shrink-0 font-medium tabular-nums text-[var(--ui-text-muted)]', TEXT_SM)}>
                    {stats.customized} / {stats.total} ({stats.progress}%)
                </span>
                <SearchField
                    value={search}
                    onChange={setSearch}
                    label={t('appearance.icons_editor_search_icons', 'Search icons...')}
                    wrapperClassName="w-48"
                />
                <Select
                    value={showOnly}
                    onChange={(e: React.ChangeEvent<HTMLSelectElement>) => setShowOnly(e.target.value)}
                    wrapperClassName="w-auto"
                >
                    <option value="all">{t('appearance.icons_editor_all_total', 'All ({total})', { total: stats.total })}</option>
                    <option value="customized">{t('appearance.icons_editor_customized_customized', 'Customized ({customized})', { customized: stats.customized })}</option>
                    <option value="missing">{t('appearance.icons_editor_default', 'Default (')}{stats.total - stats.customized})</option>
                </Select>
            </div>

            {bulkResult && (
                <div className={cx('mb-2', bulkResult.ok ? ALERT_SUCCESS : ALERT_ERROR)}>
                    {bulkResult.ok ? <Check className="size-4 shrink-0" aria-hidden="true" /> : <AlertCircle className="size-4 shrink-0" aria-hidden="true" />}
                    {bulkResult.message}
                </div>
            )}

            <PackEditorSection2 categories={categories} search={search} pack={pack} showOnly={showOnly} setEditingIconKey={setEditingIconKey} />

            {editingEntry && (
                <IconPickerModal
                    isOpen
                    onClose={() => setEditingIconKey(null)}
                    iconKey={editingEntry.id}
                    iconLabel={editingEntry.label}
                    defaultEmoji={editingEntry.defaultEmoji}
                    currentCustom={(pack.icons || {})[editingEntry.id]}
                    canGenerate={hasImageGen}
                    imageModels={imageModels}
                    onApply={(data: CustomIcon | null) => {
                        setIcon(editingEntry.id, data);
                        setEditingIconKey(null);
                    }}
                />
            )}

            {hasImageGen && (
                <BulkGenerateModal
                    open={bulkOpen}
                    pack={pack}
                    imageModels={imageModels}
                    running={bulkRunning}
                    onRun={async (opts: BulkOptions) => { await runBulkGenerate(opts); setBulkOpen(false); }}
                    onClose={() => setBulkOpen(false)}
                />
            )}
            {confirmDialog}
        </div>
    );
};

const IconCell = React.memo(({ entry, custom, onClick }: IconCellProps) => {
    const { t } = useTranslation();
    const display = custom
        ? (custom.type === 'image'
            ? <img src={custom.value} alt={entry.label} className="size-6 object-contain" />
            : <span className="text-xl leading-none">{custom.value}</span>)
        : <span className="text-xl leading-none opacity-85">{entry.defaultEmoji}</span>;

    // A customised icon is tinted, a default one outlined: a tint or a border, never both.
    return (
        <button
            type="button"
            onClick={onClick}
            title={entry.label}
            className={cx(
                'group relative flex cursor-pointer flex-col items-center justify-center rounded-[var(--ui-radius-md)] border p-2 transition-colors',
                custom ? 'border-transparent bg-[var(--ui-accent-soft)] hover:bg-[var(--ui-bg-selected)]' : 'border-[var(--ui-border)] hover:bg-[var(--ui-bg-hover)]',
                FOCUS_RING,
            )}
        >
            <div className="mb-1 flex h-8 items-center justify-center">{display}</div>
            <span className={cx('w-full truncate px-1 text-center', TEXT_XS, custom ? 'text-[var(--ui-text)]' : 'text-[var(--ui-text-muted)]')}>
                {entry.label}
            </span>
            {custom && <div className="absolute right-1 top-1 size-1.5 rounded-full bg-[var(--ui-primary)]" title={t('appearance.icons_editor_customized', 'Customized')} />}
            <Pencil className="absolute left-1 top-1 size-3 text-[var(--ui-text-muted)] opacity-0 transition-opacity group-hover:opacity-100" aria-hidden="true" />
        </button>
    );
});

const BulkGenerateModal = ({ open, pack, imageModels, running, onRun, onClose }: BulkGenerateModalProps & { open: boolean }) => {
    const { t } = useTranslation();
    const [style, setStyle] = useState('flat 2D vector icon, single subject centred, solid background, no text, app-icon style');
    const models = imageModels ?? [];
    // No list (an older server) sends no model: the server then uses its default.
    const [model, setModel] = useState<string | undefined>(models[0]?.id);
    const [overwrite, setOverwrite] = useState(false);
    const customCount = Object.keys(pack.icons || {}).length;
    const styleId = useId();
    const modelId = useId();
    const label = cx('mb-1 block font-medium text-[var(--ui-text)]', TEXT_SM);
    return (
        <Dialog
            open={open}
            onClose={onClose}
            title={t('icon_gen.bulk_title', 'Generate all icons with AI')}
            description={t('icon_gen.bulk_description', 'Generates an icon for every entry in the catalogue with the chosen image model. Your own icons are kept unless you tick overwrite.')}
            cancelLabel={t('appearance.icons_editor_cancel', 'Cancel')}
            primary={{
                label: running ? t('icon_gen.generating', 'Generating…') : t('icon_gen.generate', 'Generate'),
                onClick: () => onRun({ style, model, overwrite }),
                busy: running,
                disabled: running,
            }}
        >
            <div className="space-y-3">
                <div>
                    <label htmlFor={styleId} className={label}>{t('appearance.icons_editor_style_prompt', 'Style prompt')}</label>
                    <textarea id={styleId} value={style} onChange={(e: React.ChangeEvent<HTMLTextAreaElement>) => setStyle(e.target.value)} rows={3} className={cx(FIELD, 'h-auto py-2')} />
                </div>
                {models.length > 0 && (
                    <div>
                        <label htmlFor={modelId} className={label}>{t('icon_gen.image_model', 'Image model')}</label>
                        <Select id={modelId} value={model} onChange={(e: React.ChangeEvent<HTMLSelectElement>) => setModel(e.target.value)}>
                            {models.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
                        </Select>
                    </div>
                )}
                <label className={cx('flex items-center gap-2 text-[var(--ui-text)]', TEXT_MD)}>
                    <Checkbox checked={overwrite} onChange={(e: React.ChangeEvent<HTMLInputElement>) => setOverwrite(e.target.checked)} />
                    {t('appearance.icons_editor_overwrite_existing_customised_icons', 'Overwrite existing customised icons ({custom_count} currently set)', { custom_count: customCount })}
                </label>
            </div>
        </Dialog>
    );
};

function PackEditorSection2({ categories, search, pack, showOnly, setEditingIconKey }: { categories: IconCategory[]; search: string; pack: IconPack; showOnly: string; setEditingIconKey: React.Dispatch<React.SetStateAction<string | null>>; }) {
    return <div className="flex-1 space-y-6 overflow-y-auto pb-4">
        {categories.map((category: IconCategory) => {
            const entries = category.entries || [];
            const filtered = entries.filter((entry: IconEntry) => {
                const q = search.toLowerCase();
                if (q && !entry.id.toLowerCase().includes(q) && !(entry.label || '').toLowerCase().includes(q)) return false;
                const isCustom = !!(pack.icons || {})[entry.id];
                if (showOnly === 'customized' && !isCustom) return false;
                if (showOnly === 'missing' && isCustom) return false;
                return true;
            });
            if (filtered.length === 0) return null;
            return (
                <div key={category.name}>
                    <h3 className={cx('m-0 mb-2 font-medium text-[var(--ui-text-muted)]', TEXT_SM)}>
                        {category.name}
                    </h3>
                    <div className="grid grid-cols-3 gap-2 sm:grid-cols-5 md:grid-cols-6 lg:grid-cols-8 xl:grid-cols-10">
                        {filtered.map((entry: IconEntry) => (
                            <IconCell
                                key={entry.id}
                                entry={entry}
                                custom={(pack.icons || {})[entry.id]}
                                onClick={() => setEditingIconKey(entry.id)} />
                        ))}
                    </div>
                </div>
            );
        })}
    </div>;
}

function PackEditorSection({ t, pack, isActive, canGenerate, setBulkOpen, onExport, handleResetAll }: { t: (key: string | undefined, fallbackOrParams?: string | TranslateParams, params?: TranslateParams | null) => string; pack: IconPack; isActive: boolean; canGenerate: boolean; setBulkOpen: React.Dispatch<React.SetStateAction<boolean>>; onExport: () => void; handleResetAll: () => Promise<void>; }) {
    return <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-[var(--ui-border)] pb-3">
        <div className="min-w-0">
            <h2 className="m-0 truncate text-[length:var(--ui-text-lg)] font-semibold leading-[var(--ui-leading-lg)] text-[var(--ui-text)]">
                {t('appearance.icons_editor_editing_name', 'Editing "{name}"', { name: pack.name })}
            </h2>
            <p className={cx('m-0 mt-0.5 flex items-center gap-2 text-[var(--ui-text-muted)]', TEXT_SM)}>
                <span>{t('appearance.icons_editor_click_any_icon_to_customise_it', 'Click any icon to customise it.')}</span>
                {isActive && <Tag label={t('appearance.icons_editor_active_preview', 'Active Preview')} />}
            </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
            {canGenerate && (
                <Button size="sm" icon={Sparkles} onClick={() => setBulkOpen(true)}>
                    {t('icon_gen.generate_with_ai', 'Generate with AI')}
                </Button>
            )}
            <Button size="sm" icon={Download} onClick={onExport}>
                {t('appearance.icons_editor_export', 'Export')}
            </Button>
            <Button size="sm" variant="danger" onClick={handleResetAll}>
                {t('appearance.icons_editor_reset_all', 'Reset All')}
            </Button>
        </div>
    </div>;
}
