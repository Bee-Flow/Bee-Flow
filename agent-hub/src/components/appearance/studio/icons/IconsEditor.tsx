import { Package, Plus, Trash2, Download, Upload, AlertCircle, X } from 'lucide-react';
import React, { useState, useCallback } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { iconPackKeys, useIconPackListQuery, type IconPackList } from '@/api/queries/iconPacks';
import useAdjustOnChange from '@/hooks/useAdjustOnChange';
import { useIconPack } from '@/hooks/useIconPack';
import { TranslateParams, useTranslation } from '@/hooks/useTranslation';
import { EMOJI_CATEGORIES as FALLBACK_CATEGORIES } from '@/utils/emojiCatalog';
import useConfirm from '@/components/shared/useConfirm';
import type { AddPackModalProps, IconCategory, IconPack, PackListItemProps } from './IconsEditor.types';
import { ApiError, RefusedError } from '@/api/mutate';
import { apiRequest } from '@/api/typedRequest';
import { PackEditor } from './PackEditor';
import { ALERT_ERROR } from '@/components/shared/adminUi';
import { ROW_ACTIVE, ROW_IDLE } from '@/components/shell/sidebar/sidebarTokens';
import { cx, FOCUS_RING, TEXT_MD, TEXT_SM } from '@/ui/cx';
import { Dialog } from '@/ui/Dialog';
import { EmptyState } from '@/ui/EmptyState';
import { TextField } from '@/ui/fields';
import { IconButton } from '@/ui/IconButton';
import { Tag } from '@/ui/Tag';

const NO_PACKS: IconPack[] = [];

/**
 * The pack list (one read on mount, again after a change), the active and the
 * selected pack (both follow each answer), and the error line.
 */
function useIconPackList(loadFailed: string) {
    const packsQuery = useIconPackListQuery<IconPack, IconCategory>();
    const qc = useQueryClient();
    const listed = packsQuery.data;
    const packs = listed?.packs || NO_PACKS;
    const categories = Array.isArray(listed?.categories) && listed.categories.length ? listed.categories : FALLBACK_CATEGORIES;
    // The pack in use follows each answer; deleting it clears it at once.
    const [activePackId, setActivePackId] = useState<string | null>(null);
    const [selectedPackId, setSelectedPackId] = useState<string | null>(null);
    useAdjustOnChange([listed], () => {
        if (!listed) return;
        setActivePackId(listed.activeIconPackId || null);
        setSelectedPackId((prev: string | null) => {
            if (prev && listed.packs?.some((p: IconPack) => p.id === prev)) return prev;
            return listed.activeIconPackId || listed.packs?.[0]?.id || null;
        });
    });
    const loading = packsQuery.isPending;
    const [error, setError] = useState('');
    useAdjustOnChange([packsQuery.errorUpdatedAt], () => { if (packsQuery.isError) setError(loadFailed); });
    const refetchPacks = packsQuery.refetch;
    const fetchPacks = useCallback(async () => { await refetchPacks(); }, [refetchPacks]);

    const updatePackLocally = (id: string, partial: Partial<IconPack>) => {
        qc.setQueryData<IconPackList<IconPack, IconCategory>>(iconPackKeys.list(), (prev) => prev && {
            ...prev,
            packs: (prev.packs || []).map((p: IconPack) => p.id === id ? { ...p, ...partial } : p),
        });
    };

    return {
        packs, categories, loading, error, setError, activePackId, setActivePackId,
        selectedPackId, setSelectedPackId, fetchPacks, updatePackLocally,
    };
}

/**
 * IconsEditor — icon-pack authoring (Whole server > Appearance > Icon packs):
 * create, edit, generate, import, export and delete packs. A pack belongs to
 * the person who made it, and choosing the pack you USE is a personal setting:
 * it lives in Settings > Appearance (pages/settings/IconPackChoice), next to
 * the theme. The list here only marks the pack in use.
 */
