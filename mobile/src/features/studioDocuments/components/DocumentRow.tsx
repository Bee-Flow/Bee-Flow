/**
 * One row of the library, as the web overview lists it: the type's glyph,
 * the name, "what · where" (and the chat a file came from), the categories,
 * and the row's own actions behind the overflow button.
 */

import React from 'react';

import { timeAgo, useTranslation } from '@/core/i18n';
import { useTheme } from '@/core/theme/ThemeProvider';
import { Icon, IconButton, ListRow } from '@/shared/ui';

import { familyIcon, familyOfRow } from '../model/families';
import { rowLine } from '../model/rowWords';
import type { StudioDocumentRow } from '../model/types';

export interface DocumentRowProps {
    row: StudioDocumentRow;
    /** The reader's id: a row of somebody else reads "Shared with me". */
    me: string | null;
    onOpen: (row: StudioDocumentRow) => void;
    onMore: (row: StudioDocumentRow) => void;
}

export function DocumentRow({ row, me, onOpen, onMore }: DocumentRowProps) {
    const t = useTranslation();
    const theme = useTheme();
    const categories = row.categories.length ? ` · ${row.categories.join(' · ')}` : '';
    return (
        <ListRow
            title={row.name || t('documents.untitled', 'Untitled document')}
            subtitle={`${rowLine(t, row, me)}${categories}`}
            meta={timeAgo(row.updatedAt)}
            wrapTitle
            chevron={false}
            leading={<Icon name={familyIcon(familyOfRow(row))} size={20} color={theme.colors.accentText} />}
            trailing={
                <IconButton
                    icon={<Icon name="MoreVertical" size={18} color={theme.colors.textSecondary} />}
                    accessibilityLabel={t('mobile.studio_documents.row_actions', 'Actions for {name}', { name: row.name })}
                    onPress={() => onMore(row)}
                />
            }
            onPress={() => onOpen(row)}
            onLongPress={() => onMore(row)}
            testID={`studio-document-${row.id}`}
        />
    );
}
