// -----------------------------------------------------------------------------
// Minimal MQTT 3.1.1 client (QoS 0), on node:net / node:tls only.
//
// Why not an npm MQTT library: the integration only needs to subscribe to a
// handful of topics and publish short commands, and the SDK stays its only
// runtime dependency (smaller image, smaller supply chain). What it supports:
//   - CONNECT with optional username/password, clean session, keep-alive;
//   - SUBSCRIBE (QoS 0, wildcards), re-sent after every reconnection;
//   - PUBLISH QoS 0 out; PUBLISH QoS 0/1/2 in (acked as the spec requires);
//   - automatic reconnection with exponential backoff.
//
// The codec functions are exported for the tests; the client takes a
// `connect` factory so the tests drive it with an in-memory socket.
// -----------------------------------------------------------------------------

import { EventEmitter } from 'node:events';
import net from 'node:net';
import tls from 'node:tls';
import { randomBytes } from 'node:crypto';

export const PACKET = {
  CONNECT: 1,
  CONNACK: 2,
  PUBLISH: 3,
  PUBACK: 4,
  PUBREC: 5,
  PUBREL: 6,
  PUBCOMP: 7,
  SUBSCRIBE: 8,
  SUBACK: 9,
  PINGREQ: 12,
  PINGRESP: 13,
  DISCONNECT: 14,
};

// CONNACK return codes (MQTT 3.1.1 §3.2.2.3), for readable errors.
const CONNACK_ERRORS = {
  1: 'unacceptable protocol version',
  2: 'client identifier rejected',
  3: 'server unavailable',
  4: 'bad user name or password',
  5: 'not authorized',
};

const DEFAULT_PORTS = { 'mqtt:': 1883, 'mqtts:': 8883 };

/**
 * Parse a broker URL (`mqtt://host:1883`, `mqtts://host:8883`, or a bare
 * `host[:port]`). Throws on anything else.
 */
export function parseBrokerUrl(raw) {
  const text = String(raw ?? '').trim();
  if (!text) {
    throw new Error('The MQTT broker address is empty');
  }
  const url = new URL(text.includes('://') ? text : `mqtt://${text}`);
  if (!(url.protocol in DEFAULT_PORTS)) {
    throw new Error(`Unsupported MQTT scheme "${url.protocol}" (use mqtt:// or mqtts://)`);
  }
  if (!url.hostname) {
    throw new Error('The MQTT broker address has no host');
  }
  return {
    tls: url.protocol === 'mqtts:',
    host: url.hostname.replace(/^\[|\]$/g, ''),
    port: url.port ? Number(url.port) : DEFAULT_PORTS[url.protocol],
    // Credentials written in the URL (`mqtt://user:pass@host`), if any.
    username: url.username ? decodeURIComponent(url.username) : undefined,
    password: url.password ? decodeURIComponent(url.password) : undefined,
  };
}

// --- Codec -------------------------------------------------------------------

function encodeRemainingLength(length) {
  const bytes = [];
  let value = length;
  do {
    let byte = value % 128;
    value = Math.floor(value / 128);
    if (value > 0) {
      byte |= 0x80;
    }
    bytes.push(byte);
  } while (value > 0);
  return Buffer.from(bytes);
}

function encodeString(text) {
  const bytes = Buffer.from(String(text), 'utf8');
  const length = Buffer.alloc(2);
  length.writeUInt16BE(bytes.length);
  return Buffer.concat([length, bytes]);
}

function packet(type, flags, body) {
  return Buffer.concat([
    Buffer.from([(type << 4) | flags]),
    encodeRemainingLength(body.length),
    body,
  ]);
}

function uint16(value) {
  const buffer = Buffer.alloc(2);
  buffer.writeUInt16BE(value);
  return buffer;
}

export function encodeConnect({ clientId, username, password, keepalive }) {
  let flags = 0x02; // clean session
  const payload = [encodeString(clientId)];
  if (username) {
    flags |= 0x80;
    payload.push(encodeString(username));
    if (password) {
      flags |= 0x40;
      payload.push(encodeString(password));
    }
  }
  const header = Buffer.concat([encodeString('MQTT'), Buffer.from([4, flags]), uint16(keepalive)]);
  return packet(PACKET.CONNECT, 0, Buffer.concat([header, ...payload]));
}

export function encodeSubscribe(packetId, filters) {
  const body = [uint16(packetId)];
  for (const filter of filters) {
    body.push(encodeString(filter), Buffer.from([0]));
  }
  return packet(PACKET.SUBSCRIBE, 0x02, Buffer.concat(body));
}

