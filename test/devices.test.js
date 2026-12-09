import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  DEVICE_FEATURE_CATEGORIES,
  DEVICE_FEATURE_TYPES,
  DEVICE_FEATURE_UNITS,
} from '@gladysassistant/integration-sdk';
import { createFakeGladys } from '@gladysassistant/integration-sdk/testing';
import { ShadeRegistry } from '../src/devices/index.js';
import { buildShadeDevice, coverStateOf, featureKeyOf, shadeIds } from '../src/devices/shade.js';
import { ADDRESS, CONTROLLER, OTHER_ADDRESS } from './support/fakes.js';

const gladys = createFakeGladys();

function registryWithTwoShades() {
  const registry = new ShadeRegistry({ file: null });
  registry.learn({
    address: ADDRESS,
    topicAddress: ADDRESS,
    controller: CONTROLLER,
    name: 'Living room',
  });
  registry.setManualShades([{ address: OTHER_ADDRESS, name: 'Office' }]);
  return registry;
}

test('Gladys accepts the discovery payload of the shades', async () => {
  // The SDK fake checks it like the host API: external_id prefix, known
  // category/type/unit, the NOT NULL feature columns... A refusal is a 400
  // for the WHOLE list.
  const fresh = createFakeGladys();
  await fresh.publishDiscoveredDevices(registryWithTwoShades().buildDevices(fresh));
  assert.equal(fresh.fake.discoveredDevices.length, 2);
});

test('every feature carries the columns Gladys needs to create it', () => {
  for (const device of registryWithTwoShades().buildDevices(gladys)) {
    for (const feature of device.features) {
      const where = `${device.name} / ${feature.name ?? feature.external_id}`;
      assert.ok(typeof feature.name === 'string' && feature.name.length > 0, `${where}: name`);
      assert.ok(Number.isFinite(feature.min), `${where}: min must be a finite number`);
      assert.ok(Number.isFinite(feature.max), `${where}: max must be a finite number`);
      assert.ok(feature.min <= feature.max, `${where}: min must not exceed max`);
      assert.equal(typeof feature.read_only, 'boolean', `${where}: read_only`);
      assert.equal(typeof feature.has_feedback, 'boolean', `${where}: has_feedback`);
    }
  }
});

test('a shade is a Gladys shutter: position 0-100 % and open/close/stop state', () => {
  const device = buildShadeDevice(gladys, { address: ADDRESS, name: 'Living room' });
  const [position, state] = device.features;
  assert.equal(position.category, DEVICE_FEATURE_CATEGORIES.SHUTTER);
  assert.equal(position.type, DEVICE_FEATURE_TYPES.SHUTTER.POSITION);
  assert.equal(position.unit, DEVICE_FEATURE_UNITS.PERCENT);
  assert.deepEqual([position.min, position.max], [0, 100]);
  assert.equal(state.type, DEVICE_FEATURE_TYPES.SHUTTER.STATE);
  assert.deepEqual([state.min, state.max], [-1, 1]);
  assert.equal(device.should_poll, undefined, 'push only, never polled');
});

test('external ids are built from the Bluetooth address, never from the name', () => {
  const a = buildShadeDevice(gladys, { address: ADDRESS, name: 'Living room' });
  const b = buildShadeDevice(gladys, { address: ADDRESS, name: 'Renamed' });
  assert.equal(a.external_id, b.external_id);
  assert.equal(a.external_id, 'ext:test-integration:shade:aabbccddeeff');
});

test('featureKeyOf routes a feature external_id back to its key', () => {
  const ids = shadeIds(gladys, ADDRESS);
  assert.equal(featureKeyOf(gladys, ADDRESS, ids.feature('position')), 'position');
  assert.equal(featureKeyOf(gladys, ADDRESS, ids.feature('state')), 'state');
  assert.equal(featureKeyOf(gladys, ADDRESS, 'ext:other'), null);
});

test('motion reports map to the Gladys cover states', () => {
  assert.equal(coverStateOf('OPENING'), 1);
  assert.equal(coverStateOf('OPEN'), 1);
  assert.equal(coverStateOf('CLOSING'), -1);
  assert.equal(coverStateOf('CLOSED'), -1);
  assert.equal(coverStateOf('STOPPED'), 0);
});

test('findByExternalId returns the shade of a device, undefined otherwise', () => {
  const registry = registryWithTwoShades();
  const id = shadeIds(gladys, OTHER_ADDRESS).device;
  assert.equal(registry.findByExternalId(gladys, id).address, OTHER_ADDRESS);
  assert.equal(registry.findByExternalId(gladys, 'ext:nope'), undefined);
});

test('a shade removed from the configuration disappears unless the bridge reported it', () => {
  const registry = registryWithTwoShades();
  registry.setManualShades([]);
  assert.deepEqual(
    registry.all().map((shade) => shade.address),
    [ADDRESS],
  );
});

test('the shades learned from the bridge survive a restart through /data', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'ryse-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'shades.json');

  const first = new ShadeRegistry({ file });
  first.learn({
    address: ADDRESS,
    topicAddress: ADDRESS,
    controller: CONTROLLER,
    name: 'Living room',
  });
  first.setManualShades([{ address: OTHER_ADDRESS, name: 'Office' }]);
  const saved = JSON.parse(readFileSync(file, 'utf8'));
  assert.equal(saved.shades.length, 1, 'only the shades seen by the bridge are saved');

  const second = new ShadeRegistry({ file });
  second.load();
  const shade = second.get(ADDRESS);
  assert.equal(shade.discoveredName, 'Living room');
  assert.equal(shade.controller, CONTROLLER);
  assert.equal(shade.position, null, 'runtime state is not persisted');
});

test('a corrupted or missing registry file starts empty', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'ryse-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'shades.json');
  const missing = new ShadeRegistry({ file });
  missing.load();
  assert.equal(missing.all().length, 0);
  writeFileSync(file, '{broken');
  const corrupted = new ShadeRegistry({ file });
  corrupted.load();
  assert.equal(corrupted.all().length, 0);
});
