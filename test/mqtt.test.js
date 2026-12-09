import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import {
  MqttClient,
  PACKET,
  createDecoder,
  decodePublish,
  encodeConnect,
  encodePublish,
  encodeSubscribe,
  parseBrokerUrl,
  topicMatches,
} from '../src/mqtt.js';

// In-memory socket: records what the client writes, lets the test answer.
class FakeSocket extends EventEmitter {
  constructor() {
    super();
    this.written = [];
    this.destroyed = false;
  }
  write(buffer) {
    this.written.push(buffer);
  }
  destroy() {
    if (!this.destroyed) {
      this.destroyed = true;
      this.emit('close');
    }
  }
  packets() {
    const decode = createDecoder();
    return this.written.flatMap((buffer) => decode(buffer));
  }
}

const connack = (code = 0) => Buffer.from([PACKET.CONNACK << 4, 2, 0, code]);

function brokerPublish(topic, payload, qos = 0, packetId = 7) {
  const topicBytes = Buffer.from(topic);
  const parts = [Buffer.from([topicBytes.length >> 8, topicBytes.length & 0xff]), topicBytes];
  if (qos > 0) {
    parts.push(Buffer.from([packetId >> 8, packetId & 0xff]));
  }
  parts.push(Buffer.from(payload));
  const body = Buffer.concat(parts);
  return Buffer.concat([Buffer.from([(PACKET.PUBLISH << 4) | (qos << 1), body.length]), body]);
}

function createClient(options = {}) {
  const sockets = [];
  const client = new MqttClient({
    url: 'mqtt://broker.local:1883',
    connect: () => {
      const socket = new FakeSocket();
      sockets.push(socket);
      return socket;
    },
    reconnectBaseDelay: 1000,
    ...options,
  });
  return { client, sockets };
}

test('broker URLs are parsed with their default ports and credentials', () => {
  assert.deepEqual(parseBrokerUrl('mqtt://192.168.1.20'), {
    tls: false,
    host: '192.168.1.20',
    port: 1883,
    username: undefined,
    password: undefined,
  });
  assert.equal(parseBrokerUrl('mqtts://broker.lan').port, 8883);
  assert.equal(parseBrokerUrl('broker.lan:1884').port, 1884);
  const withCredentials = parseBrokerUrl('mqtt://gladys:p%40ss@broker.lan');
  assert.equal(withCredentials.username, 'gladys');
  assert.equal(withCredentials.password, 'p@ss');
  assert.throws(() => parseBrokerUrl('http://broker.lan'), /Unsupported MQTT scheme/);
  assert.throws(() => parseBrokerUrl(''), /empty/);
});

test('topic filters follow the MQTT wildcard rules', () => {
  assert.ok(topicMatches('ryse/+/+/position', 'ryse/ctl/AA:BB/position'));
  assert.ok(!topicMatches('ryse/+/+/position', 'ryse/ctl/AA:BB/state'));
  assert.ok(topicMatches('homeassistant/#', 'homeassistant/cover/x/y/config'));
  assert.ok(!topicMatches('ryse/+', 'ryse/a/b'));
});

test('the decoder reassembles packets split or merged across chunks', () => {
  const big = encodePublish('ryse/ctl/AA:BB:CC:DD:EE:FF/state', 'x'.repeat(300));
  const small = encodePublish('a/b', '1');
  const stream = Buffer.concat([big, small]);
  const decode = createDecoder();
  const packets = [
    ...decode(stream.subarray(0, 2)),
    ...decode(stream.subarray(2, 150)),
    ...decode(stream.subarray(150)),
  ];
  assert.equal(packets.length, 2);
  const first = decodePublish(packets[0].flags, packets[0].body);
  assert.equal(first.topic, 'ryse/ctl/AA:BB:CC:DD:EE:FF/state');
  assert.equal(first.payload.length, 300, 'multi-byte remaining length');
  assert.equal(decodePublish(packets[1].flags, packets[1].body).payload.toString(), '1');
});

test('CONNECT carries the credentials, SUBSCRIBE the filters', () => {
  const [connect] = createDecoder()(
    encodeConnect({ clientId: 'id', username: 'u', password: 'p', keepalive: 60 }),
  );
  assert.equal(connect.type, PACKET.CONNECT);
  assert.equal(connect.body.subarray(2, 6).toString(), 'MQTT');
  assert.equal(connect.body[7], 0x80 | 0x40 | 0x02, 'user, password and clean session flags');
  const [subscribe] = createDecoder()(encodeSubscribe(1, ['a/+', 'b/#']));
  assert.equal(subscribe.type, PACKET.SUBSCRIBE);
  assert.equal(subscribe.flags, 0x02, 'reserved SUBSCRIBE flags');
});

