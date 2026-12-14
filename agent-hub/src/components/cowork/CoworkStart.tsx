import { PanelsTopLeft, SlidersHorizontal } from 'lucide-react';
import { useTranslation } from '@/hooks/useTranslation';
import { pageIntent } from './coworkSheetPanels';
import type { BeeInputProps } from './useBeeHome';

export function Welcome({ blank }: { blank: boolean }) {
    const { t } = useTranslation();
    return <div className="cowork-welcome">
        <h2>{t('cowork_guide.heading', 'What would you like Bee to do?')}</h2>
        <p data-testid={blank ? 'cowork-start-line' : undefined}>{t('cowork_guide.start', 'Once or on a schedule. You’ll see the details before you start.')}</p>
    </div>;
}

export function SetupLinks({ destinations, text, edit }: Pick<BeeInputProps, 'destinations' | 'text' | 'edit'>) {
    const { t } = useTranslation();
    if (!destinations) return null;
    const setup = () => {
        if (!text.trim()) return destinations.panel({ kind: 'new' });
        // Never clear a newer request typed while an earlier save was in flight.
        let last = text;
        const sync = (value: string) => {
            const previous = last;
            last = value;
            edit(current => current === previous ? value : current);
        };
        destinations.panel({ kind: 'new', fromHome: { text, sync } });
    };
    return <div className="cowork-start-tools">
        <button type="button" {...pageIntent('new')} onClick={setup} data-testid="cowork-setup-direct">
            <SlidersHorizontal size={16} aria-hidden="true" />{t('cowork_routines.home.setup', 'Step by step')}
        </button>
        <button type="button" {...pageIntent('templates')} onClick={() => destinations.panel({ kind: 'templates' })}>
            <PanelsTopLeft size={16} aria-hidden="true" />{t('cowork_routines.home.templates', 'Templates')}
        </button>
    </div>;
}
