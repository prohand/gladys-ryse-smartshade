# Ryse SmartShade

Control Ryse SmartShade shade motors from [Gladys Assistant](https://gladysassistant.com), locally.

Ryse SmartShade motors speak Bluetooth LE, which Gladys external integrations cannot reach from their container. This integration drives them through the [`ryse_mqtt`](https://github.com/ibielopolskyi/ryse_mqtt) Bluetooth to MQTT bridge (the same GATT protocol as the Home Assistant Ryse component) and your MQTT broker: no Ryse account, no cloud.

- Each shade becomes a Gladys shutter: position 0-100 % and open / close / stop, with feedback.
- Shades discovered automatically from the bridge announcements, or listed by hand.
- Scene triggers (a shade finished moving, reachability changed), scene actions (move shades to a position, stop shades) and a dashboard widget.

Built with the official SDK [`@gladysassistant/integration-sdk`](https://github.com/GladysAssistant/integration-sdk-js), from the [official JavaScript template](https://github.com/GladysAssistant/integration-template-js).

## Install

From Gladys: **Integrations** → external integrations store → **Ryse SmartShade** → **Install**.

User documentation (bridge setup included): [English](docs/en.md) · [Français](docs/fr.md) · [Deutsch](docs/de.md) · [Español](docs/es.md).

## Develop

```bash
npm install
npm test
npm run lint
npm run format:check
```

```
index.js             SDK wiring only
src/service.js       MQTT link to the bridge <-> Gladys (states, badges, scene events, commands)
src/mqtt.js          minimal MQTT 3.1.1 client (node:net / node:tls, no dependency)
src/ryse.js          bridge topics and payloads, Bluetooth addresses
src/devices/         shade device payload and the shade registry (/data/shades.json)
src/actions.js       Configuration screen button
src/scenes.js        scene actions
src/widgets.js       dashboard widget
```

Edit in the browser: https://github.dev/prohand/gladys-ryse-smartshade · Open in a codespace: https://codespaces.new/prohand/gladys-ryse-smartshade

The Docker image is published by the **Release** workflow as `ghcr.io/prohand/gladys-ryse-smartshade:1.0.0`. SDK reference: [SDK README](https://github.com/GladysAssistant/integration-sdk-js#readme). Manifest and release process: [template README](https://github.com/GladysAssistant/integration-template-js#readme).

## License

[Apache-2.0](https://www.apache.org/licenses/LICENSE-2.0)
