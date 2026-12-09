// -----------------------------------------------------------------------------
// Ryse SmartShade protocol knowledge, as seen through the BLE -> MQTT bridge.
//
// A Ryse SmartShade is a Bluetooth LE motor (GATT service a72f2800-…, command
// characteristic a72f2802-…, state notifications on a72f2801-…). An external
// Gladys integration runs in a container without Bluetooth access, so the
// radio side is handled by a bridge running on a machine with Bluetooth near
// the shades — `ryse_mqtt` (https://github.com/ibielopolskyi/ryse_mqtt), which
// speaks the same GATT protocol as the Home Assistant Ryse component — and the
// integration talks to that bridge through the local MQTT broker.
//
// Bridge topics, `<controller>` being the bridge's own name and `<address>`
// the shade's Bluetooth address:
//   <prefix>/<controller>/<address>/position      "0".."100" (100 = open)
//   <prefix>/<controller>/<address>/state         OPEN|CLOSED|OPENING|CLOSING|STOPPED
//   <prefix>/<controller>/<address>/availability  online|offline
//   <prefix>/<controller>/<address>/set_position  "0".."100", written by us
//   <discovery>/cover/<address_>/<controller>/config  Home Assistant discovery
// The positions use the Home Assistant convention (100 = open, 0 = closed);
// the bridge inverts them for the motor (whose raw 0 is open).
// -----------------------------------------------------------------------------

export const DEFAULT_TOPIC_PREFIX = 'ryse';
export const DEFAULT_DISCOVERY_PREFIX = 'homeassistant';

// Controller segment used to command a shade the bridge never announced (a
// shade typed in the configuration): the bridge matches its commands on the
// shade address alone, whatever this segment.
export const FALLBACK_CONTROLLER = 'gladys';

export const POSITION_OPEN = 100;
export const POSITION_CLOSED = 0;

export const MOTION = {
  OPEN: 'OPEN',
  CLOSED: 'CLOSED',
  OPENING: 'OPENING',
  CLOSING: 'CLOSING',
  STOPPED: 'STOPPED',
};

export const AVAILABILITY = { ONLINE: 'online', OFFLINE: 'offline' };

// Where a stopped shade rests, for the scene trigger filter.
export const REST_STATE = { OPEN: 'open', CLOSED: 'closed', PARTIAL: 'partial' };

const MAC_PATTERN =
  /^([0-9a-f]{2})[:-]?([0-9a-f]{2})[:-]?([0-9a-f]{2})[:-]?([0-9a-f]{2})[:-]?([0-9a-f]{2})[:-]?([0-9a-f]{2})$/i;

/**
 * Canonical form of a Bluetooth address: `AA:BB:CC:DD:EE:FF` for a MAC (any
 * separator, any case, or none), the trimmed upper-cased value otherwise (on
 * macOS the bridge sees CoreBluetooth UUIDs instead of MACs).
 */
export function normalizeAddress(raw) {
  const text = String(raw ?? '')
    .trim()
    .replace(/_/g, ':');
  const match = text.match(MAC_PATTERN);
  if (match) {
    return match.slice(1).join(':').toUpperCase();
  }
  return text.toUpperCase();
}

/** The `platformId` of a shade for `gladys.externalIds`: its address, hex only. */
export function platformIdOf(address) {
  return normalizeAddress(address)
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
}

// CoreBluetooth identifier, what a bridge running on macOS sees.
const UUID_PATTERN = /^[0-9a-f]{8}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{12}$/i;

/** A MAC address (any separator) or a CoreBluetooth UUID. */
export function isValidAddress(raw) {
  const address = normalizeAddress(raw);
  return MAC_PATTERN.test(address) || UUID_PATTERN.test(address);
}

/**
 * Parse a bridge topic. Returns `{ controller, topicAddress, address, kind }`
 * or null when the topic is not one of the bridge state topics.
 */
