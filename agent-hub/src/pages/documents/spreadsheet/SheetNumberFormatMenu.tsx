// The tool row's number format: a menu that shows the selected cells as a
// number with decimals, with a thousands separator, a percentage, euros or a
// date, or plainly again. Each choice carries how 1234.5 (or a date) then reads
// in the sheet's own notation; the active cell's format is the chosen one.

import { Hash } from 'lucide-react';
import useTranslation from '@/hooks/useTranslation';
import { Menu } from '@/ui/Menu';
import { formatCellValue } from '@/utils/sheetFormat';
import { NUMBER_FORMAT_CHOICES, type NumberFormatChoice } from './sheetNumberFormats';

/** 1234.5 for the numbers; a date serial (14 March 2026) for the date. */
const SAMPLE_NUMBER = 1234.5;
const SAMPLE_DATE = 46095;

interface SheetNumberFormatMenuProps {
    chosen: NumberFormatChoice;
    locale: 'nl' | 'en';
    disabled: boolean;
    onChoose: (choice: NumberFormatChoice) => void;
}

export default function SheetNumberFormatMenu({ chosen, locale, disabled, onChoose }: SheetNumberFormatMenuProps) {
    const { t } = useTranslation();
    const labels: Record<NumberFormatChoice, string> = {
        none: t('sheet_number_format.none', 'No format'),
        number: t('sheet_number_format.number', 'Number with decimals'),
        thousands: t('sheet_number_format.thousands', 'Thousands separator'),
        percent: t('sheet_number_format.percent', 'Percentage'),
        currency: t('sheet_number_format.currency', 'Euro'),
        date: t('sheet_number_format.date', 'Date'),
    };
    const items = NUMBER_FORMAT_CHOICES.map(({ id, format }) => {
        const sample = format ? formatCellValue(format.type === 'date' ? SAMPLE_DATE : format.type === 'percent' ? 0.25 : SAMPLE_NUMBER, format, locale) : null;
        return { id, label: labels[id], hint: sample?.text, checked: id === chosen, onSelect: () => onChoose(id) };
    });
    return <Menu icon={Hash} size="sm" align="left" disabled={disabled} label={t('sheet_number_format.label', 'Number format of the selected cells')} items={items} />;
}
