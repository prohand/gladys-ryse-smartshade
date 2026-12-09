// -----------------------------------------------------------------------------
// Device type: RYSE SMARTSHADE (one Bluetooth shade motor).
//
// Two features, the standard Gladys shutter pair, so the core shutter widget,
// the scene "control a device" action and the voice intents work unchanged:
//   - position (0..100 %, 100 = open, the Ryse and Home Assistant convention);
//   - state (-1 close, 0 stop, 1 open: Gladys' COVER_STATE values).
// Both are commands with feedback: the shade reports where it is through the
// bridge, the integration never assumes a command succeeded.
// -----------------------------------------------------------------------------

import {
  DEVICE_FEATURE_CATEGORIES,
  DEVICE_FEATURE_TYPES,
  DEVICE_FEATURE_UNITS,
} from '@gladysassistant/integration-sdk';
import { MOTION, POSITION_CLOSED, POSITION_OPEN, platformIdOf } from '../ryse.js';

// Device type segment of the external ids: never renamed (see CLAUDE.md).
export const DEVICE_TYPE = 'shade';

export const FEATURE = { POSITION: 'position', STATE: 'state' };

// Values of the shutter `state` feature (Gladys' COVER_STATE, which the SDK
// does not export: they are part of the shutter feature contract).
export const COVER_STATE = { CLOSE: -1, STOP: 0, OPEN: 1 };

export function shadeIds(gladys, address) {
  return gladys.externalIds(DEVICE_TYPE, platformIdOf(address));
}

export function defaultShadeName(address) {
  return `Ryse SmartShade ${address}`;
}

/** Discovery payload of one shade. */
export function buildShadeDevice(gladys, shade) {
  const ids = shadeIds(gladys, shade.address);
  return {
    name: shade.name ?? defaultShadeName(shade.address),
    external_id: ids.device,
    model: 'Ryse SmartShade',
    params: [{ name: 'BLUETOOTH_ADDRESS', value: shade.address }],
    features: [
      {
        name: 'Position',
        external_id: ids.feature(FEATURE.POSITION),
        category: DEVICE_FEATURE_CATEGORIES.SHUTTER,
        type: DEVICE_FEATURE_TYPES.SHUTTER.POSITION,
        unit: DEVICE_FEATURE_UNITS.PERCENT,
        min: POSITION_CLOSED,
        max: POSITION_OPEN,
        read_only: false,
        has_feedback: true,
        keep_history: true,
      },
      {
        name: 'Open / close',
        external_id: ids.feature(FEATURE.STATE),
        category: DEVICE_FEATURE_CATEGORIES.SHUTTER,
        type: DEVICE_FEATURE_TYPES.SHUTTER.STATE,
        min: COVER_STATE.CLOSE,
        max: COVER_STATE.OPEN,
        read_only: false,
        has_feedback: true,
        keep_history: false,
      },
    ],
  };
}

/** Shutter `state` value of a bridge motion report. */
export function coverStateOf(motion) {
  if (motion === MOTION.OPEN || motion === MOTION.OPENING) {
    return COVER_STATE.OPEN;
  }
  if (motion === MOTION.CLOSED || motion === MOTION.CLOSING) {
    return COVER_STATE.CLOSE;
  }
  return COVER_STATE.STOP;
}

/** Which feature of a shade an external_id designates, or null. */
export function featureKeyOf(gladys, address, featureExternalId) {
  const ids = shadeIds(gladys, address);
  return Object.values(FEATURE).find((key) => ids.feature(key) === featureExternalId) ?? null;
}
