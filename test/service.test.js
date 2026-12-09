import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEVICE_TRANSPORTS } from '@gladysassistant/integration-sdk';
import { normalizeConfig } from '../src/config.js';
import { SCENE_TRIGGERS } from '../src/service.js';
import { COVER_STATE, shadeIds } from '../src/devices/shade.js';
import {
  ADDRESS,
  CONTROLLER,
  OTHER_ADDRESS,
  bridgeTopic,
  createDevices,
  createService,
  discoveryMessage,
  flush,
} from './support/fakes.js';

const positionId = (gladys, address = ADDRESS) => shadeIds(gladys, address).feature('position');
const stateId = (gladys, address = ADDRESS) => shadeIds(gladys, address).feature('state');

test('the service subscribes to the bridge topics and reports the connection', async () => {
  const { gladys, client } = await createService();
  assert.deepEqual(client.subscriptions, [
    'ryse/+/+/position',
    'ryse/+/+/state',
    'ryse/+/+/availability',
    'homeassistant/cover/+/+/config',
  ]);
  assert.equal(client.started, true);
  assert.equal(gladys.fake.connectionStatus.connected, true);
});

test('without a broker address, the user is told what to enter', async () => {
  const { gladys, clients } = await createService({ config: { mqtt_url: '' } });
  assert.equal(clients.length, 0, 'no connection attempted');
  assert.equal(gladys.fake.connectionStatus.connected, false);
  assert.match(gladys.fake.connectionStatus.message.en, /MQTT broker/);
  assert.ok(gladys.fake.connectionStatus.message.de, 'the message is in German too');
});

test('an invalid broker address is reported, not thrown', async () => {
  const { gladys, clients } = await createService({ config: { mqtt_url: 'http://x' } });
  assert.equal(clients.length, 0);
  assert.match(gladys.fake.connectionStatus.message.en, /Unsupported MQTT scheme/);
});

test('a lost broker connection turns the status red, with the reason', async () => {
  const { gladys, client } = await createService();
  client.dropConnection(new Error('ECONNREFUSED'));
  await flush();
  assert.equal(gladys.fake.connectionStatus.connected, false);
  assert.match(gladys.fake.connectionStatus.message.fr, /ECONNREFUSED/);
});

test('the bridge discovery message publishes the shade with its name', async () => {
  const { gladys, service } = await createService();
  const { topic, payload } = discoveryMessage();
  await service.handleMessage(topic, Buffer.from(payload));
  const [device] = gladys.fake.discoveredDevices;
  assert.equal(device.name, 'Living room');
  assert.equal(device.external_id, shadeIds(gladys, ADDRESS).device);
  assert.equal(service.registry.get(ADDRESS).controller, CONTROLLER);
});

test('a shade seen only through its state reports is published too', async () => {
  const { gladys, service } = await createService();
  await service.handleMessage(bridgeTopic('position', OTHER_ADDRESS), Buffer.from('30'));
  assert.equal(gladys.fake.discoveredDevices.length, 1);
  assert.match(gladys.fake.discoveredDevices[0].name, /Ryse SmartShade 11:22:33:44:55:66/);
});

test('positions and motions become shutter states', async () => {
  const { gladys, service } = await createService();
  await service.handleMessage(bridgeTopic('state'), Buffer.from('OPENING'));
  assert.equal(gladys.fake.lastState(stateId(gladys)), COVER_STATE.OPEN);
  await service.handleMessage(bridgeTopic('state'), Buffer.from('STOPPED'));
  await service.handleMessage(bridgeTopic('position'), Buffer.from('40'));
  assert.equal(gladys.fake.lastState(positionId(gladys)), 40);
  assert.equal(gladys.fake.lastState(stateId(gladys)), COVER_STATE.STOP);
  await service.handleMessage(bridgeTopic('state'), Buffer.from('CLOSED'));
  assert.equal(gladys.fake.lastState(stateId(gladys)), COVER_STATE.CLOSE);
});

test('a first position report settles the state feature too', async () => {
  const { gladys, service } = await createService();
  await service.handleMessage(bridgeTopic('position'), Buffer.from('100'));
  assert.equal(gladys.fake.lastState(stateId(gladys)), COVER_STATE.OPEN);
});

