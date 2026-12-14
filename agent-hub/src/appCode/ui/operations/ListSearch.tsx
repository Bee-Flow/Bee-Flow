import { Search, X } from 'lucide-react';
import type { Text } from './shared';

export function ListSearch({ t, label, value, set }: { t: Text; label: string; value: string; set: (value: string) => void }) {
    return (
        <label className="bfo-search">
            <Search size={16} aria-hidden />
            <input type="search" aria-label={label} placeholder={label} value={value} onChange={e => set(e.target.value)} />
            {value && <button type="button" aria-label={t('studio_operations.clear', 'Clear search')} onClick={() => set('')}><X size={14} aria-hidden /></button>}
        </label>
    );
}
