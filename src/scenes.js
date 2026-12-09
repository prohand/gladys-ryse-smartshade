// -----------------------------------------------------------------------------
// Scene actions (SDK v0.14+, Gladys 5.1+).
//
// Declared in the manifest `scene_actions` field and handled here, keyed by
// the same `key`; index.js registers every entry with
// `gladys.onSceneAction(key, ...)`.
//
// Gladys' own "control a device" action already moves ONE shade. These act
// on several at once ("close every shade at sunset"), the empty selection
// meaning all of them, and tell the scene how many were commanded.
//
// Scene TRIGGERS are fired by the service from the bridge reports, see
// src/service.js. Never fire one as a consequence of an action: the movement
// reported afterwards by the shade is what fires `shade_moved`.
// -----------------------------------------------------------------------------

import { createLogger } from '@gladysassistant/integration-sdk';

const logger = createLogger({ name: 'scenes' });

/**
 * Run `command` on every chosen shade. Throws (the action fails, the scene
 * goes on) only when nothing could be sent at all.
 */
function commandShades(service, externalIds, command) {
  const shades = service.resolveShades(externalIds);
  let commanded = 0;
  let lastError = null;
  for (const shade of shades) {
    try {
      command(shade);
      commanded += 1;
    } catch (err) {
      lastError = err;
      logger.warn(`Shade ${shade.address}: ${err.message}`);
    }
  }
  if (commanded === 0 && lastError) {
    throw lastError;
  }
  return { commanded };
}

export const SCENE_ACTIONS = {
  // fields: { shades: string[] (device external_ids, empty = all), position: number }
  async set_shades_position(service, { fields }) {
    const position = Number(fields.position);
    if (!Number.isFinite(position)) {
      throw new Error(`Invalid position: ${fields.position}`);
    }
    logger.info(`Scene action set_shades_position <- ${position} %`);
    return commandShades(service, fields.shades, (shade) => service.setPosition(shade, position));
  },

  // fields: { shades: string[] }
  async stop_shades(service, { fields }) {
    logger.info('Scene action stop_shades');
    return commandShades(service, fields.shades, (shade) => service.stopShade(shade));
  },
};
