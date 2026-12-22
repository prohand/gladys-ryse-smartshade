# Changelog

All notable changes to this integration are documented in this file. The format
follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project
uses [semantic versioning](https://semver.org/).

Describe each change under `## [Unreleased]` as you make it. The Release
workflow moves that section under the version it ships, and the section becomes
the notes of the version's GitHub Release.

## [Unreleased]

## [1.1.1] - 2026-12-22

- Maintenance release, no functional change.

## [1.1.0] - 2026-12-09

### Added

- First version of the Ryse SmartShade integration, created from the Gladys JavaScript template.
- Ryse SmartShade motors as Gladys shutters (position 0-100 % and open / close / stop), driven locally through the `ryse_mqtt` Bluetooth to MQTT bridge and your MQTT broker.
- Automatic discovery of the shades announced by the bridge, kept across restarts, plus an optional list of shades typed in the configuration.
- Local / unreachable badge per shade, and the broker connection status in the Configuration screen.
- "Test the MQTT connection" button in the Configuration screen.
- Scene triggers "A shade finished moving" and "Shade reachability changed".
- Scene actions "Move shades to a position" and "Stop shades".
- "Ryse shades" dashboard widget: live positions, bridge link, open all / close all buttons.
- Documentation in English, French, German and Spanish, and a dedicated cover image.

### Changed

- `@gladysassistant/integration-sdk` checked at its latest version (0.16.1).

### Removed

- The example devices, the Open-Meteo weather driver and the demo scene trigger, scene action and widget of the template.

[Unreleased]: https://github.com/prohand/gladys-ryse-smartshade/compare/v1.1.1...HEAD
[1.1.1]: https://github.com/prohand/gladys-ryse-smartshade/compare/v1.1.0...v1.1.1
[1.1.0]: https://github.com/prohand/gladys-ryse-smartshade/releases/tag/v1.1.0
