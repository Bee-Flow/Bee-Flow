/** The provider that will actually serve this model determines the available speeds. */
type Catalog = Pick<typeof import('../aiAgent.js'), 'getProviderForModel' | 'getModelsForProvider'>;

export const speedError = { error: 'The selected speed is unavailable for this model or provider.' };

async function availableSpeeds(model: string, catalog: Catalog): Promise<readonly string[]> {
    try {
        const { providerId } = await catalog.getProviderForModel(model);
        if (!providerId) return [];
        const models = await catalog.getModelsForProvider(providerId);
        return models.find(m => m.id === model)?.serviceTiers ?? [];
    } catch {
        // A missing model or unavailable provider cannot confirm a paid speed.
        return [];
    }
}

/** Call after authorisation. An unset speed requires no provider lookup. */
export async function supportsTierSpeeds(rows: unknown[], catalog: () => Catalog): Promise<boolean> {
    const checked = new Map<string, readonly string[]>();
    for (const row of rows) {
        if (!row || typeof row !== 'object') continue;
        const { modelId, serviceTier, euModelId, euServiceTier } = row as Record<string, unknown>;
        for (const [model, speed] of [[modelId, serviceTier], [euModelId, euServiceTier]]) {
            if (speed === undefined) continue;
            if (typeof model !== 'string' || !model || typeof speed !== 'string' ||
                !['default', 'fast', 'ultrafast'].includes(speed)) return false;
            if (!checked.has(model)) checked.set(model, await availableSpeeds(model, catalog()));
            if (!checked.get(model)?.includes(speed)) return false;
        }
    }
    return true;
}