export default function IconsEditor() {
    const { t } = useTranslation();
    const iconPackContext = useIconPack();

    const {
        packs, categories, loading, error, setError, activePackId, setActivePackId,
        selectedPackId, setSelectedPackId, fetchPacks, updatePackLocally,
    } = useIconPackList(t('platform_panels.icon_packs_load_failed', 'Could not load the icon packs.'));
    const [showAddModal, setShowAddModal] = useState(false);
    const { confirm, confirmDialog } = useConfirm();

    const handleCreatePack = async (name: string) => {
        if (!name?.trim()) return;
        try {
            const res = await apiRequest('POST /api/icons', { body: { name: name.trim(), icons: {} } }).catch((err: unknown) => {
                if (err instanceof ApiError) return null;
                throw err;
            });
            if (res) {
                const newPack = await res.json();
                await fetchPacks();
                setSelectedPackId(newPack.id);
                setShowAddModal(false);
            } else {
                setError(t('platform_panels.icon_packs_create_failed', 'Could not create the pack.'));
            }
        } catch {
            setError(t('platform_panels.icon_packs_create_failed', 'Could not create the pack.'));
        }
    };

    const handleDeletePack = async (id: string) => {
        if (!(await confirm({ title: t('platform_panels.icon_packs_delete_title', 'Delete this icon pack?'), description: t('platform_panels.icon_packs_delete_body', 'This cannot be undone.'), confirmLabel: t('appearance.icons_editor_delete', 'Delete'), destructive: true }))) return;
        try { // nosemgrep: ajinabraham.njsscan.generic.error_disclosure.generic_error_disclosure -- browser-side console log of a failed request; nothing reaches another user or a response
            const res = await apiRequest('DELETE /api/icons/{id}', { params: { id } }).catch((err: unknown) => {
                if (err instanceof ApiError) return null;
                throw err;
            });
            if (res) {
                if (activePackId === id) {
                    setActivePackId(null);
                    iconPackContext.setIconPack(null);
                }
                if (selectedPackId === id) setSelectedPackId(null);
                fetchPacks();
            }
        } catch (e) {
            console.error(e);
        }
    };

    const handleExport = async (id: string) => {
        try {
            let res: Response;
            try {
                res = await apiRequest('GET /api/icons/{id}/export', { params: { id } });
            } catch (err) {
                if (!(err instanceof RefusedError)) throw err;
                throw new Error('export failed');
            }
            const data = await res.json();
            const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = `beeflow-iconpack-${(data.name || 'pack').replace(/[^a-z0-9]/gi, '_')}.json`;
            a.click();
            URL.revokeObjectURL(url);
        } catch {
            setError(t('platform_panels.icon_packs_export_failed', 'Could not export the pack.'));
        }
    };

    const handleImport = () => {
        const input = document.createElement('input');
        input.type = 'file';
        input.accept = '.json';
        input.onchange = async (e: Event) => {
            const file = (e.target as HTMLInputElement).files?.[0];
            if (!file) return;
            try {
                const text = await file.text();
                const data = JSON.parse(text);
                let res: Response;
                try {
                    res = await apiRequest('POST /api/icons/import', { body: data });
                } catch (err) {
                    if (!(err instanceof ApiError)) throw err;
                    throw new Error('import failed');
                }
                const newPack = await res.json();
                await fetchPacks();
                setSelectedPackId(newPack.id);
            } catch {
                setError(t('platform_panels.icon_packs_import_failed', 'Could not import the pack: the file is not valid JSON.'));
            }
        };
        input.click();
    };

    if (loading) {
        return (
            <div className={cx('flex h-full items-center justify-center text-[var(--ui-text-muted)]', TEXT_MD)}>
                {t('appearance.icons_editor_loading_icon_packs', 'Loading icon packs...')}
            </div>
        );
    }

    return (
        <div className="flex h-full flex-col overflow-hidden pt-4">
            {error && (
                <div className={cx(ALERT_ERROR, 'mb-3 items-center')}>
                    <AlertCircle className="size-4 shrink-0" aria-hidden="true" />
                    <span>{error}</span>
                    <IconButton icon={X} size="sm" className="ml-auto" label={t('appearance.icons_editor_dismiss_error', 'Dismiss error')} onClick={() => setError('')} />
                </div>
            )}

            <div className="flex flex-1 overflow-hidden">
                <IconsEditorSection t={t} handleImport={handleImport} setShowAddModal={setShowAddModal} activePackId={activePackId} packs={packs} selectedPackId={selectedPackId} setSelectedPackId={setSelectedPackId} handleExport={handleExport} handleDeletePack={handleDeletePack} />

                <div className="flex flex-1 flex-col overflow-hidden md:pl-6">
                    {selectedPackId ? (
                        <PackEditor
                            key={selectedPackId}
                            packId={selectedPackId}
                            categories={categories}
                            isActive={activePackId === selectedPackId}
                            onExport={() => handleExport(selectedPackId)}
                            onPackChanged={(partial: Partial<IconPack>) => {
                                updatePackLocally(selectedPackId, partial);
                                if (selectedPackId === activePackId) iconPackContext.reload();
                            }}
                        />
                    ) : (
                        <div className="flex flex-1 items-center justify-center">
                            <EmptyState icon={Package} message={t('appearance.icons_editor_select_a_pack_to_edit_or_create_a_new', 'Select a pack to edit, or create a new one.')} />
                        </div>
                    )}
                </div>
            </div>

            <AddPackModal open={showAddModal} onAdd={handleCreatePack} onClose={() => setShowAddModal(false)} />
            {confirmDialog}
        </div>
    );
}

