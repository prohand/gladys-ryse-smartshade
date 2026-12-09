// Test helpers: an in-memory MQTT client and a service wired to the SDK's
// fake Gladys. No network involved.

import { EventEmitter } from 'node:events';
import { createFakeGladys } from '@gladysassistant/integration-sdk/testing';
import { normalizeConfig } from '../../src/config.js';
import { ShadeRegistry } from '../../src/devices/index.js';
import { RyseService } from '../../src/service.js';

export const ADDRESS = 'AA:BB:CC:DD:EE:FF';
export const OTHER_ADDRESS = '11:22:33:44:55:66';
export const CONTROLLER = 'Ryse Controller';

export class FakeMqttClient extends EventEmitter {
  constructor(options) {
    super();
    this.options = options;
    this.connected = false;
    this.lastError = null;
    this.subscriptions = [];
    this.published = [];
    this.started = false;
    this.ended = false;
  }
  start() {
    this.started = true;
  }
  end() {
    this.ended = true;
    this.connected = false;
  }
  subscribe(filters) {
    this.subscriptions.push(...filters);
  }
  publish(topic, payload) {
    if (!this.connected) {
      throw new Error('Not connected to the MQTT broker');
    }
    this.published.push({ topic, payload: String(payload) });
  }
  // Test controls.
  acceptConnection() {
    this.connected = true;
    this.emit('connect');
  }
  dropConnection(err = new Error('connection reset')) {
    this.connected = false;
    this.lastError = err;
    this.emit('close', err);
  }
}

export function bridgeTopic(kind, address = ADDRESS) {
  return `ryse/${CONTROLLER}/${address}/${kind}`;
}

export function discoveryMessage(address = ADDRESS, name = 'Living room') {
  return {
    topic: `homeassistant/cover/${address.replace(/:/g, '_')}/${CONTROLLER}/config`,
    payload: JSON.stringify({
      name,
      set_position_topic: `ryse/${CONTROLLER}/${address}/set_position`,
      unique_id: address,
    }),
  };
}

/**
 * A service connected to a fake Gladys and a fake broker.
 * `created`: create the Gladys devices of these addresses (as the user would).
 */
export async function createService({ config = {}, connect = true } = {}) {
  const gladys = createFakeGladys();
  await gladys.connect();
  const clients = [];
  const refreshes = [];
  const service = new RyseService({
    gladys,
    registry: new ShadeRegistry({ file: null }),
    createClient: (options) => {
      const client = new FakeMqttClient(options);
      clients.push(client);
      return client;
    },
    onSummaryChanged: () => refreshes.push(Date.now()),
  });
  await service.applyConfig(normalizeConfig({ mqtt_url: 'mqtt://broker.lan:1883', ...config }));
  const client = clients.at(-1);
  if (connect && client) {
    client.acceptConnection();
    await flush();
  }
  return { gladys, service, client, clients, refreshes };
}

/** Create the Gladys devices of the discovered shades, as the user would. */
export async function createDevices(gladys, filter = () => true) {
  for (const device of gladys.fake.discoveredDevices.filter(filter)) {
    await gladys.fake.deviceCreated(device);
  }
}

// Let the fire-and-forget handlers of the service settle.
export const flush = () => new Promise((resolve) => setImmediate(resolve));
