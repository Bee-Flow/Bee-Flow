/**
 * The measures and the calendar of a data model as a hand save stores them (PUT /schema, the
 * Models tab): the same canonical form the builder's measure tools save (app_upsert_measure,
 * app_set_calendar), so a measure made by hand gets its id (`msr_…`) and key, the calendar its
 * canonical keys, the fields the measures read their indexes, and the model the version its words
 * need (2 once it holds measures or a calendar).
 *
 * Only those parts are touched: a model without measures and without a calendar is returned as it
 * came, and a model a newer installation wrote is left for the save to refuse.
 */

import { canonicalMeasures, canonicalCalendar, measuresModelVersion, indexMeasureFields } from './dataModel/measureCanonical.mts';
import type { Model } from '../core/dataEngine/measures/measurePaths.mts';
import { isDataModelNewer } from '../core/dataEngine/dataModel/modelVersion.mts';

const isPlainObject = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v);

/** `model` with its measures and calendar in the canonical form a save stores. */
export function canonicalMeasureSave<T>(model: T): T {
    if (!isPlainObject(model) || isDataModelNewer(model)) return model;
    const hasMeasures = Array.isArray(model.measures) && model.measures.length > 0;
    const hasCalendar = isPlainObject(model.calendar);
    if (!hasMeasures && !hasCalendar) return model;
    const repairs: string[] = [];
    // The tables are copied: marking an index must not change the caller's model.
    const out: Record<string, unknown> = { ...model, ...(Array.isArray(model.tables) ? { tables: structuredClone(model.tables) } : {}) };
    if (hasMeasures) {
        out.measures = canonicalMeasures(model, repairs);
        indexMeasureFields(out as Model, repairs);
    }
    if (hasCalendar) out.calendar = canonicalCalendar(model, repairs);
    const needed = measuresModelVersion(out);
    if (!(typeof out.modelVersion === 'number' && out.modelVersion >= needed)) out.modelVersion = needed;
    return out as T;
}