test('the client connects, subscribes, receives and publishes', () => {
  const { client, sockets } = createClient({ username: 'gladys', password: 'secret' });
  const received = [];
  client.on('message', (topic, payload) => received.push([topic, payload.toString()]));
  client.subscribe(['ryse/+/+/position']);
  client.start();
  const [socket] = sockets;
  socket.emit('connect');
  assert.equal(socket.packets()[0].type, PACKET.CONNECT);
  assert.equal(client.connected, false, 'not before the CONNACK');

  socket.emit('data', connack());
  assert.equal(client.connected, true);
  assert.equal(socket.packets()[1].type, PACKET.SUBSCRIBE, 'subscriptions sent once connected');

  socket.emit('data', brokerPublish('ryse/ctl/AA:BB:CC:DD:EE:FF/position', '40'));
  assert.deepEqual(received, [['ryse/ctl/AA:BB:CC:DD:EE:FF/position', '40']]);

  client.publish('ryse/ctl/AA:BB:CC:DD:EE:FF/set_position', '100');
  const sent = socket.packets().at(-1);
  assert.equal(sent.type, PACKET.PUBLISH);
  const message = decodePublish(sent.flags, sent.body);
  assert.equal(message.topic, 'ryse/ctl/AA:BB:CC:DD:EE:FF/set_position');
  assert.equal(message.payload.toString(), '100');
  client.end();
});

test('a QoS 1 message is acknowledged', () => {
  const { client, sockets } = createClient();
  client.start();
  sockets[0].emit('connect');
  sockets[0].emit('data', connack());
  sockets[0].emit('data', brokerPublish('ryse/x/AA:BB:CC:DD:EE:FF/state', 'OPEN', 1, 42));
  const puback = sockets[0].packets().at(-1);
  assert.equal(puback.type, PACKET.PUBACK);
  assert.equal(puback.body.readUInt16BE(0), 42);
  client.end();
});

test('a refused connection is reported and retried with backoff', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  const { client, sockets } = createClient();
  const closes = [];
  client.on('close', (err) => closes.push(err));
  client.start();
  sockets[0].emit('connect');
  sockets[0].emit('data', connack(4));
  assert.equal(client.connected, false);
  assert.match(client.lastError.message, /bad user name or password/);
  assert.equal(closes.length, 1);

  t.mock.timers.tick(1000);
  assert.equal(sockets.length, 2, 'retried after 1 s');
  sockets[1].emit('connect');
  sockets[1].emit('data', connack());
  assert.equal(client.connected, true);
  client.end();
});

test('publishing while disconnected throws, so the command fails visibly', () => {
  const { client } = createClient();
  assert.throws(() => client.publish('a/b', '1'), /Not connected/);
});

test('a lost connection reconnects and subscribes again', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  const { client, sockets } = createClient();
  client.subscribe(['ryse/+/+/state']);
  client.start();
  sockets[0].emit('connect');
  sockets[0].emit('data', connack());
  sockets[0].destroy();
  assert.equal(client.connected, false);
  t.mock.timers.tick(1000);
  sockets[1].emit('connect');
  sockets[1].emit('data', connack());
  assert.ok(sockets[1].packets().some((p) => p.type === PACKET.SUBSCRIBE));
  client.end();
  t.mock.timers.tick(60_000);
  assert.equal(sockets.length, 2, 'no reconnection after end()');
});

test('a broker that stops answering is dropped and reconnected', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'] });
  const { client, sockets } = createClient({ keepalive: 10 });
  client.start();
  sockets[0].emit('connect');
  sockets[0].emit('data', connack());
  t.mock.timers.tick(5000);
  assert.equal(sockets[0].packets().at(-1).type, PACKET.PINGREQ, 'pinged every keepalive / 2');
  t.mock.timers.tick(15_000);
  assert.equal(client.connected, false, 'no answer for 1.5 keepalive');
  assert.match(client.lastError.message, /stopped answering/);
  t.mock.timers.tick(1000);
  assert.equal(sockets.length, 2, 'reconnecting');
  client.end();
});
