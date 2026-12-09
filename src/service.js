// -----------------------------------------------------------------------------
// The Ryse service: the MQTT link to the bridge on one side, Gladys on the
// other. It owns the broker connection, turns the bridge reports into device
// states, transport badges and scene events, and the Gladys commands into
// bridge commands.
//
// Everything Gladys-facing goes through the SDK client handed in (the real
// one in index.js, the fake Gladys in the tests); the MQTT client is created
// through a factory for the same reason.
// -----------------------------------------------------------------------------

import { createLogger, DEVICE_TRANSPORTS } from '@gladysassistant/integration-sdk';
import { MqttClient, parseBrokerUrl } from './mqtt.js';
import {
  AVAILABILITY,
  FALLBACK_CONTROLLER,
  MOTION,
  clampPosition,
  parseAvailability,
  parseDiscovery,
  parseMotion,
  parsePosition,
  parseStateTopic,
  restMotionOf,
  restStateOf,
  setPositionTopic,
  subscriptionsFor,
} from './ryse.js';
import { ShadeRegistry, shadeName } from './devices/index.js';
import { COVER_STATE, FEATURE, coverStateOf, featureKeyOf, shadeIds } from './devices/shade.js';

const logger = createLogger({ name: 'ryse' });

// Scene trigger keys, as declared in the manifest `scene_triggers`. Keys are
// forever: scenes store them.
export const SCENE_TRIGGERS = {
  SHADE_MOVED: 'shade_moved',
  SHADE_AVAILABILITY_CHANGED: 'shade_availability_changed',
};

// A stable value re-sent every 30 minutes keeps it recently dated in Gladys.
const STATE_HEARTBEAT_MS = 30 * 60 * 1000;

const MESSAGES = {
  notConfigured: {
    en: 'Enter the address of the MQTT broker your Ryse bridge publishes to.',
    fr: "Saisissez l'adresse du broker MQTT sur lequel publie votre passerelle Ryse.",
    de: 'Geben Sie die Adresse des MQTT-Brokers ein, an den Ihre Ryse-Bridge sendet.',
    es: 'Introduzca la dirección del broker MQTT en el que publica su puente Ryse.',
  },
  connecting: {
    en: 'Connecting to the MQTT broker…',
    fr: 'Connexion au broker MQTT…',
    de: 'Verbindung zum MQTT-Broker wird hergestellt…',
    es: 'Conectando con el broker MQTT…',
  },
  disconnected: (reason) => ({
    en: `MQTT broker unreachable: ${reason}`,
    fr: `Broker MQTT injoignable : ${reason}`,
    de: `MQTT-Broker nicht erreichbar: ${reason}`,
    es: `Broker MQTT inaccesible: ${reason}`,
  }),
};

export class RyseService {
  /**
   * @param {object} options
   * @param {import('@gladysassistant/integration-sdk').GladysIntegration} options.gladys
   * @param {ShadeRegistry} [options.registry]
   * @param {(options: object) => MqttClient} [options.createClient]
   * @param {() => void} [options.onSummaryChanged] what summary() returns changed
   */
  constructor({ gladys, registry = new ShadeRegistry(), createClient, onSummaryChanged }) {
    this.gladys = gladys;
    this.onSummaryChanged = onSummaryChanged ?? (() => {});
    this.registry = registry;
    this.createClient = createClient ?? ((options) => new MqttClient(options));
    this.config = null;
    this.client = null;
    this.brokerKey = null;
    this.configError = null;
  }

  get connected() {
    return Boolean(this.client?.connected);
  }

  get lastError() {
    return this.configError ?? this.client?.lastError ?? null;
  }

  /** Load the persisted shades (once, at startup). */
  init() {
    this.registry.load();
  }

  /**
   * Apply a (new) configuration: shades typed by hand, broker connection.
   * The broker connection is only re-created when its settings changed.
   */
  async applyConfig(config) {
    const previous = this.config;
    this.config = config;
    if (config.invalidShades.length > 0) {
      logger.warn(`Ignored invalid shade entries: ${config.invalidShades.join(', ')}`);
    }
    const manualChanged = this.registry.setManualShades(config.manualShades);

    const brokerKey = JSON.stringify([
      config.mqtt_url,
      config.mqtt_username,
      config.mqtt_password,
      config.topic_prefix,
      config.discovery_prefix,
    ]);
    if (brokerKey !== this.brokerKey || !this.client) {
      this.brokerKey = brokerKey;
      this.#connect();
    }
    if (manualChanged && previous) {
      await this.publishDevices();
    }
    await this.reportConnectionStatus();
  }

