/**
 * The library's filters, as the web overview has them: the view (documents,
 * templates, reusable sections), and in the documents view whose they are and
 * one type chip, each a single line that scrolls sideways.
 */

import React from 'react';
import { StyleSheet, View } from 'react-native';

import { useTranslation } from '@/core/i18n';
import { FilterPills, Segmented } from '@/shared/ui';

import { FAMILIES, type Family } from '../model/families';
import { kindTabLabel } from '../model/format';
import { familyLabel, placeLabel } from '../model/rowWords';
import { DOC_KINDS, type DocKind, type Place } from '../model/types';

const PLACES: readonly Place[] = ['all', 'mine', 'shared', 'projects'];
const styles = StyleSheet.create({ controls: { paddingHorizontal: 16, paddingBottom: 8, gap: 8 } });

export interface LibraryFiltersProps {
    kind: DocKind;
    onKind: (kind: DocKind) => void;
    place: Place;
    onPlace: (place: Place) => void;
    family: Family | null;
    onFamily: (family: Family | null) => void;
}

export function LibraryFilters({ kind, onKind, place, onPlace, family, onFamily }: LibraryFiltersProps) {
    const t = useTranslation();
    return (
        <View style={styles.controls}>
            <Segmented
                options={DOC_KINDS.map((k) => ({ value: k, label: kindTabLabel(t, k) }))}
                value={kind}
                onChange={onKind}
                fullWidth
                accessibilityLabel={t('mobile.studio_documents.views', 'Library views')}
            />
            {kind === 'document' ? (
                <>
                    <FilterPills
                        scroll
                        value={place}
                        onChange={onPlace}
                        options={PLACES.map((p) => ({ value: p, label: placeLabel(t, p) }))}
                        accessibilityLabel={t('mobile.studio_documents.place_label', 'Whose documents')}
                    />
                    <FilterPills
                        scroll
                        value={family ?? 'all'}
                        onChange={(next) => onFamily(next === 'all' ? null : next)}
                        options={[{ value: 'all' as const, label: familyLabel(t, null) }, ...FAMILIES.map((f) => ({ value: f, label: familyLabel(t, f) }))]}
                        accessibilityLabel={t('mobile.studio_documents.format.label', 'Document type')}
                    />
                </>
            ) : null}
        </View>
    );
}