test('an unchanged report is not sent to Gladys again', async () => {
  const { gladys, service } = await createService();
  await service.handleMessage(bridgeTopic('position'), Buffer.from('40'));
  const count = gladys.fake.states.length;
  await service.handleMessage(bridgeTopic('position'), Buffer.from('40'));
  assert.equal(gladys.fake.states.length, count);
});

test('shade_moved fires once at the end of each movement, with declared data only', async () => {
  const { gladys, service } = await createService();
  // First report after a restart: where the shade is, not a movement.
  await service.handleMessage(bridgeTopic('position'), Buffer.from('100'));
  assert.equal(gladys.fake.sceneEvents.length, 0);

  // A movement as the bridge reports it: motion, then final state + position.
  await service.handleMessage(bridgeTopic('state'), Buffer.from('CLOSING'));
  await service.handleMessage(bridgeTopic('state'), Buffer.from('STOPPED'));
  assert.equal(gladys.fake.sceneEvents.length, 0, 'nothing while moving');
  await service.handleMessage(bridgeTopic('position'), Buffer.from('35'));
  assert.deepEqual(gladys.fake.sceneEvents, [
    {
      key: SCENE_TRIGGERS.SHADE_MOVED,
      data: {
        device: shadeIds(gladys, ADDRESS).device,
        state: 'partial',
        position: 35,
        previous_position: 100,
      },
    },
  ]);
});

test('a movement back to the same position still fires shade_moved', async () => {
  const { gladys, service } = await createService();
  await service.handleMessage(bridgeTopic('position'), Buffer.from('0'));
  await service.handleMessage(bridgeTopic('state'), Buffer.from('OPENING'));
  await service.handleMessage(bridgeTopic('position'), Buffer.from('0'));
  assert.equal(gladys.fake.sceneEvents.length, 1);
  assert.equal(gladys.fake.sceneEvents[0].data.state, 'closed');
});

test('availability changes fire an event and update the transport badge', async () => {
  const { gladys, service } = await createService();
  await service.handleMessage(bridgeTopic('availability'), Buffer.from('online'));
  await createDevices(gladys);
  assert.equal(gladys.fake.sceneEvents.length, 0, 'the first report is not a change');

  await service.handleMessage(bridgeTopic('availability'), Buffer.from('offline'));
  assert.deepEqual(gladys.fake.sceneEvents.at(-1), {
    key: SCENE_TRIGGERS.SHADE_AVAILABILITY_CHANGED,
    data: { device: shadeIds(gladys, ADDRESS).device, availability: 'offline' },
  });
  assert.deepEqual(gladys.fake.transports.at(-1), {
    device_external_id: shadeIds(gladys, ADDRESS).device,
    transport: DEVICE_TRANSPORTS.UNREACHABLE,
  });

  await service.handleMessage(bridgeTopic('availability'), Buffer.from('offline'));
  assert.equal(gladys.fake.sceneEvents.length, 1, 'a repeated report is not a change');
  await service.handleMessage(bridgeTopic('availability'), Buffer.from('online'));
  assert.equal(gladys.fake.sceneEvents.at(-1).data.availability, 'online');
  assert.equal(gladys.fake.transports.at(-1).transport, DEVICE_TRANSPORTS.LOCAL);
});

test('the transport badges only cover the shades created in Gladys', async () => {
  const { gladys, service } = await createService();
  await service.handleMessage(bridgeTopic('position'), Buffer.from('10'));
  await service.handleMessage(bridgeTopic('position', OTHER_ADDRESS), Buffer.from('10'));
  await createDevices(gladys, (device) => device.external_id === shadeIds(gladys, ADDRESS).device);
  const entries = service.buildTransportEntries();
  assert.deepEqual(
    entries.map((entry) => entry.external_id),
    [shadeIds(gladys, ADDRESS).device],
  );
});

test('a position command is sent to the bridge topic of the shade', async () => {
  const { gladys, service, client } = await createService();
  const { topic, payload } = discoveryMessage();
  await service.handleMessage(topic, Buffer.from(payload));
  const [device] = gladys.fake.discoveredDevices;
  const position = device.features.find((f) => f.external_id === positionId(gladys));
  await service.onSetValue(device, position, 25);
  assert.deepEqual(client.published, [
    { topic: `ryse/${CONTROLLER}/${ADDRESS}/set_position`, payload: '25' },
  ]);
});

