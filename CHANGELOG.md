# Changelog

All notable changes to this integration are documented in this file. The format
follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project
uses [semantic versioning](https://semver.org/).

Describe each change under `## [Unreleased]` as you make it. The Release
workflow moves that section under the version it ships, and the section becomes
the notes of the version's GitHub Release.

## [Unreleased]

## [1.0.0] - 2026-12-16

### Added

- Hisense air conditioners with the AEH-W4A1 Wi-Fi module, over the local
  network (TCP port 8888, the protocol of pyaehw4a1 and Home Assistant): one
  Gladys device per module with on/off, mode, setpoint (16-32 °C), indoor
  temperature, fan speed (including quiet and turbo), vertical and horizontal
  swing, and energy saving.
- Modules configured by IP address, or found by the "Search on the network"
  action.
- A dashboard widget listing every unit, with a "Turn all off" button.
- A scene trigger when a unit is changed with its remote or app, and two scene
  actions: turn on with settings, turn every unit off.
- Texts and documentation in English, French, German and Spanish.

[Unreleased]: https://github.com/guim31/gladys-hisense-aehw4a1/compare/v1.0.0...HEAD
[1.0.0]: https://github.com/guim31/gladys-hisense-aehw4a1/releases/tag/v1.0.0
