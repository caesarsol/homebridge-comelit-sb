[![npm version](https://badge.fury.io/js/homebridge-comelit-sb-platform.svg)](https://badge.fury.io/js/homebridge-comelit-sb-platform)

<p align="center">
<img src="https://github.com/homebridge/branding/raw/master/logos/homebridge-wordmark-logo-vertical.png" width="150">
</p>

# Comelit Serial Bridge integration for Homebridge

[![verified-by-homebridge](https://badgen.net/badge/homebridge/verified/purple)](https://github.com/homebridge/homebridge/wiki/Verified-Plugins)
![Comelit](https://github.com/madchicken/homebridge-comelit-hub/raw/master/images/comelit.png)

This is an Homebridge platform plugin to expose Comelit Serial Bridge Automation to Apple HomeKit and use it with Siri.
The code uses API exposed by the official Comelit WEB admin.

Currently supported devices:

- Simple lights
- Blinds
- Thermostats
- Controlled plugs
- Dehumidifiers (beta)

Missing devices:

- RGB lights
- Dimmerable lights
- Irrigation

## Configuration

To configure Comelit platform you need to provide some information in the configuration.
Add the following section to the platform array in the Homebridge config.json file:

```json
{
  "platform": "Comelit Serial Bridge",
  "name": "My awesome house",
  "bridge_url": "192.168.1.2",
  "bridge_port": 80
}
```

## VEDO alarm support

VEDO alarm supported has been moved to a separate plugin: https://github.com/madchicken/homebridge-comelit-vedo

## Advanced configuration

The plugin configuration allows you to add some special parameter in the `advanced` section.

- `update_rate_sec` - the timeout in seconds to pull for device status from the bridge. Default is to update every 5 seconds
- `blind_closing_time` - seconds a blind takes to travel from top to bottom and back. Default is 35 seconds.
- `blind_times` - travel times of single blinds, by name: `[{ "name": "Kitchen", "opening": 44, "closing": 40 }]`. Blinds not listed use `blind_closing_time`. Roller blinds do not move at constant speed (the roll changes diameter, the slats open or close at one end without the edge moving): `opening_curve` and `closing_curve` take measured points `[seconds, % of the way]`, from `[0, 0]` to the end stop at 100%, and the plugin follows a smooth monotone curve through them. Example, a blind whose slats take 4.3 s to open before the edge rises: `"opening_curve": [[0, 0], [4.3, 0], [17.2, 25], [27.4, 50], [36.1, 75], [42.6, 100]]`.
- `avoid_duplicates` - If the flag is on, then the platform will try to not duplicate names for mapped devices. For example, if you have a light and a thermostat both named _kitchen_ one of them will get the name _kitchen (2)_.
  Useful when you are using Alexa plugin than doesn't allow name duplicates.
- `hide_lights`: boolean - true to hide lights to HomeKit
- `hide_blinds`: boolean - true to hide blinds to HomeKit
- `hide_thermostats`: boolean - true to hide thermostats to HomeKit
- `hide_dehumidifiers`: boolean - true to hide dehumidifiers to HomeKit
- `hide_power_suppliers`: boolean - true to hide power suppliers (aka "Controllo Carichi") to HomeKit
- `hide_outlets`: boolean - true to hide outlets to HomeKit
- `invert_plugs_status`: boolean to use outlets in N/O mode (instead of N/C)

Comelit blinds report only whether they move, never their position: the plugin estimates it from the travel times, and keeps it across restarts. Any percentage can be set from HomeKit: the plugin starts the blind and stops it on time (on the bus the opposite command stops a moving blind). 0% and 100% run to the end stop, which realigns the estimate. Measure the travel times with a stopwatch: the bridge reports a blind as moving for the time programmed in its actuator, often longer than the real travel.

Example of advanced config:

```json
{
  "platform": "Comelit Serial Bridge",
  "bridge_url": "192.168.1.2",
  "bridge_port": 80,
  "advanced": {
    "update_rate_sec": 2,
    "blind_times": [{ "name": "Kitchen", "opening": 44, "closing": 40 }],
    "avoid_duplicates": true,
    "hide_dehumidifiers": true
  }
}
```

## Version History

- 1.0.0 - Initial version
- 1.1.0 - Removed Vedo support (moved to separate plugin)
- 1.2.0 - Added dehumidifier support (beta)
- 1.2.1 - Bug fixing
- 1.2.2 - Do not map dehumidifier if not supported by the system
- 2.0.0 - Homebridge 1.1.0 compatibility update
- 2.1.0 - Bug fixing
- 2.2.0 - Bug fixing
- 2.3.0 - Added `invert_plugs_status` flag for outlets

## Screenshots

![Home application screenshot](https://github.com/madchicken/homebridge-comelit-hub/raw/master/images/home.png)
