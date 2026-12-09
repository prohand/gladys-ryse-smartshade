// -----------------------------------------------------------------------------
// Integration configuration.
//
// The configuration is filled in by the user in Gladys, from the `config_schema`
// declared in `gladys-assistant-integration.json`. The SDK fetches it for you
// (`gladys.getConfig()`) and notifies you of every change through
// `gladys.onConfigUpdated()`.
//
// This module only provides defaults and normalizes the received object, so the
// rest of the code never has to deal with `undefined`.
// -----------------------------------------------------------------------------

import { DEFAULT_DISCOVERY_PREFIX, DEFAULT_TOPIC_PREFIX, parseShadeList } from './ryse.js';

// Defaults: they MUST stay consistent with the `default` values declared in the
// `config_schema` of the manifest.
export const DEFAULT_CONFIG = {
  // Address of the MQTT broker the Ryse bridge publishes to. No default in
  // the manifest: it depends on the user's network.
  mqtt_url: '',
  mqtt_username: '',
  mqtt_password: '',
  topic_prefix: DEFAULT_TOPIC_PREFIX,
  discovery_prefix: DEFAULT_DISCOVERY_PREFIX,
  // Optional list of shades typed by hand ("Living room=AA:BB:CC:DD:EE:FF, …"),
  // for a bridge whose discovery messages were missed.
  shades: '',
};

const text = (value, fallback) => {
  const trimmed = typeof value === 'string' ? value.trim() : '';
  return trimmed || fallback;
};

// An MQTT topic level: no wildcard, no separator.
const topicLevel = (value, fallback) => {
  const level = text(value, fallback);
  return /[/+#]/.test(level) ? fallback : level;
};

/**
 * Merge the user config with the defaults.
 * @param {Record<string, unknown>} raw config returned by the SDK
 */
export function normalizeConfig(raw = {}) {
  const shadeList = parseShadeList(raw.shades);
  return {
    ...DEFAULT_CONFIG,
    mqtt_url: text(raw.mqtt_url, DEFAULT_CONFIG.mqtt_url),
    // Credentials are taken as typed: a password may start with a space.
    mqtt_username: typeof raw.mqtt_username === 'string' ? raw.mqtt_username.trim() : '',
    mqtt_password: typeof raw.mqtt_password === 'string' ? raw.mqtt_password : '',
    topic_prefix: topicLevel(raw.topic_prefix, DEFAULT_CONFIG.topic_prefix),
    discovery_prefix: topicLevel(raw.discovery_prefix, DEFAULT_CONFIG.discovery_prefix),
    shades: typeof raw.shades === 'string' ? raw.shades : DEFAULT_CONFIG.shades,
    // Parsed form of `shades`, used by the code.
    manualShades: shadeList.shades,
    invalidShades: shadeList.invalid,
  };
}
