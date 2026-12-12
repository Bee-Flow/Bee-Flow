/**
 * The extra panels of a model table's screen, each a tab in its right-hand panel after Steps, Access
 * and Refreshes. A panel that belongs to one model table (how fast its questions answer, for one)
 * registers here, and the screen (ModelTablePanel.tsx) mounts it with the table it shows.
 */
import { createElement, type ReactNode } from 'react';
import type { ModelTablesApi, ModelTablesView, ModelTableView } from '@/api/studioWarehouseModels';
import LinkPanel from './LinkPanel';
import PicturePanel from './PicturePanel';
import SpeedPanel from './SpeedPanel';

interface TableSidePanelContext {
    api: ModelTablesApi;
    appId: string;
    view: ModelTablesView;
    table: ModelTableView;
    disabled: boolean;
}

export interface TableSidePanel {
    id: string;
    /** The tab's label, in the reader's language. */
    label: (t: (key: string, fallback: string) => string) => string;
    render: (ctx: TableSidePanelContext) => ReactNode;
}

/** The registered extra panels, in the order their tabs show. */
export const TABLE_SIDE_PANELS: TableSidePanel[] = [
    { id: 'links', label: (t) => t('studio_links.tab', 'Links'), render: ({ api, appId, view, table, disabled }) => createElement(LinkPanel, { api, appId, view, table, disabled }) },
    { id: 'speed', label: (t) => t('studio_speed.tab', 'Speed'), render: ({ appId, table }) => createElement(SpeedPanel, { appId, tableId: table.id }) },
    { id: 'pictures', label: (t) => t('studio_time.tab', 'Pictures'), render: ({ appId, table, disabled }) => createElement(PicturePanel, { appId, table, disabled }) },
];
