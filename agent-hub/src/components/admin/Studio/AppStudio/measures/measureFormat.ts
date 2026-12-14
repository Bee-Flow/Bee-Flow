import { makeValueFormatter } from '../runtime/chartPalette';
import { measureFormatOptions } from '../runtime/measureBinding';
import type { Measure } from './measuresModel';

/** The same units and fraction scale as a measure on an app screen. */
export function measureWriter(format: Measure['format'], locale: string, definition?: unknown) {
    if (!format) return new Intl.NumberFormat(locale, { maximumFractionDigits: 2 }).format;
    const app = (definition as { format?: { currency?: string; language?: string; currencyDecimals?: number } } | undefined)?.format;
    return makeValueFormatter(format.style ?? 'number', {
        app: { language: locale, ...app }, options: measureFormatOptions(format, app?.currency),
    });
}
