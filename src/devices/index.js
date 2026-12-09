// -----------------------------------------------------------------------------
// Shade registry.
//
// The shades are not known in advance: the bridge announces them (Home
// Assistant discovery message, or simply a state report), and the user may
// also type some in the configuration. The registry merges both sources and
// keeps the ones learned from the bridge in /data/shades.json — the bridge
// does not retain its discovery messages, so without it a restart of the
// integration would forget the shades until the bridge restarts too.
//
// The runtime state (position, motion, availability) lives here as well, in
// memory only: it is re-learned from the bridge.
// -----------------------------------------------------------------------------

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { createLogger } from '@gladysassistant/integration-sdk';
import { normalizeAddress } from '../ryse.js';
import { buildShadeDevice, defaultShadeName, shadeIds } from './shade.js';

const logger = createLogger({ name: 'shades' });

// The only writable volume of the container (read-only rootfs elsewhere).
export const DEFAULT_REGISTRY_FILE = `${process.env.DATA_DIR ?? '/data'}/shades.json`;

function newShade(address) {
  return {
    address,
    // As written in the bridge topics (the bridge matches commands on it).
    topicAddress: null,
    controller: null,
    discoveredName: null,
    manualName: null,
    // Learned from the bridge (persisted), as opposed to typed by hand only.
    seen: false,
    // Runtime state.
    position: null,
    motion: null,
    available: null,
    movingSinceReport: false,
  };
}

export function shadeName(shade) {
  return shade.manualName ?? shade.discoveredName ?? defaultShadeName(shade.address);
}

export class ShadeRegistry {
  /** @param {{ file?: string | null }} [options] null file = memory only (tests) */
  constructor({ file = DEFAULT_REGISTRY_FILE } = {}) {
    this.file = file;
    this.shades = new Map();
  }

  load() {
    if (!this.file) {
      return;
    }
    let saved;
    try {
      saved = JSON.parse(readFileSync(this.file, 'utf8'));
    } catch (err) {
      if (err.code !== 'ENOENT') {
        logger.warn(`Cannot read ${this.file}, starting with no known shade`, err);
      }
      return;
    }
    for (const entry of Array.isArray(saved?.shades) ? saved.shades : []) {
      if (typeof entry?.address !== 'string') {
        continue;
      }
      const shade = this.#ensure(normalizeAddress(entry.address));
      shade.topicAddress = entry.topicAddress ?? null;
      shade.controller = entry.controller ?? null;
      shade.discoveredName = entry.discoveredName ?? null;
      shade.seen = true;
    }
  }

  save() {
    if (!this.file) {
      return;
    }
    const shades = this.all()
      .filter((shade) => shade.seen)
      .map(({ address, topicAddress, controller, discoveredName }) => ({
        address,
        topicAddress,
        controller,
        discoveredName,
      }));
    try {
      mkdirSync(dirname(this.file), { recursive: true });
      writeFileSync(this.file, JSON.stringify({ shades }, null, 2));
    } catch (err) {
      logger.warn(`Cannot write ${this.file}: the shades will be re-learned after a restart`, err);
    }
  }

  #ensure(address) {
    let shade = this.shades.get(address);
    if (!shade) {
      shade = newShade(address);
      this.shades.set(address, shade);
    }
    return shade;
  }

  all() {
    return [...this.shades.values()].sort((a, b) => a.address.localeCompare(b.address));
  }

  get(address) {
    return this.shades.get(normalizeAddress(address));
  }

  /**
   * Record a shade reported by the bridge. Returns `{ shade, changed }`,
   * `changed` meaning the Gladys discovery list (names, shades) changed.
   */
  learn({ address, topicAddress, controller, name }) {
    const known = this.shades.has(address);
    const shade = this.#ensure(address);
    const before = JSON.stringify([
      shade.seen,
      shade.topicAddress,
      shade.controller,
      shadeName(shade),
    ]);
    shade.seen = true;
    shade.topicAddress = topicAddress ?? shade.topicAddress;
    shade.controller = controller ?? shade.controller;
    if (name) {
      shade.discoveredName = name;
    }
    const after = JSON.stringify([
      shade.seen,
      shade.topicAddress,
      shade.controller,
      shadeName(shade),
    ]);
    if (before !== after) {
      this.save();
    }
    return { shade, changed: !known || before !== after };
  }

  /**
   * Apply the shades typed in the configuration. Returns true when the
   * discovery list changed.
   */
  setManualShades(entries) {
    const before = this.#signature();
    const manual = new Map(entries.map(({ address, name }) => [address, name]));
    for (const shade of this.all()) {
      if (!manual.has(shade.address)) {
        shade.manualName = null;
        if (!shade.seen) {
          this.shades.delete(shade.address);
        }
      }
    }
    for (const [address, name] of manual) {
      this.#ensure(address).manualName = name ?? null;
    }
    return before !== this.#signature();
  }

  #signature() {
    return JSON.stringify(this.all().map((shade) => [shade.address, shadeName(shade)]));
  }

  findByExternalId(gladys, externalId) {
    return this.all().find((shade) => shadeIds(gladys, shade.address).device === externalId);
  }

  buildDevices(gladys) {
    return this.all().map((shade) =>
      buildShadeDevice(gladys, { address: shade.address, name: shadeName(shade) }),
    );
  }
}
