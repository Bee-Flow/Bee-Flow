'use strict';

/**
 * The nodemailer transport options of one send. TLS is negotiated with
 * Node's defaults (TLS 1.2 or newer, its own cipher list): the component
 * never narrows the ciphers or lowers the version, so a server gets the same
 * protection as any other outbound connection of Bee Flow.
 *
 * Port 465 is implicit TLS; any other port upgrades with STARTTLS when the
 * server offers it.
 *
 * @param {{ smtpHost: string, smtpPort: number, smtpUsername: string, smtpPassword: string, useTLS?: boolean }} inputs
 */
function transportOptions(inputs) {
  return {
    host: inputs.smtpHost,
    port: inputs.smtpPort,
    secure: inputs.smtpPort === 465,
    tls: { minVersion: 'TLSv1.2' },
    auth: {
      user: inputs.smtpUsername,
      pass: inputs.smtpPassword,
    },
  };
}

module.exports = { transportOptions };
