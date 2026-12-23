import { Clock, History, Lock, Search } from 'lucide-react';
import { SEARCH_GROUPS } from './searchGroups';
import { useId, useLayoutEffect, useRef } from 'react';
import { h, render } from 'vue';
import { SearchViews, type SearchModel } from './SearchViews';

// Only define the icons for this section. The same overlay and results page can coexist.
function SearchSymbols({ model, prefix }: { model: SearchModel; prefix: string }) {
    switch (model.mode) {
        case 'terms': return <><Clock id={prefix + 'clock'} /><Search id={prefix + 'search'} /></>;
        case 'older': return <Lock id={prefix + 'lock'} strokeWidth={1.75} />;
        case 'recent': return (
            <>
                <History id={prefix + 'history'} />
                <Search id={prefix + 'search'} />
                {SEARCH_GROUPS.map(({ key, Icon }) => <Icon key={key} id={prefix + key} />)}
            </>
        );
        case 'matches': return model.groups.map(({ def: { key, Icon } }) => <Icon key={key} id={prefix + key} />);
    }
}

/** React owns the host. Vue owns its children and patches them before focus and scroll effects. */
export default function SearchHost(model: SearchModel) {
    const prefix = useId() + '-';
    const host = useRef<HTMLDivElement>(null);
    useLayoutEffect(() => {
        const node = host.current;
        return () => { if (node) render(null, node); };
    }, []);
    useLayoutEffect(() => {
        if (host.current) render(h(SearchViews, { model, prefix }), host.current);
    });
    // Publish the row IDs only after Vue has mounted the options inside Suspense.
    const onRowPrefixChange = model.mode === 'matches' ? model.onRowPrefixChange : undefined;
    useLayoutEffect(() => {
        onRowPrefixChange?.(prefix);
        return () => onRowPrefixChange?.(null);
    }, [onRowPrefixChange, prefix]);
    const selected = model.mode === 'matches' ? model.selectedIdx : undefined;
    useLayoutEffect(() => {
        if (selected === undefined || selected < 0) return;
        host.current?.querySelector(`[data-idx="${selected}"]`)?.scrollIntoView?.({ block: 'nearest' });
    }, [selected]);
    return (
        <>
            <svg width="0" height="0" className="absolute" aria-hidden="true">
                <defs><SearchSymbols model={model} prefix={prefix} /></defs>
            </svg>
            <div ref={host} className="contents" />
        </>
    );
}
