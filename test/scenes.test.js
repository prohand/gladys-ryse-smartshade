import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { SCENE_ACTIONS } from '../src/scenes.js';
import { SCENE_TRIGGERS } from '../src/service.js';
import { shadeIds } from '../src/devices/shade.js';
import {
  ADDRESS,
  OTHER_ADDRESS,
  bridgeTopic,
  createService,
  discoveryMessage,
} from './support/fakes.js';

const manifest = JSON.parse(
  await readFile(new URL('../gladys-assistant-integration.json', import.meta.url), 'utf8'),
);
const declarationOf = (list, key) => manifest[list].find((entry) => entry.key === key);
const keysOf = (list) => (list ?? []).map((entry) => entry.key);

async function serviceWithTwoShades() {
  const context = await createService();
  for (const address of [ADDRESS, OTHER_ADDRESS]) {
    const { topic, payload } = discoveryMessage(address, address);
    await context.service.handleMessage(topic, Buffer.from(payload));
  }
  return context;
}

// Check the data of a fired event against the declaration of its trigger.
function assertDeclaredData(key, data) {
  const trigger = declarationOf('scene_triggers', key);
  // The core keeps the `fields` keys (filters) and the `variables` keys
  // (exposed to the scene): any other key would be silently dropped.
  const declared = [...keysOf(trigger.fields), ...keysOf(trigger.variables)];
  for (const [dataKey, value] of Object.entries(data)) {
    assert.ok(declared.includes(dataKey), `${key}: data.${dataKey} is not declared`);
    assert.ok(
      value === null || typeof value !== 'object',
      `${key}: data.${dataKey} not a primitive`,
    );
  }
  // Every select filter value must be one of its options.
  for (const field of trigger.fields.filter((f) => f.options)) {
    assert.ok(
      field.options.some((option) => option.value === data[field.key]),
      `${key}: data.${field.key} "${data[field.key]}" is not an option of the filter`,
    );
  }
}

test('every fired event carries only declared keys and valid filter values', async () => {
  const { gladys, service } = await createService();
  await service.handleMessage(bridgeTopic('availability'), Buffer.from('online'));
  await service.handleMessage(bridgeTopic('availability'), Buffer.from('offline'));
  await service.handleMessage(bridgeTopic('state'), Buffer.from('OPENING'));
  await service.handleMessage(bridgeTopic('position'), Buffer.from('100'));
  const fired = new Set(gladys.fake.sceneEvents.map((event) => event.key));
  assert.deepEqual([...fired].sort(), Object.values(SCENE_TRIGGERS).sort(), 'both triggers fire');
  for (const { key, data } of gladys.fake.sceneEvents) {
    assertDeclaredData(key, data);
    // A `"source": "devices"` filter stores a device external_id.
    assert.equal(data.device, shadeIds(gladys, ADDRESS).device);
  }
});

test('set_shades_position moves the chosen shades and returns the declared outputs', async () => {
  const { gladys, service, client } = await serviceWithTwoShades();
  const outputs = await SCENE_ACTIONS.set_shades_position(service, {
    fields: { shades: [shadeIds(gladys, OTHER_ADDRESS).device], position: 30 },
  });
  assert.deepEqual(outputs, { commanded: 1 });
  assert.deepEqual(client.published, [
    { topic: `ryse/Ryse Controller/${OTHER_ADDRESS}/set_position`, payload: '30' },
  ]);
  const declared = keysOf(declarationOf('scene_actions', 'set_shades_position').outputs);
  for (const key of Object.keys(outputs)) {
    assert.ok(declared.includes(key), `output "${key}" is not declared, the core would drop it`);
  }
});

test('an empty selection means every shade', async () => {
  const { service, client } = await serviceWithTwoShades();
  const outputs = await SCENE_ACTIONS.set_shades_position(service, {
    fields: { shades: [], position: 0 },
  });
  assert.deepEqual(outputs, { commanded: 2 });
  assert.equal(client.published.length, 2);
});

test('stop_shades sends the shades with a known position back to it', async () => {
  const { service, client } = await serviceWithTwoShades();
  await service.handleMessage(bridgeTopic('position'), Buffer.from('55'));
  const outputs = await SCENE_ACTIONS.stop_shades(service, { fields: {} });
  // The other shade never reported its position: skipped, not fatal.
  assert.deepEqual(outputs, { commanded: 1 });
  assert.deepEqual(
    client.published.map((message) => message.payload),
    ['55'],
  );
});

test('a scene action fails when nothing could be sent (broker down)', async () => {
  const { service, client } = await serviceWithTwoShades();
  client.dropConnection();
  await assert.rejects(
    SCENE_ACTIONS.set_shades_position(service, { fields: { position: 100 } }),
    /Not connected/,
  );
});

test('an invalid position fails the action', async () => {
  const { service } = await serviceWithTwoShades();
  await assert.rejects(
    SCENE_ACTIONS.set_shades_position(service, { fields: { position: 'high' } }),
    /Invalid position/,
  );
});
