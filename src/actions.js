// -----------------------------------------------------------------------------
// Manifest actions: the buttons of the Configuration screen (manifest
// `actions`), keyed by their `key`; index.js registers each one with
// `gladys.onAction(key, ...)`. The resolved message is shown under the button.
// -----------------------------------------------------------------------------

import { parseBrokerUrl } from './mqtt.js';

// How long the test waits for a connection in progress (the manifest grants
// the action 20 s).
const CONNECT_WAIT_MS = 8000;

function waitForConnection(service, timeoutMs) {
  if (service.connected || !service.client) {
    return Promise.resolve(service.connected);
  }
  return new Promise((resolve) => {
    const client = service.client;
    const done = (value) => {
      clearTimeout(timer);
      client.off('connect', onConnect);
      resolve(value);
    };
    const onConnect = () => done(true);
    const timer = setTimeout(() => done(service.connected), timeoutMs);
    client.on('connect', onConnect);
  });
}

export const ACTIONS = {
  async test_connection(service, { waitMs = CONNECT_WAIT_MS } = {}) {
    const summary = service.summary();
    if (!summary.configured) {
      return {
        en: 'No MQTT broker configured yet: enter its address and save.',
        fr: 'Aucun broker MQTT configuré : saisissez son adresse et enregistrez.',
        de: 'Noch kein MQTT-Broker konfiguriert: Adresse eingeben und speichern.',
        es: 'Aún no hay broker MQTT configurado: introduzca su dirección y guarde.',
      };
    }
    if (!(await waitForConnection(service, waitMs))) {
      const reason = service.lastError?.message ?? 'timeout';
      return {
        en: `Cannot reach the MQTT broker (${reason}). Check the address, the port and the credentials.`,
        fr: `Impossible de joindre le broker MQTT (${reason}). Vérifiez l'adresse, le port et les identifiants.`,
        de: `MQTT-Broker nicht erreichbar (${reason}). Prüfen Sie Adresse, Port und Zugangsdaten.`,
        es: `No se puede acceder al broker MQTT (${reason}). Compruebe la dirección, el puerto y las credenciales.`,
      };
    }
    const { host, port } = parseBrokerUrl(service.config.mqtt_url);
    const { total, online } = service.summary();
    return {
      en: `Connected to ${host}:${port}. Shades known: ${total} (reachable: ${online}).`,
      fr: `Connecté à ${host}:${port}. Stores connus : ${total} (joignables : ${online}).`,
      de: `Verbunden mit ${host}:${port}. Bekannte Rollos: ${total} (erreichbar: ${online}).`,
      es: `Conectado a ${host}:${port}. Persianas conocidas: ${total} (accesibles: ${online}).`,
    };
  },
};
