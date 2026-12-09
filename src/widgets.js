// -----------------------------------------------------------------------------
// Dashboard widgets (SDK v0.14+, Gladys 5.1+).
//
// `ryse_shades`: the shades at a glance — a live position tile per shade, the
// bridge link and the counts, and "open all" / "close all" buttons.
//
// Each entry of WIDGETS is keyed by the widget `key` of the manifest and
// exposes `get(service, { language })` (registered with `onWidgetGet`) and
// `action(service, { actionKey, params })` (registered with
// `onWidgetAction`). The content is checked by `validateWidgetContent` in
// test/widgets.test.js.
// -----------------------------------------------------------------------------

import { createLogger, WIDGET_COLORS } from '@gladysassistant/integration-sdk';
import { shadeName } from './devices/index.js';
import { FEATURE, shadeIds } from './devices/shade.js';
import { POSITION_CLOSED, POSITION_OPEN } from './ryse.js';

const logger = createLogger({ name: 'widgets' });

export const SHADES_WIDGET = 'ryse_shades';

const ACTIONS = { OPEN_ALL: 'open_all', CLOSE_ALL: 'close_all' };

// The content budget: 8 components, so 5 tiles next to the status list and
// the two buttons.
const MAX_TILES = 5;
const TILE_LABEL_MAX = 24;

const TEXT = {
  notConfigured: {
    en: 'Enter the address of your MQTT broker in the integration configuration.',
    fr: "Saisissez l'adresse de votre broker MQTT dans la configuration de l'intégration.",
    de: 'Geben Sie die Adresse Ihres MQTT-Brokers in der Konfiguration der Integration ein.',
    es: 'Introduzca la dirección de su broker MQTT en la configuración de la integración.',
  },
  noShade: {
    en: 'No shade yet: start the Ryse bridge, or list your shades in the configuration.',
    fr: 'Aucun store pour le moment : démarrez la passerelle Ryse, ou listez vos stores dans la configuration.',
    de: 'Noch kein Rollo: Starten Sie die Ryse-Bridge oder tragen Sie Ihre Rollos in der Konfiguration ein.',
    es: 'Aún no hay persianas: inicie el puente Ryse o indique sus persianas en la configuración.',
  },
  bridge: { en: 'MQTT broker', fr: 'Broker MQTT', de: 'MQTT-Broker', es: 'Broker MQTT' },
  connected: { en: 'Connected', fr: 'Connecté', de: 'Verbunden', es: 'Conectado' },
  disconnected: { en: 'Disconnected', fr: 'Déconnecté', de: 'Getrennt', es: 'Desconectado' },
  online: {
    en: 'Shades reachable',
    fr: 'Stores joignables',
    de: 'Erreichbare Rollos',
    es: 'Persianas accesibles',
  },
  open: { en: 'Shades open', fr: 'Stores ouverts', de: 'Offene Rollos', es: 'Persianas abiertas' },
  openAll: { en: 'Open all', fr: 'Tout ouvrir', de: 'Alle öffnen', es: 'Abrir todas' },
  closeAll: { en: 'Close all', fr: 'Tout fermer', de: 'Alle schließen', es: 'Cerrar todas' },
};

const sentToast = (count) => ({
  en: `Command sent to ${count} shade(s).`,
  fr: `Commande envoyée à ${count} store(s).`,
  de: `Befehl an ${count} Rollo(s) gesendet.`,
  es: `Orden enviada a ${count} persiana(s).`,
});

function truncate(text, max) {
  return text.length <= max ? text : `${text.slice(0, max - 1)}…`;
}

function isCreated(service, shade) {
  const externalId = shadeIds(service.gladys, shade.address).device;
  return (service.gladys.devices ?? []).some((device) => device.external_id === externalId);
}

export function buildShadesContent(service) {
  const summary = service.summary();
  if (!summary.configured) {
    return { ttl_seconds: 300, components: [{ type: 'text', text: TEXT.notConfigured }] };
  }
  const components = [];
  // Live tiles: only the created shades have a feature Gladys knows.
  const tiles = service.registry
    .all()
    .filter((shade) => isCreated(service, shade))
    .slice(0, MAX_TILES);
  for (const shade of tiles) {
    components.push({
      type: 'value',
      label: truncate(shadeName(shade), TILE_LABEL_MAX),
      icon: 'sun',
      device_feature: shadeIds(service.gladys, shade.address).feature(FEATURE.POSITION),
    });
  }
  if (summary.total === 0) {
    components.push({ type: 'text', text: TEXT.noShade });
  }
  components.push({
    type: 'status',
    items: [
      {
        label: TEXT.bridge,
        icon: 'radio',
        value: summary.connected ? TEXT.connected : TEXT.disconnected,
        color: summary.connected ? WIDGET_COLORS.SUCCESS : WIDGET_COLORS.DANGER,
      },
      {
        label: TEXT.online,
        icon: 'bluetooth',
        value: `${summary.online} / ${summary.total}`,
        color:
          summary.total > 0 && summary.online === summary.total
            ? WIDGET_COLORS.SUCCESS
            : WIDGET_COLORS.NEUTRAL,
      },
      {
        label: TEXT.open,
        icon: 'sunrise',
        value: `${summary.open} / ${summary.total}`,
        color: WIDGET_COLORS.INFO,
      },
    ],
  });
  if (summary.total > 0) {
    components.push(
      {
        type: 'button',
        label: TEXT.openAll,
        icon: 'chevrons-up',
        style: 'primary',
        action: { key: ACTIONS.OPEN_ALL },
      },
      {
        type: 'button',
        label: TEXT.closeAll,
        icon: 'chevrons-down',
        style: 'secondary',
        action: { key: ACTIONS.CLOSE_ALL },
      },
    );
  }
  // The computed parts are nudged on every change (see refreshWidgets): the
  // TTL is a safety net.
  return { ttl_seconds: 300, components };
}

export const WIDGETS = {
  [SHADES_WIDGET]: {
    async get(service) {
      logger.debug(`onWidgetGet <- ${SHADES_WIDGET}`);
      return buildShadesContent(service);
    },

    async action(service, { actionKey }) {
      logger.info(`onWidgetAction <- ${SHADES_WIDGET}.${actionKey}`);
      const target = { [ACTIONS.OPEN_ALL]: POSITION_OPEN, [ACTIONS.CLOSE_ALL]: POSITION_CLOSED }[
        actionKey
      ];
      if (target === undefined) {
        // Throwing acks the action as failed: the message reaches the user.
        throw new Error(`Unknown widget action: ${actionKey}`);
      }
      let count = 0;
      for (const shade of service.registry.all()) {
        service.setPosition(shade, target);
        count += 1;
      }
      return sentToast(count);
    },
  },
};

/** Freshness nudge: ask the core to re-pull every widget now. */
export function refreshWidgets(gladys) {
  for (const key of Object.keys(WIDGETS)) {
    gladys.requestWidgetRefresh(key);
  }
}
