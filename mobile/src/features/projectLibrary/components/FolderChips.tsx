/**
 * The folders of the Documents: All documents, then each folder with how many
 * documents it holds. An editor makes a new one here.
 */

import React from 'react';
import { ScrollView, type ViewStyle } from 'react-native';

import { useTranslation } from '@/core/i18n';
import { useThemedStyles, type Theme } from '@/core/theme/ThemeProvider';
import { Chip, Icon } from '@/shared/ui';

import type { DocumentFolder } from '../model/types';

export interface FolderChipsProps {
    folders: readonly DocumentFolder[];
    counts: Record<string, number>;
    total: number;
    current: string | null;
    canEdit: boolean;
    onSelect: (folderId: string | null) => void;
    onNew: () => void;
}

export function FolderChips({ folders, counts, total, current, canEdit, onSelect, onNew }: FolderChipsProps) {
    const t = useTranslation();
    const styles = useThemedStyles(makeStyles);
    return (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.row} accessibilityLabel={t('doc_folders.folders_label', 'Folders')}>
            <Chip label={t('doc_folders.folders_all', 'All documents')} count={total} selected={current === null} onPress={() => onSelect(null)} testID="folder-all" />
            {folders.map((f) => (
                <Chip
                    key={f.id}
                    label={f.name}
                    count={counts[f.id] ?? 0}
                    selected={current === f.id}
                    onPress={() => onSelect(f.id)}
                    testID={`folder-${f.id}`}
                />
            ))}
            {canEdit ? <Chip label={t('doc_folders.folder_new', 'New folder')} icon={<Icon name="Plus" size={14} />} onPress={onNew} testID="folder-new" /> : null}
        </ScrollView>
    );
}

const makeStyles = (theme: Theme) => ({
    row: { flexDirection: 'row', gap: theme.spacing.sm } satisfies ViewStyle,
});
