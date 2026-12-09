import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeConfig, DEFAULT_CONFIG } from '../src/config.js';

test('normalizeConfig applies the defaults when called with no argument', () => {
  const config = normalizeConfig();
  for (const [key, value] of Object.entries(DEFAULT_CONFIG)) {
    assert.equal(config[key], value, key);
  }
  assert.deepEqual(config.manualShades, []);
});

test('normalizeConfig trims the text fields and keeps the password as typed', () => {
  const config = normalizeConfig({
    mqtt_url: '  mqtt://broker.lan  ',
    mqtt_username: ' gladys ',
    mqtt_password: ' secret',
  });
  assert.equal(config.mqtt_url, 'mqtt://broker.lan');
  assert.equal(config.mqtt_username, 'gladys');
  assert.equal(config.mqtt_password, ' secret');
});

test('topic prefixes fall back to the defaults when empty or containing wildcards', () => {
  assert.equal(normalizeConfig({ topic_prefix: '' }).topic_prefix, 'ryse');
  assert.equal(normalizeConfig({ topic_prefix: 'ry/se' }).topic_prefix, 'ryse');
  assert.equal(normalizeConfig({ discovery_prefix: '#' }).discovery_prefix, 'homeassistant');
  assert.equal(normalizeConfig({ topic_prefix: 'blinds' }).topic_prefix, 'blinds');
});

test('the shade list is parsed, invalid entries set apart', () => {
  const config = normalizeConfig({ shades: 'Office=AA:BB:CC:DD:EE:FF, typo' });
  assert.deepEqual(config.manualShades, [{ name: 'Office', address: 'AA:BB:CC:DD:EE:FF' }]);
  assert.deepEqual(config.invalidShades, ['typo']);
});