export function parseStateTopic(topic, prefix = DEFAULT_TOPIC_PREFIX) {
  const levels = topic.split('/');
  if (levels.length !== 4 || levels[0] !== prefix) {
    return null;
  }
  const [, controller, topicAddress, kind] = levels;
  if (!['position', 'state', 'availability'].includes(kind) || !isValidAddress(topicAddress)) {
    return null;
  }
  return { controller, topicAddress, address: normalizeAddress(topicAddress), kind };
}

/**
 * Parse a Home Assistant discovery message published by the bridge. Returns
 * `{ controller, topicAddress, address, name }`, or null when the message is
 * not a Ryse cover of this bridge (another integration's discovery).
 */
export function parseDiscovery(payload, prefix = DEFAULT_TOPIC_PREFIX) {
  let config;
  try {
    config = JSON.parse(String(payload));
  } catch {
    return null;
  }
  const setTopic = config?.set_position_topic;
  if (typeof setTopic !== 'string') {
    return null;
  }
  const levels = setTopic.split('/');
  if (levels.length !== 4 || levels[0] !== prefix || levels[3] !== 'set_position') {
    return null;
  }
  const [, controller, topicAddress] = levels;
  if (!isValidAddress(topicAddress)) {
    return null;
  }
  const name = typeof config.name === 'string' && config.name.trim() ? config.name.trim() : null;
  return { controller, topicAddress, address: normalizeAddress(topicAddress), name };
}

export function setPositionTopic(prefix, controller, topicAddress) {
  return [prefix, controller, topicAddress, 'set_position'].join('/');
}

export function subscriptionsFor(prefix, discoveryPrefix) {
  return [
    `${prefix}/+/+/position`,
    `${prefix}/+/+/state`,
    `${prefix}/+/+/availability`,
    `${discoveryPrefix}/cover/+/+/config`,
  ];
}

/** "42" -> 42, clamped to 0..100; null for anything that is not a number. */
export function parsePosition(payload) {
  const text = String(payload).trim();
  if (!/^-?\d+(\.\d+)?$/.test(text)) {
    return null;
  }
  return clampPosition(Number(text));
}

export function clampPosition(value) {
  return Math.round(Math.min(POSITION_OPEN, Math.max(POSITION_CLOSED, Number(value))));
}

export function parseMotion(payload) {
  const text = String(payload).trim().toUpperCase();
  return Object.values(MOTION).includes(text) ? text : null;
}

export function parseAvailability(payload) {
  const text = String(payload).trim().toLowerCase();
  return Object.values(AVAILABILITY).includes(text) ? text : null;
}

export function restStateOf(position) {
  if (position >= POSITION_OPEN) {
    return REST_STATE.OPEN;
  }
  if (position <= POSITION_CLOSED) {
    return REST_STATE.CLOSED;
  }
  return REST_STATE.PARTIAL;
}

/** Motion report equivalent to a shade at rest at `position`. */
export function restMotionOf(position) {
  if (position >= POSITION_OPEN) {
    return MOTION.OPEN;
  }
  if (position <= POSITION_CLOSED) {
    return MOTION.CLOSED;
  }
  return MOTION.STOPPED;
}

/**
 * Parse the "shades" configuration text: entries separated by commas,
 * semicolons or line breaks, each `Name=AA:BB:CC:DD:EE:FF` or a bare address.
 * Invalid entries are reported apart so the user can be told.
 */
export function parseShadeList(text) {
  const shades = [];
  const invalid = [];
  for (const entry of String(text ?? '').split(/[,;\n]+/)) {
    const trimmed = entry.trim();
    if (!trimmed) {
      continue;
    }
    const separator = trimmed.lastIndexOf('=');
    const name = separator > 0 ? trimmed.slice(0, separator).trim() : null;
    const rawAddress = separator >= 0 ? trimmed.slice(separator + 1).trim() : trimmed;
    if (!isValidAddress(rawAddress)) {
      invalid.push(trimmed);
      continue;
    }
    shades.push({ name: name || null, address: normalizeAddress(rawAddress) });
  }
  return { shades, invalid };
}
