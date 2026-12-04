import { Package, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { EMPTY_NOTE, PANEL, PANEL_TITLE } from './patternTypes';
import type { PatternLibraryProps, RegexRule, RuleCollection } from './patternTypes';
import { useTranslation } from '@/hooks/useTranslation';
import { Button } from '@/ui/Button';
import { IconButton } from '@/ui/IconButton';
import { Checkbox, TextField } from '@/ui/fields';
import { Tag } from '@/ui/Tag';
import { cx, TEXT_MD, TEXT_SM, TEXT_XS } from '@/ui/cx';

interface CollectionCardProps {
    col: RuleCollection;
    rules: RegexRule[];
    editing: boolean;
    onToggleEdit: () => void;
    onRemove: () => void;
    onToggleRule: (ruleId: string) => void;
}

/** Edit mode: one checkbox per rule. */
function RulePicker({ col, rules, onToggleRule }: Pick<CollectionCardProps, 'col' | 'rules' | 'onToggleRule'>) {
    const { t } = useTranslation();
    return (
        <div className="grid grid-cols-1 gap-2 p-3 sm:grid-cols-2">
            {rules.map(rule => {
                const member = col.ruleIds.includes(rule.id);
                return (
                    <label
                        key={rule.id}
                        className={cx(
                            'flex cursor-pointer items-center gap-2.5 rounded-[var(--ui-radius-md)] border p-2 transition-colors',
                            member
                                ? 'border-[var(--ui-border-strong)] bg-[var(--ui-bg-selected)]'
                                : 'border-transparent bg-[var(--ui-bg-surface)] hover:border-[var(--ui-border)]',
                        )}
                    >
                        <Checkbox checked={member} onChange={() => onToggleRule(rule.id)} />
                        <span className={cx(member ? 'text-[var(--ui-text)]' : 'text-[var(--ui-text-muted)]', TEXT_MD)}>
                            {rule.name}
                        </span>
                    </label>
                );
            })}
            {rules.length === 0 && (
                <p className={cx('m-0 italic text-[var(--ui-text-subtle)] sm:col-span-2', TEXT_SM)}>
                    {t('admin.gr_patterns_create_rules_first', 'Create rules first.')}
                </p>
            )}
        </div>
    );
}

/** Read mode: the first five member rules as tags. */
function MemberChips({ col, rules }: Pick<CollectionCardProps, 'col' | 'rules'>) {
    return (
        <div className="flex flex-wrap items-center gap-2 px-3 py-2.5">
            {col.ruleIds.slice(0, 5).map(id => {
                const rule = rules.find(r => r.id === id);
                if (!rule) return null;
                return <Tag key={id} label={rule.name} />;
            })}
            {col.ruleIds.length > 5 && (
                <span className={cx('text-[var(--ui-text-subtle)]', TEXT_XS)}>+ {col.ruleIds.length - 5}</span>
            )}
        </div>
    );
}

function CollectionCard({ col, rules, editing, onToggleEdit, onRemove, onToggleRule }: CollectionCardProps) {
    const { t } = useTranslation();
    return (
        <div
            className={cx(
                // A tint, not a second border: the panel around it is already a card.
                'rounded-[var(--ui-radius-lg)] border bg-[var(--ui-bg-subtle)] transition-colors',
                editing ? 'border-[var(--ui-border-strong)]' : 'border-transparent',
            )}
        >
            <div className="flex items-center justify-between gap-3 border-b border-[var(--ui-border)] p-3">
                <div className="flex min-w-0 items-center gap-3">
                    <Package className="size-4 shrink-0 text-[var(--ui-text-subtle)]" strokeWidth={1.75} aria-hidden="true" />
                    <div className="min-w-0">
                        <h4 className={cx('m-0 truncate font-medium text-[var(--ui-text)]', TEXT_MD)} title={col.name}>{col.name}</h4>
                        <span className={cx('text-[var(--ui-text-subtle)]', TEXT_XS)}>
                            {t('admin.gr_patterns_rule_count', '{n} rule(s)').replace('{n}', String(col.ruleIds.length))}
                        </span>
                    </div>
                </div>
                <div className="flex shrink-0 items-center gap-1">
                    <Button variant="secondary" size="sm" onClick={onToggleEdit} aria-expanded={editing}>
                        {editing ? t('admin.gr_done', 'Done') : t('admin.gr_edit', 'Edit')}
                    </Button>
                    <IconButton icon={Trash2} size="sm" label={t('admin.gr_delete_collection', 'Delete collection')} onClick={onRemove} />
                </div>
            </div>

            {editing ? (
                <RulePicker col={col} rules={rules} onToggleRule={onToggleRule} />
            ) : col.ruleIds.length > 0 && (
                <MemberChips col={col} rules={rules} />
            )}
        </div>
    );
}

/** The collections: create one, pick its rules, delete one. */
export default function CollectionsPanel({ rules, collections, setCollections }: Omit<PatternLibraryProps, 'setRules'>) {
    const { t } = useTranslation();
    const [newCollectionName, setNewCollectionName] = useState('');
    const [editingCollection, setEditingCollection] = useState<string | null>(null);

    const addCollection = () => {
        if (!newCollectionName.trim()) return;
        setCollections([...collections, { id: `c_${crypto.randomUUID()}`, name: newCollectionName.trim(), ruleIds: [] }]);
        setNewCollectionName('');
    };

    const removeCollection = (id: string) => setCollections(collections.filter(c => c.id !== id));

    const toggleRuleInCollection = (colId: string, ruleId: string) => {
        setCollections(collections.map(c => {
            if (c.id !== colId) return c;
            const has = c.ruleIds.includes(ruleId);
            return { ...c, ruleIds: has ? c.ruleIds.filter(r => r !== ruleId) : [...c.ruleIds, ruleId] };
        }));
    };

    return (
        <section className={PANEL}>
            <h3 className={PANEL_TITLE}>
                {t('admin.gr_patterns_collections', 'Collections')}
            </h3>
            <div className="flex gap-2 mb-4">
                <TextField
                    value={newCollectionName}
                    onChange={e => setNewCollectionName(e.target.value)}
                    onKeyDown={e => e.key === 'Enter' && addCollection()}
                    placeholder={t('admin.gr_patterns_new_collection', 'New collection name…')}
                    aria-label={t('admin.gr_patterns_new_collection', 'New collection name…')}
                    className="flex-1"
                />
                <Button variant="secondary" onClick={addCollection}>
                    {t('admin.gr_create', 'Create')}
                </Button>
            </div>

            <div className="space-y-3 max-h-[420px] overflow-y-auto custom-scrollbar pr-1">
                {collections.length === 0 && (
                    <p className={EMPTY_NOTE}>
                        {t('admin.gr_patterns_no_collections', 'No collections yet.')}
                    </p>
                )}
                {collections.map(col => (
                    <CollectionCard
                        key={col.id}
                        col={col}
                        rules={rules}
                        editing={editingCollection === col.id}
                        onToggleEdit={() => setEditingCollection(editingCollection === col.id ? null : col.id)}
                        onRemove={() => removeCollection(col.id)}
                        onToggleRule={(ruleId) => toggleRuleInCollection(col.id, ruleId)}
                    />
                ))}
            </div>
        </section>
    );
}
