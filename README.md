# Hisense AEH-W4A1 for Gladys Assistant

An external integration for [Gladys Assistant](https://gladysassistant.com)
that controls **Hisense air conditioners with the AEH-W4A1 Wi-Fi module** (and
the OEM brands using the same module) over the local network, as Home
Assistant's `hisense_aehw4a1` integration does. No account, no cloud.

> **Developed without the hardware: feedback welcome.** The protocol comes
> from the [pyaehw4a1](https://github.com/bannhead/pyaehw4a1) library and the
> integration was tested against a simulated module, not a real unit. Please
> report what works and what does not in the
> [issues](https://github.com/guim31/gladys-hisense-aehw4a1/issues).

Recent Hisense units set up in the ConnectLife app use another protocol (the
ConnectLife cloud): use the ConnectLife integration for them.

## Features

- One Gladys device per module: on/off, mode (cooling, heating, drying, fan),
  setpoint (16-32 °C), indoor temperature, fan speed (auto, quiet, low,
  medium, high, turbo), vertical and horizontal swing, energy saving.
- Units displaying Fahrenheit are shown in Celsius and commanded in
  Fahrenheit.
- Modules configured by IP address, or found by a **Search on the network**
  action (a TCP probe, `AT+XMV`, on every address of a /22 to /30 network).
- Dashboard widget: every unit at a glance, with a "Turn all off" button.
- Scene trigger: the unit was turned on or off, or its mode or setpoint
  changed, with the remote or the app (never fired by Gladys' own commands).
- Scene actions: turn on with a mode, setpoint and fan speed; turn every unit
  off.
- Texts in English, French, German and Spanish.

## Requirements

- Gladys Assistant 5.1.0 or later.
- Units already on the Wi-Fi (set up with the manufacturer's app), with a
  reserved IP address, TCP port 8888 reachable from Gladys.

## Installation

In Gladys: **Integrations → Install from GitHub**, then the address of this
repository, `https://github.com/guim31/gladys-hisense-aehw4a1`. Or install it
from the catalog once published. Then enter the addresses of the modules (or
run the search) and add the units from the **Discovery** tab. See the
[documentation](docs/en.md) ([fr](docs/fr.md), [de](docs/de.md),
[es](docs/es.md)).

## How it works

- One short TCP connection per exchange, on port 8888, never two at once to
  the same module. The frames (`F4 F5 … F4 FB`, 16-bit checksum, `0xF4`
  doubled inside) are those pyaehw4a1 sends; the tests check every one of them
  byte for byte against the library.
- The status (type 102) is read every 30 s by default by the container itself
  (the core's poll is a fallback), and only the changes are published.
- Commands follow Home Assistant's rules: setpoint and fan speed only while the
  unit is on, fan speed only in cooling or fan mode. A mode command carries a
  default setpoint, so the previous setpoint is sent again after it.

## Limitations

- Developed without the hardware. What a real module answers to a command is
  not documented: any frame from the module is taken as an acknowledgement,
  and the status is read again right after.
- No serial number nor MAC address in the protocol: units are keyed by IP
  address (reserve it in the router).
- Polling only. Not supported: sleep presets, timers, display light, outdoor
  temperature, energy counters.

## Development

```bash
npm ci
npm run format:check
npm run lint
npm test
npx -y github:GladysAssistant/integration-store --skip-image-check .
```

## Credits

- [pyaehw4a1](https://github.com/bannhead/pyaehw4a1) by Davide Varricchio
  (Apache License 2.0): the protocol, the command frames (copied as test
  fixtures in `test/fixtures/pyaehw4a1/`) and the bit offsets of the status.
- The [Home Assistant `hisense_aehw4a1` integration](https://github.com/home-assistant/core/tree/dev/homeassistant/components/hisense_aehw4a1)
  (Apache License 2.0): the mapping of modes and fan speeds, and the rules of
  the commands.
- Cover: the Hisense logo from
  [Wikimedia Commons](https://commons.wikimedia.org/wiki/File:Hisense.svg)
  (public domain), recolored white.
- Built from the official
  [Gladys integration template](https://github.com/GladysAssistant/integration-template-js).

## Disclaimer

This project is not affiliated with, endorsed by or connected to Hisense or
any of the brands named here. Hisense is a trademark of its owner.

## License

[Apache License 2.0](LICENSE).
