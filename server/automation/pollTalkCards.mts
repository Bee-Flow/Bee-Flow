/**
 * The Nextcloud Talk fallback for servers without reaction webhooks.
 * Claim one small batch at a time. Never hold a PostgreSQL connection
 * across an outbound request. Keep the concurrency limit per worker.
 */
export interface Card {
    id: string;
    approvalId: string;
    status?: string;
    stage?: string | null;
    organizationId?: string | null;
    userId?: string | null;
    externalRef?: { roomToken?: string; messageId?: string | number } | null;
}

interface Reaction {
    actorType?: string | null;
    actorId?: string | null;
    reaction: string;
}

type Context = import('./approvalDelivery.js').NcContext;
interface Ports {
    claim: (limit: number) => Promise<(Card | null)[]>;
    context: (userId: string, orgId: string) => Promise<Context | null>;
    list: (options: { ncFetch: Context['fetch']; baseUrl: string; roomToken: string; messageId: string | number }) => Promise<Reaction[]>;
    vote: (orgId: string, actor: string, roomToken: string, messageId: string | number, reaction: string) => Promise<boolean>;
    onError: (cause: unknown) => void;
}

interface Options {
    limit?: number;
    budgetMs?: number;
    now?: () => number;
}

export async function pollTalkCards(ports: Ports, { limit = 200, budgetMs = 20_000, now = Date.now }: Options = {}) {
    const deadline = now() + budgetMs;
    const max = Math.min(1000, Math.max(0, Math.floor(limit)));
    const contexts = new Map<string, Promise<Context | null>>();
    let claimed = 0;
    let checked = 0;
    let counted = 0;

    // Share an in-flight lookup only within the same tenant and owner.
    function contextFor(ownerId: string, orgId: string) {
        const key = JSON.stringify([orgId, ownerId]);
        let context = contexts.get(key);
        if (!context) {
            context = ports.context(ownerId, orgId).catch(error => {
                ports.onError(error);
                return null;
            });
            contexts.set(key, context);
        }
        return context;
    }

    async function read(card: Card | null) {
        const { roomToken, messageId } = card?.externalRef ?? {};
        if (!card?.userId || !card.organizationId || !roomToken || messageId == null) return;
        const orgId = card.organizationId;
        const ctx = await contextFor(card.userId, orgId);
        const remaining = deadline - now();
        if (!ctx || remaining <= 0) return;
        checked += 1;
        const signal = AbortSignal.timeout(Math.max(1, Math.min(5000, Math.floor(remaining))));
        const reactions = await ports.list({
            ncFetch: (url, init) => ctx.fetch(url, { ...init, signal }),
            baseUrl: ctx.baseUrl, roomToken, messageId,
        });
        // Keep the order of votes within a card. Every vote is checked
        // again by the same handler as a signed incoming webhook.
        for (const r of reactions) {
            if (!r.actorId || (r.actorType && r.actorType !== 'users')) continue;
            if (await ports.vote(orgId, r.actorId, roomToken, messageId, r.reaction)) counted += 1;
        }
    }

    while (claimed < max && now() < deadline) {
        const batch = Math.min(4, max - claimed);
        const cards = await ports.claim(batch).catch(error => {
            ports.onError(error);
            return [];
        });
        if (!cards.length) break;
        claimed += cards.length;
        await Promise.all(cards.map(card => read(card).catch(ports.onError)));
        if (cards.length < batch) break;
    }
    if (!claimed) return { checked, counted };
    return { checked, counted, timedOut: now() >= deadline };
}