export function encodePublish(topic, payload, { retain = false } = {}) {
  const body = Buffer.concat([encodeString(topic), Buffer.from(String(payload), 'utf8')]);
  return packet(PACKET.PUBLISH, retain ? 0x01 : 0, body);
}

export const encodePingreq = () => Buffer.from([PACKET.PINGREQ << 4, 0]);
export const encodeDisconnect = () => Buffer.from([PACKET.DISCONNECT << 4, 0]);
const encodeAck = (type, flags, packetId) => packet(type, flags, uint16(packetId));

/**
 * Stream decoder: feed it raw socket chunks, it returns the complete packets
 * (`{ type, flags, body }`) and keeps the incomplete tail for the next chunk.
 */
export function createDecoder() {
  let pending = Buffer.alloc(0);
  return function decode(chunk) {
    pending = pending.length ? Buffer.concat([pending, chunk]) : chunk;
    const packets = [];
    for (;;) {
      if (pending.length < 2) {
        break;
      }
      let multiplier = 1;
      let length = 0;
      let offset = 1;
      let complete = false;
      while (offset < pending.length && offset <= 4) {
        const byte = pending[offset];
        length += (byte & 0x7f) * multiplier;
        multiplier *= 128;
        offset += 1;
        if ((byte & 0x80) === 0) {
          complete = true;
          break;
        }
      }
      if (!complete) {
        if (offset > 4) {
          throw new Error('Malformed MQTT remaining length');
        }
        break;
      }
      if (pending.length < offset + length) {
        break;
      }
      packets.push({
        type: pending[0] >> 4,
        flags: pending[0] & 0x0f,
        body: pending.subarray(offset, offset + length),
      });
      pending = pending.subarray(offset + length);
    }
    return packets;
  };
}

/** Decode the body of an incoming PUBLISH packet. */
export function decodePublish(flags, body) {
  const qos = (flags >> 1) & 0x03;
  const topicLength = body.readUInt16BE(0);
  const topic = body.subarray(2, 2 + topicLength).toString('utf8');
  let offset = 2 + topicLength;
  let packetId = null;
  if (qos > 0) {
    packetId = body.readUInt16BE(offset);
    offset += 2;
  }
  return { topic, payload: body.subarray(offset), qos, packetId, retain: (flags & 0x01) === 1 };
}

/** MQTT topic filter matching (`+` one level, `#` the remaining levels). */
export function topicMatches(filter, topic) {
  const filterLevels = filter.split('/');
  const topicLevels = topic.split('/');
  for (let i = 0; i < filterLevels.length; i += 1) {
    if (filterLevels[i] === '#') {
      return true;
    }
    if (i >= topicLevels.length) {
      return false;
    }
    if (filterLevels[i] !== '+' && filterLevels[i] !== topicLevels[i]) {
      return false;
    }
  }
  return filterLevels.length === topicLevels.length;
}

// --- Client ------------------------------------------------------------------

function defaultConnect({ host, port, tls: useTls }) {
  // Self-signed certificates are the norm on a home broker: TLS encrypts the
  // traffic, the LAN is the trust boundary.
  return useTls
    ? tls.connect({ host, port, servername: host, rejectUnauthorized: false })
    : net.connect({ host, port });
}

/**
 * MQTT client with automatic reconnection.
 *
 * Events: `connect` (CONNACK accepted), `close` (connection lost or refused,
 * with the Error when there is one), `message` (topic, payload Buffer).
 */
export class MqttClient extends EventEmitter {
  /**
   * @param {object} options
   * @param {string} options.url broker URL
   * @param {string} [options.username]
   * @param {string} [options.password]
   * @param {number} [options.keepalive] seconds (default 60)
   * @param {Function} [options.connect] socket factory (tests)
   */
  constructor(options) {
    super();
    this.options = {
      keepalive: 60,
      reconnectBaseDelay: 1000,
      reconnectMaxDelay: 30000,
      ...options,
    };
    this.broker = parseBrokerUrl(options.url);
    this.clientId = options.clientId ?? `gladys-ryse-${randomBytes(4).toString('hex')}`;
    this.connected = false;
    this.lastError = null;
    this.subscriptions = new Set();
    this.socket = null;
    this.stopped = true;
    this.attempt = 0;
    this.packetId = 0;
    this.lastSeen = 0;
    this.timers = { reconnect: null, ping: null };
  }