  #connect() {
    this.stop();
    this.configError = null;
    if (!this.config.mqtt_url) {
      return;
    }
    try {
      parseBrokerUrl(this.config.mqtt_url);
    } catch (err) {
      this.configError = err;
      return;
    }
    const client = this.createClient({
      url: this.config.mqtt_url,
      username: this.config.mqtt_username || undefined,
      password: this.config.mqtt_password || undefined,
    });
    this.client = client;
    client.subscribe(subscriptionsFor(this.config.topic_prefix, this.config.discovery_prefix));
    client.on('connect', () => {
      // Never log the URL credentials: host and port only.
      logger.info('Connected to the MQTT broker');
      this.onSummaryChanged();
      this.#safely(async () => {
        await this.reportConnectionStatus();
        await this.publishTransports();
      });
    });
    client.on('close', (err) => {
      logger.warn(`MQTT connection lost${err ? `: ${err.message}` : ''}`);
      this.onSummaryChanged();
      this.#safely(async () => {
        await this.reportConnectionStatus();
        await this.publishTransports();
      });
    });
    client.on('message', (topic, payload) => {
      this.#safely(() => this.handleMessage(topic, payload));
    });
    client.start();
  }

  stop() {
    if (this.client) {
      this.client.removeAllListeners();
      this.client.end();
      this.client = null;
    }
  }

  #safely(task) {
    Promise.resolve()
      .then(task)
      .catch((err) => logger.error('Failed to relay a bridge report to Gladys', err));
  }

  async reportConnectionStatus() {
    if (!this.config?.mqtt_url) {
      await this.gladys.setConnectionStatus(false, MESSAGES.notConfigured);
      return;
    }
    if (this.connected) {
      await this.gladys.setConnectionStatus(true);
      return;
    }
    const error = this.lastError;
    await this.gladys.setConnectionStatus(
      false,
      error ? MESSAGES.disconnected(error.message) : MESSAGES.connecting,
    );
  }

  async publishDevices() {
    await this.gladys.publishDiscoveredDevices(this.registry.buildDevices(this.gladys));
  }

  // --- Bridge -> Gladys ------------------------------------------------------

  async handleMessage(topic, payload) {
    const { topic_prefix: prefix, discovery_prefix: discoveryPrefix } = this.config;
    if (topic.startsWith(`${discoveryPrefix}/`)) {
      const discovered = parseDiscovery(payload, prefix);
      if (discovered) {
        await this.#learn(discovered);
      }
      return;
    }
    const parsed = parseStateTopic(topic, prefix);
    if (!parsed) {
      return;
    }
    const shade = await this.#learn(parsed);
    if (parsed.kind === 'position') {
      await this.#onPosition(shade, parsePosition(payload));
    } else if (parsed.kind === 'state') {
      await this.#onMotion(shade, parseMotion(payload));
    } else {
      await this.#onAvailability(shade, parseAvailability(payload));
    }
  }

  async #learn(report) {
    const { shade, changed } = this.registry.learn(report);
    if (changed) {
      logger.info(`Shade ${shade.address} reported by the bridge`);
      this.onSummaryChanged();
      await this.publishDevices();
    }
    return shade;
  }

  #isCreated(shade) {
    const externalId = shadeIds(this.gladys, shade.address).device;
    return (this.gladys.devices ?? []).some((device) => device.external_id === externalId);
  }

  async #onPosition(shade, position) {
    if (position === null) {
      return;
    }
    const previous = shade.position;
    const moved = shade.movingSinceReport || (previous !== null && previous !== position);
    shade.position = position;
    shade.movingSinceReport = false;
    if (previous !== position) {
      this.onSummaryChanged();
    }
    // The bridge reports the position once the shade stopped: settle the
    // motion too when no final motion report came with it.
    if (
      shade.motion === null ||
      shade.motion === MOTION.OPENING ||
      shade.motion === MOTION.CLOSING
    ) {
      shade.motion = restMotionOf(position);
    }
    await this.#publishShadeStates(shade);
    const ids = shadeIds(this.gladys, shade.address);
    if (moved) {
      // One event per movement, on its end: the shade rests at `position`.
      await this.gladys.publishSceneEvent(SCENE_TRIGGERS.SHADE_MOVED, {
        device: ids.device,
        state: restStateOf(position),
        position,
        previous_position: previous,
      });
    }
  }

  async #onMotion(shade, motion) {
    if (motion === null) {
      return;
    }
    shade.motion = motion;
    if (motion === MOTION.OPENING || motion === MOTION.CLOSING) {
      shade.movingSinceReport = true;
    }
    await this.#publishShadeStates(shade);
  }

  /** Publish what is known of a shade (only the values that changed). */
  async #publishShadeStates(shade) {
    const ids = shadeIds(this.gladys, shade.address);
    const states = [];
    if (shade.position !== null) {
      states.push({
        device_feature_external_id: ids.feature(FEATURE.POSITION),
        state: shade.position,
      });
    }
    if (shade.motion !== null) {
      states.push({
        device_feature_external_id: ids.feature(FEATURE.STATE),
        state: coverStateOf(shade.motion),
      });
    }
    if (states.length > 0) {
      await this.gladys.publishChangedStates(states, { heartbeat: STATE_HEARTBEAT_MS });
    }
  }

  /**
   * The user created a shade device: Gladys dropped the states sent before
   * (the SDK forgot them), send the known ones again with its badge.
   */
  async onDeviceCreated(device) {
    const shade = this.findShade(device.external_id);
    if (!shade) {
      return;
    }
    await this.#publishShadeStates(shade);
    await this.publishTransports();
  }

  async #onAvailability(shade, availability) {
    if (availability === null) {
      return;
    }
    const previous = shade.available;
    shade.available = availability === AVAILABILITY.ONLINE;
    if (previous === shade.available) {
      return;
    }
    this.onSummaryChanged();
    await this.publishTransports();
    // An edge only: the first report after a restart is not a change.
    if (previous !== null) {
      await this.gladys.publishSceneEvent(SCENE_TRIGGERS.SHADE_AVAILABILITY_CHANGED, {
        device: shadeIds(this.gladys, shade.address).device,
        availability,
      });
    }
  }

  /** Transport badge of every created shade: local, or unreachable. */
  buildTransportEntries() {
    return this.registry
      .all()
      .filter((shade) => this.#isCreated(shade))
      .map((shade) => ({
        external_id: shadeIds(this.gladys, shade.address).device,
        transport:
          this.connected && shade.available !== false
            ? DEVICE_TRANSPORTS.LOCAL
            : DEVICE_TRANSPORTS.UNREACHABLE,
      }));
  }

  async publishTransports() {
    const entries = this.buildTransportEntries();
    for (let i = 0; i < entries.length; i += 100) {
      await this.gladys.publishTransports(entries.slice(i, i + 100));
    }
  }

  // --- Gladys -> bridge ------------------------------------------------------

  findShade(externalId) {
    return this.registry.findByExternalId(this.gladys, externalId);
  }

  /** Send a target position (0 closed .. 100 open) to one shade. */
  setPosition(shade, position) {
    const target = clampPosition(position);
    if (!Number.isFinite(target)) {
      throw new Error(`Invalid position: ${position}`);
    }
    if (!this.client) {
      throw new Error('The MQTT broker is not configured');
    }
    const topic = setPositionTopic(
      this.config.topic_prefix,
      shade.controller ?? FALLBACK_CONTROLLER,
      shade.topicAddress ?? shade.address,
    );
    this.client.publish(topic, String(target));
    logger.info(`${shadeName(shade)} -> ${target} %`);
    return target;
  }

  /**
   * Stop a shade. The Ryse motor has no stop command: like the official
   * component, send the last position it reported, which halts a movement
   * by sending it back there.
   */
  stopShade(shade) {
    if (shade.position === null) {
      throw new Error(`The position of ${shadeName(shade)} is not known yet, cannot stop it`);
    }
    return this.setPosition(shade, shade.position);
  }

  /** onSetValue: a command on the position or state feature of a shade. */
  async onSetValue(device, feature, value) {
    const shade = this.findShade(device.external_id);
    if (!shade) {
      throw new Error(`Unknown shade ${device.external_id}`);
    }
    const key = featureKeyOf(this.gladys, shade.address, feature.external_id);
    if (key === FEATURE.POSITION) {
      this.setPosition(shade, Number(value));
      return;
    }
    if (key === FEATURE.STATE) {
      const command = Number(value);
      if (command === COVER_STATE.OPEN) {
        this.setPosition(shade, 100);
      } else if (command === COVER_STATE.CLOSE) {
        this.setPosition(shade, 0);
      } else if (command === COVER_STATE.STOP) {
        this.stopShade(shade);
      } else {
        throw new Error(`Invalid shutter command: ${value}`);
      }
      return;
    }
    throw new Error(`Unknown feature ${feature.external_id}`);
  }

  /** Shades chosen in a multi-select (`source: "devices"`); all when empty. */
  resolveShades(externalIds) {
    const list = [externalIds ?? []].flat().filter((id) => typeof id === 'string' && id);
    if (list.length === 0) {
      return this.registry.all();
    }
    return list.map((id) => this.findShade(id)).filter(Boolean);
  }

  summary() {
    const shades = this.registry.all();
    return {
      configured: Boolean(this.config?.mqtt_url),
      connected: this.connected,
      error: this.lastError?.message ?? null,
      total: shades.length,
      online: shades.filter((shade) => shade.available === true).length,
      open: shades.filter((shade) => shade.position !== null && shade.position > 0).length,
    };
  }
}
