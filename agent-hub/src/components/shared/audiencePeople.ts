import type { TranslateFn } from '../../hooks/useTranslation';
import { tx } from './useAudienceActions';

/** "Ann", "Ann and Bob", "3 people": the people a thing is shared with by name. */
export function peopleLabel(t: TranslateFn, people: readonly { name: string }[]): string {
    if (people.length <= 2) {
        const names = people.map((p) => p.name);
        return names.length <= 1 ? (names[0] || '') : tx(t, 'visibility.names_and', '{head} and {last}', { head: names.slice(0, -1).join(', '), last: names[names.length - 1] });
    }
    return tx(t, 'visibility.n_people', '{count} people', { count: people.length });
}

/** What "Personal" says it does while people hold access by name: it takes theirs away. */
export function personalDescription(t: TranslateFn, people: readonly { name: string }[]): string {
    if (people.length === 1) return tx(t, 'visibility.personal_desc_person', 'Only you. {name} loses access.', { name: people[0].name });
    if (people.length > 1) return tx(t, 'visibility.personal_desc_people', 'Only you. The {count} people below lose access.', { count: people.length });
    return t('visibility.personal_desc', 'Only you can access');
}