const PackListItem = ({ label, sub, isActive, isSelected, onSelect, onExport, onDelete }: PackListItemProps) => {
    const { t } = useTranslation();
    return (
        <div
            className={cx(
                'group flex items-center justify-between gap-1 rounded-[var(--ui-radius-md)] px-2 py-1.5 transition-colors',
                isSelected ? cx(ROW_ACTIVE, 'text-[var(--ui-text)]') : cx(ROW_IDLE, 'text-[var(--ui-text-muted)] hover:text-[var(--ui-text)]'),
            )}
        >
            <button type="button" onClick={onSelect} aria-current={isSelected ? 'true' : undefined} className={cx('flex min-w-0 flex-1 items-center gap-2 rounded-[var(--ui-radius-sm)] text-left', FOCUS_RING)}>
                <Package className="size-4 shrink-0" aria-hidden="true" />
                <span className="min-w-0">
                    <span className={cx('block truncate font-medium', TEXT_MD)}>{label}</span>
                    <span className={cx('block truncate text-[var(--ui-text-muted)]', TEXT_SM)}>{sub}</span>
                </span>
                {isActive && <Tag className="ml-1" label={t('platform_panels.icon_packs_in_use', 'In use by you')} />}
            </button>
            {(onExport || onDelete) && (
                <div className={cx('flex shrink-0 items-center transition-opacity', isSelected ? 'opacity-100' : 'opacity-0 group-hover:opacity-100 group-focus-within:opacity-100')}>
                    {onExport && <IconButton icon={Download} size="sm" label={t('appearance.icons_editor_export', 'Export')} onClick={onExport} />}
                    {onDelete && <IconButton icon={Trash2} size="sm" label={t('appearance.icons_editor_delete', 'Delete')} onClick={onDelete} />}
                </div>
            )}
        </div>
    );
};

// The kit Dialog: Escape and the backdrop close it, Tab stays inside, focus
// returns to the button that opened it. Enter in the name field creates.
const AddPackModal = ({ open, onAdd, onClose }: AddPackModalProps & { open: boolean }) => {
    const { t } = useTranslation();
    const [name, setName] = useState('');
    useAdjustOnChange([open], () => { if (open) setName(''); });
    const placeholder = t('appearance.icons_editor_pack_name', 'Pack name');
    return (
        <Dialog
            open={open}
            onClose={onClose}
            title={t('appearance.icons_editor_new_icon_pack', 'New Icon Pack')}
            cancelLabel={t('appearance.icons_editor_cancel', 'Cancel')}
            primary={{ label: t('appearance.icons_editor_create', 'Create'), onClick: () => onAdd(name), disabled: !name.trim() }}
        >
            <TextField
                autoFocus
                value={name}
                onChange={(e: React.ChangeEvent<HTMLInputElement>) => setName(e.target.value)}
                onKeyDown={(e: React.KeyboardEvent<HTMLInputElement>) => { if (e.key === 'Enter') onAdd(name); }}
                placeholder={placeholder}
                aria-label={placeholder}
            />
        </Dialog>
    );
};


function IconsEditorSection({ t, handleImport, setShowAddModal, activePackId, packs, selectedPackId, setSelectedPackId, handleExport, handleDeletePack }: { t: (key: string | undefined, fallbackOrParams?: string | TranslateParams, params?: TranslateParams | null) => string; handleImport: () => void; setShowAddModal: React.Dispatch<React.SetStateAction<boolean>>; activePackId: string | null; packs: IconPack[]; selectedPackId: string | null; setSelectedPackId: React.Dispatch<React.SetStateAction<string | null>>; handleExport: (id: string) => Promise<void>; handleDeletePack: (id: string) => Promise<void>; }) {
    return <div className="flex w-64 shrink-0 flex-col border-r border-[var(--ui-border)] pr-4">
        <div className="flex items-center justify-between pb-2">
            <h2 className={cx('m-0 font-semibold text-[var(--ui-text)]', TEXT_MD)}>
                {t('admin_nav.icon_packs', 'Icon packs')}
            </h2>
            <div className="flex items-center gap-0.5">
                <IconButton icon={Upload} size="sm" label={t('appearance.icons_editor_import_pack', 'Import pack')} onClick={handleImport} />
                <IconButton icon={Plus} size="sm" label={t('appearance.icons_editor_new_pack', 'New pack')} onClick={() => setShowAddModal(true)} />
            </div>
        </div>

        <div className="flex-1 space-y-0.5 overflow-y-auto">
            {packs.map((pack: IconPack) => (
                <PackListItem
                    key={pack.id}
                    label={pack.name}
                    sub={t('platform_panels.icon_packs_count', '{n} custom icons', { n: Object.keys(pack.icons || {}).length })}
                    isActive={activePackId === pack.id}
                    isSelected={selectedPackId === pack.id}
                    onSelect={() => setSelectedPackId(pack.id)}
                    onExport={() => handleExport(pack.id)}
                    onDelete={() => handleDeletePack(pack.id)} />
            ))}

            {packs.length === 0 && (
                <p className={cx('m-0 py-6 text-center text-[var(--ui-text-muted)]', TEXT_SM)}>
                    {t('appearance.icons_editor_no_custom_packs_yet_click_to_create', 'No custom packs yet — click + to create one.')}
                </p>
            )}
        </div>
        <p className={cx('m-0 border-t border-[var(--ui-border)] py-3 text-[var(--ui-text-muted)]', TEXT_SM)}>
            {t('platform_panels.icon_packs_choose_hint', 'Packs are yours. Pick the one you use in Settings > Appearance.')}
        </p>
    </div>;
}
