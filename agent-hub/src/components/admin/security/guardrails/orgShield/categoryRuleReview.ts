import type { TranslateFn } from '@/hooks/useTranslation';
import { isCustomTypeId } from './ownData/ownDataModel';
import type useOrgShield from './useOrgShield';

type Shield = ReturnType<typeof useOrgShield>;
type Labels = Map<string, string>;
type Operation = 'added' | 'removed' | 'selected';

function reviewSelection(ids: readonly string[], rule: string, operation: Operation, labels: Labels, t: TranslateFn) {
    const builtIns = ids.flatMap(id => labels.get(id) ?? []);
    const custom = ids.filter(isCustomTypeId).length;
    const selection = [
        ...builtIns,
        ...(custom ? [custom === 1
            ? t('shield_management.review_one_custom_type', '1 custom type')
            : t('shield_management.review_custom_types', '{n} custom types', { n: custom })] : []),
    ].join(', ');
    if (!selection) return operation === 'selected'
        ? [t('shield_management.review_types_none', '{rule} · No types selected', { rule })] : [];
    const params = { rule, types: selection };
    if (operation === 'added') return [t('shield_management.review_types_added', '{rule} · Add {types}', params)];
    if (operation === 'removed') return [t('shield_management.review_types_removed', '{rule} · Remove {types}', params)];
    return [t('shield_management.review_types_selected', '{rule} · Selected: {types}', params)];
}

function reviewRule(before: readonly string[] = [], after: readonly string[] = [], rule: string, draft: boolean,
    { labels, t }: { labels: Labels; t: TranslateFn }) {
    const added = after.filter(id => !before.includes(id));
    const removed = before.filter(id => !after.includes(id));
    if (draft && !added.length && !removed.length) {
        return reviewSelection(after, rule, 'selected', labels, t);
    }
    return [...reviewSelection(added, rule, 'added', labels, t), ...reviewSelection(removed, rule, 'removed', labels, t)];
}

export function categoryRuleReview(shield: Shield, t: TranslateFn): string[] {
    const { saved, fields, draftFields, categories, capabilities } = shield;
    if (!saved) return [];
    const labels = new Map(categories.map(({ id, label }) => [id, label] as const));
    const context = { labels, t };
    const publishingDraft = !saved.enabled && fields.enabled;
    const draftToolRules = publishingDraft && draftFields.includes('toolPiiPolicy');
    const before = saved.toolPiiPolicy;
    const checked = Array.isArray(saved.piiDetectionCategories)
        ? saved.piiDetectionCategories.filter((id): id is string => typeof id === 'string') : [];
    const after = fields.toolPiiPolicy;
    const rules = [
        reviewRule(checked, fields.piiCategories, t('shield_management.checked_categories', 'Checked categories'),
            publishingDraft && draftFields.includes('piiDetectionCategories'), context),
        reviewRule(before?.internal?.blockCategories, after.internal.blockCategories, t('shield_management.own_tool_rules', 'Own-server tool rules'),
            draftToolRules, context),
    ];
    if (capabilities.web_search_guard) {
        rules.push(reviewRule(before?.external?.blockCategories, after.external.blockCategories, t('shield_management.external_rules', 'External tool rules'),
            draftToolRules, context));
    }
    return rules.flat();
}
