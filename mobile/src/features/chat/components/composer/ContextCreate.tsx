/**
 * "Create" in the ＋ sheet (the web's Create group): an image as a switch
 * (what is typed becomes the image's description, the box is not filled), and
 * a document, a spreadsheet or a presentation as the start of a request in the
 * message box.
 */

import React from 'react';
import { View } from 'react-native';

import { useTranslation } from '@/core/i18n';
import { useTheme, useThemedStyles, type Theme } from '@/core/theme/ThemeProvider';
import { SEEDS } from '@/features/chat/model/composerSeeds';
import { Icon, ListRow, ToggleRow } from '@/shared/ui';

import { ContextSectionLabel } from './ContextSectionLabel';

const makeStyles = (theme: Theme) => ({
    list: { gap: theme.spacing.xs },
});

export interface ContextCreateProps {
    onClose: () => void;
    /** The Image switch; absent where this person may not make images. */
    image?: { on: boolean; onChange: (on: boolean) => void };
    /** Start a request in the message box. Absent: no document rows. */
    onSeed?: (seed: string) => void;
}

export function ContextCreate({ onClose, image, onSeed }: ContextCreateProps) {
    const t = useTranslation();
    const theme = useTheme();
    const styles = useThemedStyles(makeStyles);
    if (!image && !onSeed) return null;
    return (
        <View style={styles.list}>
            <ContextSectionLabel>{t('chat_state.menu_create', 'Create')}</ContextSectionLabel>
            {image ? (
                <ToggleRow
                    label={t('chat_state.create_image', 'Image')}
                    description={t('chat_state.image_note', 'Bee makes an image of what you type.')}
                    value={image.on}
                    onValueChange={image.onChange}
                    icon={<Icon name="ImagePlus" size={18} color={theme.colors.textSecondary} />}
                    gutter={false}
                />
            ) : null}
            {onSeed
                ? SEEDS.map((seed) => (
                      <ListRow
                          key={seed.id}
                          title={t(seed.labelKey, seed.labelEn)}
                          leading={<Icon name={seed.icon} size={18} color={theme.colors.textSecondary} />}
                          chevron
                          onPress={() => {
                              onClose();
                              onSeed(t(seed.seedKey, seed.seed));
                          }}
                      />
                  ))
                : null}
        </View>
    );
}
