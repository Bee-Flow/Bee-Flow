/**
 * The Skill store on a phone: the skills this account may see, with the web
 * store's tabs (Popular, Recently used, one per category, All) and search.
 * A row opens a menu: Open, Add to agent (your own agents), Make a copy (a
 * skill of someone else). No new rights: what is shown is what the library
 * already returns; a copy needs `manage_skills`, attaching an agent right.
 *
 * Favourites are left out: the web keeps them per browser.
 */

import { useRouter } from 'expo-router';
import React, { useMemo, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { useHasAnyPermission, useHasPermission } from '@/core/access';
import { describeError } from '@/core/api/errors';
import { useAuth } from '@/core/auth/AuthProvider';
import { useTranslation, type TranslateFn } from '@/core/i18n';
import { useThemedStyles, type Theme } from '@/core/theme/ThemeProvider';
import { QueryList } from '@/shared/patterns';
import { ActionMenu, Badge, FilterPills, ListRow, Screen, ScreenHeader, useToast, type ActionMenuItem } from '@/shared/ui';

import { AddToAgentSheet } from '../components/AddToAgentSheet';
import { useSkills } from '../hooks/queries';
import { useCopySkill, useSkillStoreStats } from '../hooks/store';
import { categoryTab, isDynamic, storeSkills } from '../model/store';
import type { Skill } from '../model/types';

const makeStyles = (theme: Theme) =>
    StyleSheet.create({
        tabs: { paddingHorizontal: theme.spacing.lg, paddingBottom: theme.spacing.sm },
    });

const matches = (s: Skill, needle: string) => `${s.name} ${s.description} ${s.category ?? ''}`.toLowerCase().includes(needle);

interface MenuActions {
    canManageSkills: boolean;
    canAttach: boolean;
    isMine: boolean;
    onOpen: () => void;
    onAttach: () => void;
    onCopy: () => void;
}

/** What a row offers: Open and Make a copy need manage_skills; Add to agent needs an agent right. */
function storeMenu(t: TranslateFn, a: MenuActions): ActionMenuItem[] {
    const items: ActionMenuItem[] = [];
    if (a.canManageSkills) items.push({ label: t('skillStore.open', 'Open'), icon: 'ExternalLink', onPress: a.onOpen });
    if (a.canAttach) items.push({ label: t('skillStore.attach', 'Add to agent'), icon: 'Plus', onPress: a.onAttach });
    if (a.canManageSkills && !a.isMine) items.push({ label: t('skillStore.make_copy', 'Make a copy'), icon: 'Copy', onPress: a.onCopy });
    return items;
}

export function SkillStoreScreen() {
    const t = useTranslation();
    const styles = useThemedStyles(makeStyles);
    const router = useRouter();
    const { toast } = useToast();
    const { user } = useAuth();
    const canManageSkills = useHasPermission('manage_skills');
    const canManageAgents = useHasAnyPermission('create_agents', 'manage_agents');
    const [tab, setTab] = useState('popular');
    const [selected, setSelected] = useState<Skill | null>(null);
    const [attaching, setAttaching] = useState<Skill | null>(null);
    const list = useSkills();
    const stats = useSkillStoreStats().data ?? null;
    const copy = useCopySkill();
    const skills = list.data;

    const categories = useMemo(
        () => [...new Set((skills ?? []).map((s) => (s.category ?? '').trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b)),
        [skills],
    );
    const active = tab.startsWith('cat:') && !categories.some((c) => categoryTab(c) === tab) ? 'popular' : tab;
    const shown = skills ? (storeSkills(skills, { tab: active, stats }) as Skill[]) : undefined;

    const items = selected
        ? storeMenu(t, {
              canManageSkills,
              canAttach: canManageAgents && Boolean(user?.id),
              isMine: selected.userId === user?.id,
              onOpen: () => router.push(`/skills/${selected.id}`),
              onAttach: () => setAttaching(selected),
              onCopy: () =>
                  copy.mutate(
                      { id: selected.id, name: t('skillStore.copy_name', '{name} (copy)', { name: selected.name }) },
                      {
                          onSuccess: (created) => {
                              toast(t('skillStore.copy_done', 'Copy made. It is yours: change it without changing the original.'), 'success');
                              if (created.id) router.push(`/skills/${created.id}`);
                          },
                          onError: (e) => toast(describeError(e).message || t('skillStore.copy_failed', 'Could not make a copy.'), 'error'),
                      },
                  ),
          })
        : [];

    return (
        <Screen edges={['top', 'bottom']}>
            <ScreenHeader title={t('skillStore.title', 'Skill store')} showBack />
            <QueryList
                query={{ ...list, data: shown }}
                keyExtractor={(skill) => skill.id}
                search={{ placeholder: t('skillStore.search', 'Search skills…'), match: matches }}
                ListHeaderComponent={
                    <View style={styles.tabs}>
                        <FilterPills
                            scroll
                            value={active}
                            onChange={setTab}
                            accessibilityLabel={t('shell_nav.store_show', 'Show')}
                            options={[
                                { value: 'popular', label: t('skillStore.tab_popular', 'Popular') },
                                { value: 'lastused', label: t('skillStore.tab_last_used', 'Recently used') },
                                ...categories.map((c) => ({ value: categoryTab(c), label: c })),
                                { value: 'all', label: t('skillStore.tab_all', 'All') },
                            ]}
                        />
                    </View>
                }
                renderItem={({ item }) => (
                    <ListRow
                        title={item.name}
                        subtitle={item.description || undefined}
                        leading={undefined}
                        trailing={<Badge label={isDynamic(item) ? t('skillStore.badge_dynamic', 'dynamic') : t('skillStore.badge_static', 'always on')} />}
                        onPress={() => setSelected(item)}
                    />
                )}
                empty={{
                    icon: 'Zap',
                    title: t('agents_page.skills_empty', 'No skills yet.'),
                }}
                noMatch={{ title: t('skillStore.none_match', 'No skill matches your search.') }}
            />
            <ActionMenu visible={selected !== null} onClose={() => setSelected(null)} title={selected?.name} items={items} />
            <AddToAgentSheet skill={attaching} userId={user?.id ?? ''} onClose={() => setAttaching(null)} />
        </Screen>
    );
}
