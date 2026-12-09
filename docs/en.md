# Ryse SmartShade

Control your **Ryse SmartShade** shade motors from Gladys, locally: open, close, stop, set a position, follow where each shade is, and use them in your scenes and dashboards.

## How it works

Ryse SmartShade motors speak **Bluetooth Low Energy**. Gladys integrations run in an isolated container that has no access to Bluetooth, so the radio side is handled by a small bridge, [ryse_mqtt](https://github.com/ibielopolskyi/ryse_mqtt), running on a machine with Bluetooth close to your shades (a Raspberry Pi, for example). The bridge talks to the shades and publishes their state on your **MQTT broker**; this integration connects to the same broker. Everything stays on your home network: no Ryse account, no cloud.

```
Shades  ⇄ Bluetooth ⇄  ryse_mqtt bridge  ⇄  MQTT broker  ⇄  Gladys
```

## Prerequisites

1. **An MQTT broker** on your network. The MQTT integration of Gladys installs one (Mosquitto): its address is the address of the Gladys machine, port 1883, with the user and password shown in that integration.
2. **The ryse_mqtt bridge**, on a machine with Bluetooth within range of the shades:
   - pair each shade: press its pair button 3 times, then with `sudo bluetoothctl`: `scan on`, find the `RZSS…` device, then `trust <address>` and `connect <address>`, and accept the pairing;
   - write the bridge configuration file, for example:

     ```ini
     [mqtt]
     hostname = 192.168.1.20
     username = gladys
     password = your-mqtt-password

     [home_assistant]
     discovery_prefix = homeassistant
     device_name = gladys

     [ryse]
     Living room = AA:BB:CC:DD:EE:FF
     Bedroom = 11:22:33:44:55:66

     [fast]
     Living room = true
     Bedroom = true
     ```

   - start it: `python ryse_mqtt my-config.conf`.

   `fast` keeps the Bluetooth link open: Gladys then sees at once the movements started from the Ryse app or a remote, at the cost of a little more battery. Without it, the bridge only connects to a shade when it receives a command.

If the bridge runs on the Gladys machine itself, disable the Bluetooth integration of Gladys or use a second adapter: two programs cannot share the same adapter.

## Installation

1. In Gladys, open **Integrations**, then the external integrations store.
2. Search for **Ryse SmartShade** and click **Install**.
3. Wait for the container to start: the integration shows up in the list.

## Configuration

Open the **Configuration** tab of the integration:

- **MQTT broker address**: `mqtt://<address>:1883` (or `mqtts://<address>:8883` for TLS);
- **MQTT user name** and **password**: leave empty if your broker accepts anonymous clients;
- **Bridge topic prefix** and **Discovery topic prefix**: keep `ryse` and `homeassistant` unless you changed them in the bridge;
- **Shades (optional)**: shades to add without waiting for the bridge to announce them, with their name, for example `Living room=AA:BB:CC:DD:EE:FF, Bedroom=11:22:33:44:55:66`. A name typed here wins over the name of the bridge.

Save, then click **Test the MQTT connection**: it tells whether the broker answers and how many shades are known.

## Usage

The shades show up in the **Discovery** tab of the integration as soon as the bridge announces them (when it starts, or when a shade reports its state). Add them: each shade becomes a Gladys shutter with two features:

- **Position**, from 0 % (closed) to 100 % (open);
- **Open / close**, with open, close and stop.

They work with the standard shutter widget of the dashboard, the "Control a device" scene action and the voice commands. Each shade shows a **local** badge, or **unreachable** when the bridge lost its Bluetooth link or the broker is down.

## Scenes and dashboards

**Scene triggers**

- **A shade finished moving**: fired once at the end of every movement, whether it came from Gladys, the Ryse app or a remote. Filters: the shade, the final position (fully open, fully closed, partly open). Variables: `position`, `previous_position`, `state`.
- **Shade reachability changed**: the bridge lost or regained the Bluetooth link to a shade (out of range, flat battery…). Filters: the shade, the new state (unreachable, reachable again). Variable: `availability`.

**Scene actions**

- **Move shades to a position**: several shades, or all of them when none is selected, go to the same position (0 = closed, 100 = open). Output: `commanded`, the number of shades commanded.
- **Stop shades**: stops the chosen shades (or all of them). Output: `commanded`.

**Dashboard widget**

- **Ryse shades**: the live position of up to five shades, the broker link, how many shades are reachable and open, and **Open all** / **Close all** buttons.

## Limits

- The Ryse motor has no stop command: like the official integration, **stop** sends the shade back to the last position it reported. Without `fast` mode on the bridge, that is the position where it started.
- The battery level is not exposed by the bridge.
- The bridge does not keep its messages on the broker: after a restart of the bridge, the positions show up again at the next movement (or immediately with `fast` mode).

## Help

A question or a problem? Ask on the [Gladys community forum](https://community.gladysassistant.com) or open an issue on the [GitHub repository](https://github.com/prohand/gladys-ryse-smartshade/issues).
