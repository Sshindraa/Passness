/**
 * Sonde synthétique non sensible de l'observabilité serveur.
 *
 * Envoie un unique événement de test (`Passness observability synthetic
 * probe`) via le même reporter scrubbé que les exceptions. N'affiche que
 * `sent` ou `disabled`, jamais le DSN. Sans `SENTRY_DSN`, n'effectue aucun
 * appel réseau et sort en code 0.
 */

import { sendObservabilityProbe } from './server';

async function main(): Promise<void> {
  let status: 'sent' | 'disabled' = 'disabled';
  try {
    status = await sendObservabilityProbe();
  } catch {
    status = 'disabled';
  }
  process.stdout.write(`${status}\n`);
}

void main();
