import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validateWidgetContent } from '@gladysassistant/integration-sdk';
import { createFakeGladys } from '@gladysassistant/integration-sdk/testing';
import { ACTIONS } from '../src/actions.js';
import { SHADES_WIDGET, WIDGETS, refreshWidgets } from '../src/widgets.js';
import {
  ADDRESS,
  OTHER_ADDRESS,
  bridgeTopic,
  createDevices,
  createService,
  discoveryMessage,
} from './support/fakes.js';

const widget = WIDGETS[SHADES_WIDGET];

async function serviceWithShades(count = 2) {
  const context = await createService();
  const addresses = [
    ADDRESS,
    OTHER_ADDRESS,
    ...Array.from(
      { length: Math.max(0, count - 2) },
      (_, i) => `00:00:00:00:00:${String(i + 10).padStart(2, '0')}`,
    ),
  ].slice(0, count);
  for (const address of addresses) {
    const { topic, payload } = discoveryMessage(address, `Shade ${address}`);
    await context.service.handleMessage(topic, Buffer.from(payload));
  }
  await createDevices(context.gladys);
  return context;
}

test('the widget content is rendered exactly as sent', async () => {
  const { service } = await serviceWithShades();
  await service.handleMessage(bridgeTopic('availability'), Buffer.from('online'));
  await service.handleMessage(bridgeTopic('position'), Buffer.from('100'));
  const content = await widget.get(service, { settings: {}, language: 'en', units: 'metric' });
  // [] = nothing the core would drop, truncate or trim to the content budget.
  assert.deepEqual(validateWidgetContent(content), []);
  const status = content.components.find((component) => component.type === 'status');
  assert.equal(status.items[1].value, '1 / 2', 'one shade reachable');
  assert.equal(status.items[2].value, '1 / 2', 'one shade open');
});

test('the live tiles follow the position of the created shades, 5 at most', async () => {
  const { gladys, service } = await serviceWithShades(8);
  const content = await widget.get(service, {});
  assert.deepEqual(validateWidgetContent(content), []);
  const tiles = content.components.filter((component) => component.device_feature);
  assert.equal(tiles.length, 5);
  const featureIds = new Set(
    gladys.fake.discoveredDevices.flatMap((device) => device.features.map((f) => f.external_id)),
  );
  for (const tile of tiles) {
    assert.ok(featureIds.has(tile.device_feature), `unknown feature ${tile.device_feature}`);
  }
});

test('the empty states are valid contents too', async () => {
  const unconfigured = await createService({ config: { mqtt_url: '' } });
  const notConfigured = await widget.get(unconfigured.service, {});
  assert.deepEqual(validateWidgetContent(notConfigured), []);
  assert.match(notConfigured.components[0].text.en, /MQTT broker/);

  const { service } = await createService();
  const noShade = await widget.get(service, {});
  assert.deepEqual(validateWidgetContent(noShade), []);
  assert.ok(!noShade.components.some((component) => component.type === 'button'));
});

test('the open all / close all buttons command every shade', async () => {
  const { service, client } = await serviceWithShades();
  const buttons = (await widget.get(service, {})).components.filter((c) => c.action);
  assert.equal(buttons.length, 2);
  for (const { action } of buttons) {
    const toast = await widget.action(service, {
      actionKey: action.key,
      params: action.params ?? {},
    });
    assert.ok(toast.en.length <= 200, 'toasts are capped at 200 characters');
    assert.ok(toast.es, 'the toast is in Spanish too');
  }
  assert.deepEqual(
    client.published.map((message) => message.payload),
    ['100', '100', '0', '0'],
  );
});

test('an unknown widget action fails, so the user sees the error', async () => {
  const { service } = await serviceWithShades();
  await assert.rejects(widget.action(service, { actionKey: 'unknown' }), /Unknown widget action/);
});

test('refreshWidgets nudges every widget', () => {
  const fresh = createFakeGladys();
  refreshWidgets(fresh);
  assert.deepEqual(fresh.fake.widgetRefreshes, Object.keys(WIDGETS));
});

test('a change of the bridge reports nudges the widget', async () => {
  const { service, refreshes } = await createService();
  const before = refreshes.length;
  await service.handleMessage(bridgeTopic('position'), Buffer.from('20'));
  assert.ok(refreshes.length > before);
});

test('the test_connection action reports the broker and the shades', async () => {
  const { service } = await serviceWithShades();
  const message = await ACTIONS.test_connection(service, { waitMs: 10 });
  assert.match(message.en, /broker\.lan:1883/);
  assert.match(message.fr, /Stores connus : 2/);
});

test('the test_connection action explains a broker it cannot reach', async () => {
  const { service } = await createService({ connect: false });
  service.client.lastError = new Error('ECONNREFUSED');
  const message = await ACTIONS.test_connection(service, { waitMs: 10 });
  assert.match(message.en, /ECONNREFUSED/);
  const unconfigured = await createService({ config: { mqtt_url: '' } });
  assert.match((await ACTIONS.test_connection(unconfigured.service)).en, /No MQTT broker/);
});
