import useTranslation from '@/hooks/useTranslation';
import { Select } from '@/ui/fields';
import { COMMON_CURRENCIES } from '../tables/fieldDisplay';
import type { Measure } from './measuresModel';
import { measureWriter } from './measureFormat';

type Format = NonNullable<Measure['format']>;
type Props = {
    format?: Format;
    onChange: (format: Format | undefined) => void;
    disabled?: boolean;
    definition?: unknown;
};

const currencies = typeof Intl.supportedValuesOf === 'function' ? Intl.supportedValuesOf('currency') : COMMON_CURRENCIES;

/** Keep the app's defaults until the maker chooses an explicit unit or precision. */
export default function MeasureDisplay({ format, onChange, disabled, definition }: Props) {
    const { t, locale } = useTranslation();
    const style = format?.style ?? (format ? 'number' : '');
    const auto = t('studio_workspace.default_format', 'Automatic');
    const codes = new Set([...COMMON_CURRENCIES, ...currencies, ...(format?.currency ? [format.currency] : [])]);
    const changeStyle = (to: string) => {
        if (!to) return onChange(undefined);
        const next: Format = { style: to as Format['style'] };
        if (format?.decimals !== undefined) next.decimals = format.decimals;
        onChange(next);
    };
    return (
        <fieldset className="studio-measure-appearance" disabled={disabled}>
            <label>{t('studio_workspace.display_number', 'Show as')}
                <Select value={style} onChange={(e) => changeStyle(e.target.value)}>
                    <option value="">{auto}</option>
                    <option value="number">{t('studio_workspace.number', 'Number')}</option>
                    <option value="currency">{t('studio_workspace.money', 'Currency amount')}</option>
                    <option value="percent">{t('studio_workspace.percent', 'Percentage')}</option>
                </Select>
            </label>
            {style === 'currency' && <label>{t('studio_workspace.currency', 'Currency')}
                <Select value={format?.currency ?? ''} onChange={(e) => onChange({ ...format, currency: e.target.value || undefined })}>
                    <option value="">{t('studio_workspace.app_currency', 'App default')}</option>
                    {[...codes].map((code) => <option key={code} value={code}>{code}</option>)}
                </Select>
            </label>}
            {style && <label>{t('studio_workspace.precision', 'Decimal places')}
                <Select value={format?.decimals ?? ''} onChange={(e) => onChange({ ...format, decimals: e.target.value === '' ? undefined : Number(e.target.value) })}>
                    <option value="">{auto}</option>
                    {[0, 1, 2, 3, 4, 5, 6].map((n) => <option key={n} value={n}>{n}</option>)}
                </Select>
            </label>}
            {style && <p>{t('studio_workspace.format_sample', 'Example {value}', {
                value: measureWriter(format, locale, definition)(style === 'percent' ? 0.125 : 1234.56),
            })}</p>}
        </fieldset>
    );
}
