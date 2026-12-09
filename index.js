// -----------------------------------------------------------------------------
// Entry point of the Ryse SmartShade integration.
//
// Role of this file: wire the SDK to the Ryse service (src/service.js). It
// holds no protocol logic; it only:
//   1. instantiates the SDK (connection, auth, reconnection: handled by it);
//   2. registers the event handlers BEFORE connect();
//   3. connects, then applies the configuration (MQTT link to the bridge).
//
// Environment variables provided by the Gladys supervisor to the container:
//   - GLADYS_HOST_API_URL         (host API URL)
//   - GLADYS_INTEGRATION_TOKEN    (integration-scoped JWT)
//   - GLADYS_INTEGRATION_SELECTOR (integration identifier)
// The SDK reads them automatically: `new GladysIntegration()` is enough.
// -----------------------------------------------------------------------------

import { GladysIntegration, logger } from '@gladysassistant/integration-sdk';
import { normalizeConfig } from './src/config.js';
import { RyseService } from './src/service.js';
import { ACTIONS } from './src/actions.js';
import { SCENE_ACTIONS } from './src/scenes.js';
import { WIDGETS, refreshWidgets } from './src/widgets.js';

const gladys = new GladysIntegration();
const service = new RyseService({ gladys, onSummaryChanged: () => refreshWidgets(gladys) });
service.init();

// --- Discovery: Gladys asks for the list of devices --------------------------
// The shades are announced by the bridge as they show up: the scan only
// re-publishes the ones known so far.
gladys.onScanRequest(async () => {
  logger.info('onScanRequest -> publishing the known shades');
  await service.publishDevices();
});

// --- Command: the user moves a shade -----------------------------------------
// Resolving acks the command; throwing (broker down, unknown position for a
// stop) acks it as failed with the message.
gladys.onSetValue(async (device, feature, value) => {
  logger.info(`onSetValue <- ${feature.external_id} = ${value}`);
  await service.onSetValue(device, feature, value);
});

// A created device: re-send its known states (Gladys dropped the earlier ones).
gladys.onDeviceCreated(async (device) => {
  await service.onDeviceCreated(device);
  refreshWidgets(gladys);
});

// --- Manifest actions: buttons in the Configuration screen -------------------
for (const [actionKey, handler] of Object.entries(ACTIONS)) {
  gladys.onAction(actionKey, (fields) => handler(service, { fields }));
}

// --- Scene actions -----------------------------------------------------------
// Scene TRIGGERS need no handler: the service fires them from the bridge
// reports with publishSceneEvent.
for (const [actionKey, handler] of Object.entries(SCENE_ACTIONS)) {
  gladys.onSceneAction(actionKey, (fields) => handler(service, { fields }));
}

// --- Dashboard widgets -------------------------------------------------------
for (const [widgetKey, widget] of Object.entries(WIDGETS)) {
  gladys.onWidgetGet(widgetKey, (request) => widget.get(service, request));
  gladys.onWidgetAction(widgetKey, (actionKey, params, { settings }) =>
    widget.action(service, { actionKey, params, settings }),
  );
}

// --- Configuration updated by the user ---------------------------------------
gladys.onConfigUpdated(async (newConfig) => {
  logger.info('onConfigUpdated -> new configuration received');
  await service.applyConfig(normalizeConfig(newConfig));
  refreshWidgets(gladys);
});

// --- Connection lifecycle ----------------------------------------------------
// The SDK logs the WebSocket lifecycle itself; this only (re)initializes the
// integration after every (re)connection to Gladys.
gladys.on('connected', async () => {
  try {
    await service.applyConfig(normalizeConfig(await gladys.getConfig()));
    // (Re)publish the shades and their badges: the nudges and publications
    // sent while Gladys was unreachable were lost.
    await service.publishDevices();
    await service.publishTransports();
    refreshWidgets(gladys);
  } catch (err) {
    logger.error('Post-connection initialization failed', err);
    await gladys
      .setConnectionStatus(false, {
        en: 'Initialization failed, check the integration logs.',
        fr: "L'initialisation a échoué, consultez les logs de l'intégration.",
        de: 'Die Initialisierung ist fehlgeschlagen, prüfen Sie die Logs der Integration.',
        es: 'La inicialización ha fallado, consulte los registros de la integración.',
      })
      .catch(() => {});
  }
});

// --- Graceful shutdown -------------------------------------------------------
gladys.handleShutdown((signal) => {
  logger.info(`Received ${signal} -> graceful shutdown`);
  service.stop();
});

// --- Startup -----------------------------------------------------------------
logger.info('Starting the Ryse SmartShade integration...');
gladys.connect().catch((err) => {
  logger.error('Initial connection failed', err);
  process.exit(1);
});
