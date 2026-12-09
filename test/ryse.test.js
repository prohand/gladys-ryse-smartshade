import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeAddress,
  parseAvailability,
  parseDiscovery,
  parseMotion,
  parsePosition,
  parseShadeList,
  parseStateTopic,
  platformIdOf,
  restMotionOf,
  restStateOf,
  setPositionTopic,
  subscriptionsFor,
} from '../src/ryse.js';

test('Bluetooth addresses are normalized whatever their separator or case', () => {
  for (const raw of [
    'aa:bb:cc:dd:ee:ff',
    'AA-BB-CC-DD-EE-FF',
    'aabbccddeeff',
    'AA_BB_CC_DD_EE_FF',
  ]) {
    assert.equal(normalizeAddress(raw), 'AA:BB:CC:DD:EE:FF', raw);
  }
  // macOS bridges see CoreBluetooth UUIDs: kept, upper-cased.
  assert.equal(
    normalizeAddress('8c6c3b2e-1f4a-4b7e-9d6a-0c1e2f3a4b5c'),
    '8C6C3B2E-1F4A-4B7E-9D6A-0C1E2F3A4B5C',
  );
});

test('the platform id of a shade is its address, hex only, stable across spellings', () => {
  assert.equal(platformIdOf('AA:BB:CC:DD:EE:FF'), 'aabbccddeeff');
  assert.equal(platformIdOf('aa-bb-cc-dd-ee-ff'), 'aabbccddeeff');
});

test('the bridge state topics are parsed, anything else is ignored', () => {
  assert.deepEqual(parseStateTopic('ryse/Ryse Controller/AA:BB:CC:DD:EE:FF/position', 'ryse'), {
    controller: 'Ryse Controller',
    topicAddress: 'AA:BB:CC:DD:EE:FF',
    address: 'AA:BB:CC:DD:EE:FF',
    kind: 'position',
  });
  assert.equal(parseStateTopic('ryse/ctl/AA:BB:CC:DD:EE:FF/state', 'ryse').kind, 'state');
  assert.equal(
    parseStateTopic('ryse/ctl/AA:BB:CC:DD:EE:FF/availability', 'ryse').kind,
    'availability',
  );
  // Our own command topic, another prefix, a bad address, a deeper topic.
  assert.equal(parseStateTopic('ryse/ctl/AA:BB:CC:DD:EE:FF/set_position', 'ryse'), null);
  assert.equal(parseStateTopic('other/ctl/AA:BB:CC:DD:EE:FF/position', 'ryse'), null);
  assert.equal(parseStateTopic('ryse/ctl/kitchen/position', 'ryse'), null);
  assert.equal(parseStateTopic('ryse/ctl/AA:BB:CC:DD:EE:FF/position/x', 'ryse'), null);
});

test('the Home Assistant discovery message of the bridge reveals a shade and its name', () => {
  // As ryse_mqtt publishes it (ha_helper.discovery_payload).
  const payload = JSON.stringify({
    name: 'Living room',
    command_topic: 'ryse/Ryse Controller/AA:BB:CC:DD:EE:FF/set',
    position_topic: 'ryse/Ryse Controller/AA:BB:CC:DD:EE:FF/position',
    set_position_topic: 'ryse/Ryse Controller/AA:BB:CC:DD:EE:FF/set_position',
    unique_id: 'AA:BB:CC:DD:EE:FF',
  });
  assert.deepEqual(parseDiscovery(payload, 'ryse'), {
    controller: 'Ryse Controller',
    topicAddress: 'AA:BB:CC:DD:EE:FF',
    address: 'AA:BB:CC:DD:EE:FF',
    name: 'Living room',
  });
});

test('discovery messages of other devices or broken JSON are ignored', () => {
  assert.equal(parseDiscovery('{not json', 'ryse'), null);
  assert.equal(parseDiscovery(JSON.stringify({ name: 'Garage door' }), 'ryse'), null);
  assert.equal(
    parseDiscovery(JSON.stringify({ set_position_topic: 'zigbee2mqtt/blind/set' }), 'ryse'),
    null,
  );
});

test('payloads are parsed strictly', () => {
  assert.equal(parsePosition('42'), 42);
  assert.equal(parsePosition(' 100\n'), 100);
  assert.equal(parsePosition('120'), 100, 'clamped');
  assert.equal(parsePosition('open'), null);
  assert.equal(parseMotion('opening'), 'OPENING');
  assert.equal(parseMotion('JAMMED'), null);
  assert.equal(parseAvailability('online'), 'online');
  assert.equal(parseAvailability('maybe'), null);
});

test('rest states follow the Home Assistant convention (100 = open)', () => {
  assert.equal(restStateOf(100), 'open');
  assert.equal(restStateOf(0), 'closed');
  assert.equal(restStateOf(35), 'partial');
  assert.equal(restMotionOf(100), 'OPEN');
  assert.equal(restMotionOf(0), 'CLOSED');
  assert.equal(restMotionOf(50), 'STOPPED');
});

test('commands go to the set_position topic the bridge listens to', () => {
  assert.equal(
    setPositionTopic('ryse', 'Ryse Controller', 'AA:BB:CC:DD:EE:FF'),
    'ryse/Ryse Controller/AA:BB:CC:DD:EE:FF/set_position',
  );
  assert.deepEqual(subscriptionsFor('ryse', 'homeassistant'), [
    'ryse/+/+/position',
    'ryse/+/+/state',
    'ryse/+/+/availability',
    'homeassistant/cover/+/+/config',
  ]);
});

test('the shade list of the configuration accepts names, bare addresses and separators', () => {
  const { shades, invalid } = parseShadeList(
    'Living room=aa:bb:cc:dd:ee:ff; 11-22-33-44-55-66\nKid=s room=A1B2C3D4E5F6, Kitchen=nope',
  );
  assert.deepEqual(shades, [
    { name: 'Living room', address: 'AA:BB:CC:DD:EE:FF' },
    { name: null, address: '11:22:33:44:55:66' },
    { name: 'Kid=s room', address: 'A1:B2:C3:D4:E5:F6' },
  ]);
  assert.deepEqual(invalid, ['Kitchen=nope']);
  assert.deepEqual(parseShadeList(''), { shades: [], invalid: [] });
});
