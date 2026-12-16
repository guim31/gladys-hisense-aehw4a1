# Hisense AEH-W4A1

Control your **Hisense** air conditioners from Gladys, over your local
network: on and off, mode, setpoint, fan speed, swing and energy saving, with
the room temperature. It works with the units whose Wi-Fi module is an
**AEH-W4A1** (Hisense and the OEM brands using the same module, set up with
the Hi-Smart Life or AC WiFi app), the module the `hisense_aehw4a1`
integration of Home Assistant drives. It comes with a dashboard widget, a scene
trigger and two scene actions. No account and no cloud: Gladys talks to each
module directly, on TCP port 8888.

Recent Hisense units set up in the **ConnectLife** app use another protocol,
through the ConnectLife cloud: install the ConnectLife integration for them.

> **Developed without the hardware: feedback welcome.** This integration was
> built from the pyaehw4a1 library (the one Home Assistant uses) and tested
> against a simulated module, not against a real air conditioner. If something
> does not work as described, please say so on the
> [Gladys forum](https://community.gladysassistant.com) or in the
> [issues](https://github.com/guim31/gladys-hisense-aehw4a1/issues). This
> integration is not affiliated with Hisense.

## What you need

- Gladys Assistant 5.1.0 or later.
- Air conditioners with an AEH-W4A1 Wi-Fi module, already connected to your
  Wi-Fi with the manufacturer's app (Gladys cannot do this first setup).
- The IP address of each module, reserved in your router (DHCP reservation):
  Gladys knows a unit by its address. TCP port 8888 of the modules must be
  reachable from Gladys.

## Set up

1. Install the integration from the Gladys catalog.
2. In its **Configuration** tab, enter the IP addresses of the modules,
   separated by commas, and save.
3. Do not know the addresses? Use **Search on the network** at the bottom of
   the Configuration tab. Gladys asks every address of the network whether it
   is an AEH-W4A1 module. Leave **Network to search** empty to search the /24
   network of the addresses already entered, or write the network, for
   example `192.168.1.0/24` (from /22 to /30). A /24 takes a few seconds. The
   modules found are remembered, no need to enter them.
4. Open the **Discovery** tab and add the air conditioners to Gladys.

The other settings:

- **Refresh interval**: how often each air conditioner is read (10 to
  60 seconds, 30 by default), to follow what is done with the remote control
  or the app.
- **Language of the device names**: the language of the feature names of new
  devices (French by default).

## The Gladys devices

One device per module, named "Hisense" and its address (rename it in Gladys):

- **Air conditioner**: on or off.
- **Mode**: Cooling, Heating, Drying or Fan. Changing the mode of a unit that
  is off turns it on. The module's mode commands carry a default setpoint
  (26 °C cooling, 23 °C heating): Gladys sends the previous setpoint again
  right after, as a remote control keeps it.
- **Target temperature**: 16 to 32 °C, by whole degrees. Only while the unit is
  on: Gladys refuses it while the unit is off.
- **Indoor temperature**: the room temperature the unit measures.
- **Fan speed**: Auto, Quiet, Low, Medium, High or Turbo. Only while the unit is on, in Cooling mode, or in Fan mode (every speed but Auto); in Heating and Drying the unit chooses, but Turbo works in every mode.
- **Vertical swing** and **Horizontal swing**: fixed or swinging (unit on).
- **Energy saving**: the unit's eco preset (turns the unit on if needed).

A unit displaying Fahrenheit is shown in Celsius in Gladys, and commanded in
Fahrenheit. When a unit no longer answers, its last values stay and Gladys
shows it as unreachable.

## Dashboard widget

**Air conditioners** shows every Hisense air conditioner added to Gladys on
one card: what each one does (mode, setpoint, room temperature), the ones that
are off or not answering, and a **Turn all off** button, which a widget
setting hides.

## Scenes

### Trigger

**Air conditioner changed outside Gladys**: someone turned a unit on or off,
or changed its mode or setpoint, with the remote control or the app. Commands
from Gladys never fire it. Filter it on one air conditioner and on the change:
**Turned on**, **Turned off**, **Mode or setpoint changed**. The variables
give the change, the power, the mode (`cool`, `heat`, `dry`, `fan`), the
setpoint and the indoor temperature.

### Actions

- **Turn on with settings**: turns an air conditioner on with a mode, and
  optionally a setpoint and a fan speed, sent in the order the unit accepts
  them. A fan speed the mode does not allow is left to the unit. Output: the
  indoor temperature.
- **Turn off every air conditioner**: turns off every Hisense air conditioner
  added to Gladys that is on, including the ones added after the scene was
  written. Output: how many were turned off.

### Scene ideas

- Leaving home: **Turn off every air conditioner**.
- Summer evening: at 6 pm, if the indoor temperature is above 27 °C, **Turn on
  with settings** in Cooling at 25 °C.
- Someone turned the bedroom unit on with the remote at night: send a message
  (**Air conditioner changed outside Gladys**, **Turned on**).

## Troubleshooting

- **No module answers**: check the address in the router, that the unit is
  powered, and that Gladys reaches the network of the modules (a separate
  guest or IoT Wi-Fi often blocks it). The module serves one client at a time:
  close the app on your phone if it stays open.
- **The search finds nothing**: give the network yourself (`192.168.1.0/24`).
  The integration runs in a container: without a network or an address, it
  does not know your home network.
- **A unit changed address**: reserve its address in the router. With a new
  address, it shows as a new device.
- **A command is refused**: the setpoint and the fan speed need the unit on,
  and the fan speed needs Cooling or Fan mode, as with Home Assistant.
- For more detail, set `LOG_LEVEL=debug` and read the integration logs.

## Limits

- Developed without the hardware, from the pyaehw4a1 library: the answer of a
  real module to a command is not documented, and some models may differ.
- The protocol gives no serial number nor MAC address: a unit is known by its
  IP address.
- Polling only: a change made with the remote shows at the next read (30
  seconds by default).
- Not supported: sleep presets, timers, display light, outdoor temperature and
  energy counters, which the library does not decode reliably.
- The Auto mode of some remotes is not one of the four modes of the protocol.
- Credits: the protocol comes from
  [pyaehw4a1](https://github.com/bannhead/pyaehw4a1) by Davide Varricchio
  (Apache-2.0), and the mapping of the fields from Home Assistant's
  `hisense_aehw4a1` integration (Apache-2.0).
