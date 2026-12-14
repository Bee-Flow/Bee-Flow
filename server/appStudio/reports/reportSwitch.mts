/**
 * The switch of everything in a report that leaves the screen: the export of a visual, the delivery
 * of a report by mail (the `send_view` step) and a threshold on a measure (the `measureThreshold`
 * trigger). OFF unless the operator turns it on (STUDIO_REPORT_DELIVERY_ENABLED=1), and per
 * organisation the setting "report_delivery" can turn it off again (featureSwitch.mts).
 *
 * Reading a matrix or any other report needs no switch: it is a read of the screen.
 */

import { defineSwitch } from '../featureSwitch.mts';

export const reportDeliverySwitch = defineSwitch({
    name: 'report_delivery',
    env: 'STUDIO_REPORT_DELIVERY_ENABLED',
    defaultOn: false,
    label: 'Exporting reports, mailing reports and thresholds on measures',
});

/** The code a refusal carries when the switch is off. */
export const REPORT_DELIVERY_OFF = 'report_delivery_off';

/** The sentence for an organisation (null when the switch is on). */
export async function reportDeliveryOffSentence(orgId: string | null | undefined): Promise<string | null> {
    const state = await reportDeliverySwitch.state(orgId);
    return state.on ? null : reportDeliverySwitch.offSentence(state);
}
