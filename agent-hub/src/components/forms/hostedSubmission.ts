/** Only the hosted endpoints add transport data. Keep the established
 * flat format unless a declared question would override one of its keys.
 * Question names cannot begin with an underscore. */
type Delivery = { csrf: string | null; issuedAt: number; nonce: string; website_url?: string };

export function hostedSubmission(answers: Record<string, unknown>, delivery: Delivery) {
    const collision = ['nonce', 'csrf', 'issuedAt', 'website_url'].some(key => Object.hasOwn(answers, key));
    return collision ? { __answers: answers, ...delivery } : { ...answers, ...delivery };
}