  start() {
    this.stopped = false;
    this.#open();
  }

  /** Close for good (no reconnection). */
  end() {
    this.stopped = true;
    clearTimeout(this.timers.reconnect);
    clearInterval(this.timers.ping);
    if (this.socket) {
      if (this.connected) {
        this.socket.write(encodeDisconnect());
      }
      this.socket.destroy();
      this.socket = null;
    }
    this.connected = false;
  }

  /** Subscribe now if connected, and again after every reconnection. */
  subscribe(filters) {
    const fresh = filters.filter((filter) => !this.subscriptions.has(filter));
    for (const filter of fresh) {
      this.subscriptions.add(filter);
    }
    if (this.connected && fresh.length > 0) {
      this.socket.write(encodeSubscribe(this.#nextPacketId(), fresh));
    }
  }

  publish(topic, payload, options) {
    if (!this.connected) {
      throw new Error('Not connected to the MQTT broker');
    }
    this.socket.write(encodePublish(topic, payload, options));
  }

  #nextPacketId() {
    this.packetId = (this.packetId % 0xffff) + 1;
    return this.packetId;
  }

  #open() {
    const socket = (this.options.connect ?? defaultConnect)(this.broker);
    this.socket = socket;
    const decode = createDecoder();
    const readyEvent = this.broker.tls && !this.options.connect ? 'secureConnect' : 'connect';
    socket.once(readyEvent, () => {
      socket.write(
        encodeConnect({
          clientId: this.clientId,
          username: this.options.username ?? this.broker.username,
          password: this.options.username ? this.options.password : this.broker.password,
          keepalive: this.options.keepalive,
        }),
      );
    });
    socket.on('data', (chunk) => {
      this.lastSeen = Date.now();
      try {
        for (const incoming of decode(chunk)) {
          this.#handle(incoming);
        }
      } catch (err) {
        this.lastError = err;
        socket.destroy();
      }
    });
    socket.on('error', (err) => {
      this.lastError = err;
    });
    socket.on('close', () => this.#onClose(socket));
  }

  #handle({ type, flags, body }) {
    if (type === PACKET.CONNACK) {
      const code = body[1];
      if (code !== 0) {
        this.lastError = new Error(
          `MQTT connection refused: ${CONNACK_ERRORS[code] ?? `code ${code}`}`,
        );
        this.socket.destroy();
        return;
      }
      this.connected = true;
      this.attempt = 0;
      this.lastError = null;
      if (this.subscriptions.size > 0) {
        this.socket.write(encodeSubscribe(this.#nextPacketId(), [...this.subscriptions]));
      }
      clearInterval(this.timers.ping);
      this.timers.ping = setInterval(
        () => {
          // A broker that vanished without closing the TCP connection (power
          // cut, Wi-Fi drop) answers no PINGREQ: give up after 1.5 keep-alive.
          if (Date.now() - this.lastSeen > this.options.keepalive * 1500) {
            this.lastError = new Error('the broker stopped answering');
            this.socket?.destroy();
            return;
          }
          this.socket?.write(encodePingreq());
        },
        (this.options.keepalive * 1000) / 2,
      );
      this.timers.ping.unref?.();
      this.emit('connect');
      return;
    }
    if (type === PACKET.PUBLISH) {
      const message = decodePublish(flags, body);
      if (message.qos === 1) {
        this.socket.write(encodeAck(PACKET.PUBACK, 0, message.packetId));
      } else if (message.qos === 2) {
        this.socket.write(encodeAck(PACKET.PUBREC, 0, message.packetId));
      }
      this.emit('message', message.topic, message.payload, { retain: message.retain });
      return;
    }
    if (type === PACKET.PUBREL) {
      this.socket.write(encodeAck(PACKET.PUBCOMP, 0, body.readUInt16BE(0)));
    }
    // SUBACK, PINGRESP: nothing to do.
  }

  #onClose(socket) {
    if (socket !== this.socket) {
      return;
    }
    const wasConnected = this.connected;
    this.connected = false;
    this.socket = null;
    clearInterval(this.timers.ping);
    if (wasConnected || this.attempt === 0) {
      this.emit('close', this.lastError);
    }
    if (this.stopped) {
      return;
    }
    const delay = Math.min(
      this.options.reconnectBaseDelay * 2 ** this.attempt,
      this.options.reconnectMaxDelay,
    );
    this.attempt += 1;
    this.timers.reconnect = setTimeout(() => this.#open(), delay);
    this.timers.reconnect.unref?.();
  }
}
