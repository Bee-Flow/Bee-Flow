import { Search } from 'lucide-react';
import { IconButton } from '@/ui/IconButton';
import useTranslation from '@/hooks/useTranslation';
import { usePhoneMenu } from '../shell/phone/phoneMenuContext';
import { openGlobalSearch } from './openSearch';

/**
 * The magnifier of a phone screen's top bar: opens the one search, the
 * phone's Ctrl+K. Renders nothing on a desktop (or outside the hub).
 */
export default function PhoneSearchButton() {
    const { t } = useTranslation();
    const openMenu = usePhoneMenu();
    if (!openMenu) return null;
    return <IconButton icon={Search} label={t('search.title', 'Search')} onClick={openGlobalSearch} data-testid="phone-search-button" />;
}
