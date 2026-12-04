import { Trash2 } from 'lucide-react';
import { useState } from 'react';
import { EMPTY_NOTE, PANEL, PANEL_TITLE } from './patternTypes';
import type { PatternLibraryProps } from './patternTypes';
import { useTranslation } from '@/hooks/useTranslation';
import { Button } from '@/ui/Button';
import { IconButton } from '@/ui/IconButton';
import { TextField } from '@/ui/fields';
import { cx, TEXT_MD, TEXT_XS } from '@/ui/cx';

/** The rules: add one (name + pattern), see them all, delete one. */
export default function RulesPanel({ rules, setRules, collections, setCollections }: PatternLibraryProps) {
    const { t } = useTranslation();
    const [newRuleName, setNewRuleName] = useState('');
    const [newRulePattern, setNewRulePattern] = useState('');

    const addRule = () => {
        if (!newRuleName.trim() || !newRulePattern.trim()) return;
        // Was `'r' + Date.now()`, which collides for two rules added inside the
        // same millisecond — and, more importantly, is not stable across an AI
        // regeneration that rewrites the whole library.
        setRules([...rules, { id: `r_${crypto.randomUUID()}`, name: newRuleName.trim(), pattern: newRulePattern.trim() }]);
        setNewRuleName('');
        setNewRulePattern('');
    };

    // A deleted rule leaves every collection that held it.
    const removeRule = (id: string) => {
        setRules(rules.filter(r => r.id !== id));
        setCollections(collections.map(c => ({ ...c, ruleIds: c.ruleIds.filter(rId => rId !== id) })));
    };

    return (
        <section className={PANEL}>
            <h3 className={PANEL_TITLE}>
                {t('admin.gr_patterns_rules', 'Rules')}
            </h3>
            <div className="flex gap-2 mb-4">
                <TextField
                    value={newRuleName}
                    onChange={e => setNewRuleName(e.target.value)}
                    placeholder={t('admin.gr_patterns_rule_name', 'Name')}
                    aria-label={t('admin.gr_patterns_rule_name', 'Name')}
                    className="w-1/3"
                />
                <TextField
                    value={newRulePattern}
                    onChange={e => setNewRulePattern(e.target.value)}
                    onKeyDown={e => e.key === 'Enter' && addRule()}
                    placeholder={t('admin.gr_patterns_rule_pattern', 'Pattern…')}
                    aria-label={t('admin.gr_patterns_rule_pattern', 'Pattern…')}
                    className="flex-1 font-mono"
                />
                <Button variant="secondary" onClick={addRule}>
                    {t('admin.gr_add', 'Add')}
                </Button>
            </div>

            <div className="space-y-2 max-h-[420px] overflow-y-auto custom-scrollbar pr-1">
                {rules.length === 0 && (
                    <p className={EMPTY_NOTE}>
                        {t('admin.gr_patterns_no_rules', 'No rules yet.')}
                    </p>
                )}
                {rules.map(rule => (
                    <div key={rule.id} className="flex items-center justify-between gap-3 rounded-[var(--ui-radius-md)] bg-[var(--ui-bg-subtle)] py-1.5 pl-3 pr-1.5 transition-colors hover:bg-[var(--ui-bg-hover)]">
                        <div className="flex items-center gap-3 flex-1 min-w-0">
                            <span className={cx('whitespace-nowrap font-medium text-[var(--ui-text)]', TEXT_MD)}>{rule.name}</span>
                            <code className={cx('truncate rounded-[var(--ui-radius-sm)] bg-[var(--ui-bg-surface)] px-2 py-0.5 font-mono text-[var(--ui-text-muted)]', TEXT_XS)} title={rule.pattern}>{rule.pattern}</code>
                        </div>
                        {/* Always visible: a hover-only button is invisible to keyboard and touch. */}
                        <IconButton icon={Trash2} size="sm" label={t('admin.gr_delete_rule', 'Delete rule')} onClick={() => removeRule(rule.id)} />
                    </div>
                ))}
            </div>
        </section>
    );
}
