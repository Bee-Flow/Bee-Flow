import { X } from 'lucide-react';
import { useTranslation } from '@/hooks/useTranslation';
import { SearchField } from '@/ui/fields';
import { IconButton } from '@/ui/IconButton';
import { cx } from '@/ui/cx';

interface SearchInputProps {
    value: string;
    onChange: (value: string) => void;
    placeholder?: string;
    className?: string;
    autoFocus?: boolean;
}

/** The kit's search field over a list, with the clear button the console's lists have. */
export function SearchInput({ value, onChange, placeholder, className = '', autoFocus = false }: SearchInputProps) {
    const { t } = useTranslation();
    const label = placeholder ?? t('admin_subscriptions.ui_search', 'Search…');
    return (
        <div className={cx('relative', className)}>
            <SearchField value={value} onChange={onChange} label={label} autoFocus={autoFocus} className="pr-9 [&::-webkit-search-cancel-button]:hidden" />
            {value && (
                <span className="absolute right-1 top-1/2 -translate-y-1/2">
                    <IconButton icon={X} size="sm" onClick={() => onChange('')} label={t('admin_subscriptions.ui_clear_search', 'Clear search')} />
                </span>
            )}
        </div>
    );
}
