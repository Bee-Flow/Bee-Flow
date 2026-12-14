// @vitest-environment node
import { expect, it } from 'vitest';
import { dictionaryTranslation } from '@/test/i18n';
import { conditionText } from './conditionText';

it('reads simple comparisons without evaluating expressions and preserves complex rules verbatim', () => {
    const { t: tEn } = dictionaryTranslation({}, 'en');
    expect(conditionText('vars.quote.netTotal > 0', tEn)).toBe('quote › net Total is greater than 0');
    expect(conditionText('form.state == "new"', tEn)).toBe('state equals “new”');
    expect(conditionText('item.sales >= vars.goal', tEn)).toBe('sales is at least goal');
    for (const expression of ['a.b', 'vars.test >', 'item.amount > 0 && vars.ok', '7 > item.hours', 'item.price * 1.21']) {
        expect(conditionText(expression, tEn)).toBe(expression);
    }
});

it('translates comparisons and boolean values while keeping the field name', () => {
    const { t } = dictionaryTranslation({ 'studio_logic.equals': 'is gelijk aan', 'studio_logic.yes': 'ja' }, 'nl');
    expect(conditionText('item.actief == true', t)).toBe('actief is gelijk aan ja');
});