test('the open / close / stop commands of the state feature', async () => {
  const { gladys, service, client } = await createService();
  await service.handleMessage(bridgeTopic('position'), Buffer.from('60'));
  const [device] = gladys.fake.discoveredDevices;
  const state = device.features.find((f) => f.external_id === stateId(gladys));
  await service.onSetValue(device, state, COVER_STATE.OPEN);
  await service.onSetValue(device, state, COVER_STATE.CLOSE);
  // No stop command in the Ryse protocol: the last reported position.
  await service.onSetValue(device, state, COVER_STATE.STOP);
  assert.deepEqual(
    client.published.map((message) => message.payload),
    ['100', '0', '60'],
  );
  await assert.rejects(service.onSetValue(device, state, 5), /Invalid shutter command/);
});

test('stopping a shade whose position is unknown fails with a clear message', async () => {
  const { gladys, service } = await createService({
    config: { shades: `Office=${OTHER_ADDRESS}` },
  });
  await service.publishDevices();
  const [device] = gladys.fake.discoveredDevices;
  const state = device.features.find((f) => f.external_id === stateId(gladys, OTHER_ADDRESS));
  await assert.rejects(service.onSetValue(device, state, COVER_STATE.STOP), /not known yet/);
});

test('a shade typed in the configuration is commanded through a fallback controller', async () => {
  const { gladys, service, client } = await createService({
    config: { shades: `Office=${OTHER_ADDRESS}` },
  });
  await service.publishDevices();
  const [device] = gladys.fake.discoveredDevices;
  assert.equal(device.name, 'Office');
  const position = device.features.find((f) => f.external_id === positionId(gladys, OTHER_ADDRESS));
  await service.onSetValue(device, position, 100);
  assert.equal(client.published[0].topic, `ryse/gladys/${OTHER_ADDRESS}/set_position`);
});

test('a command while the broker is down fails, so Gladys shows the error', async () => {
  const { gladys, service, client } = await createService();
  await service.handleMessage(bridgeTopic('position'), Buffer.from('60'));
  client.dropConnection();
  const [device] = gladys.fake.discoveredDevices;
  const position = device.features.find((f) => f.external_id === positionId(gladys));
  await assert.rejects(service.onSetValue(device, position, 10), /Not connected/);
});

test('changing the broker settings reconnects, other changes do not', async () => {
  const { service, clients } = await createService();
  await service.applyConfig(
    normalizeConfig({ mqtt_url: 'mqtt://broker.lan:1883', shades: `A=${OTHER_ADDRESS}` }),
  );
  assert.equal(clients.length, 1, 'same broker, same connection');
  await service.applyConfig(normalizeConfig({ mqtt_url: 'mqtt://other.lan:1883' }));
  assert.equal(clients.length, 2);
  assert.equal(clients[0].ended, true, 'the old connection is closed');
});

test('the configured shade names override the bridge names', async () => {
  const { gladys, service } = await createService();
  const { topic, payload } = discoveryMessage();
  await service.handleMessage(topic, Buffer.from(payload));
  await service.applyConfig(
    normalizeConfig({ mqtt_url: 'mqtt://broker.lan:1883', shades: `Bay window=${ADDRESS}` }),
  );
  assert.equal(gladys.fake.discoveredDevices[0].name, 'Bay window');
});

test('a created device receives the states known before its creation', async () => {
  const { gladys, service } = await createService();
  await service.handleMessage(bridgeTopic('position'), Buffer.from('70'));
  await createDevices(gladys);
  const before = gladys.fake.states.length;
  await service.onDeviceCreated(gladys.fake.discoveredDevices[0]);
  assert.ok(gladys.fake.states.length > before, 'states sent again');
  assert.equal(gladys.fake.lastState(positionId(gladys)), 70);
});

test('messages of other topics are ignored', async () => {
  const { gladys, service } = await createService();
  await service.handleMessage('ryse/ctl/not-an-address/position', Buffer.from('1'));
  await service.handleMessage('homeassistant/cover/x/y/config', Buffer.from('{}'));
  assert.equal(gladys.fake.discoveredDevices.length, 0);
});
