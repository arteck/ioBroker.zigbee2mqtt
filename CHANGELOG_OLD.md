<img src="admin/zigbee2mqtt.png" width="200" />

# ioBroker.zigbee2mqtt

## Changelog
### 3.1.2 (2026-04-23)
* (arteck) add test

### 3.1.1 (2026-04-21)
* (arteck) fix connection handling

### 3.1.0 (2026-04-20)
* (arteck) refactoring

### 3.0.22 (2026-04-12)
* (arteck) Dependencies have been updated

### 3.0.21 (2026-01-29)
* (arteck) add coordinator status info

### 3.0.20 (2026-01-29)
* (arteck) check payload if undefined

### 3.0.19 (2026-01-28)
* (arteck) modify action dp

### 3.0.18 (2026-01-28)
* (arteck) typo

### 3.0.17 (2026-01-28)
* (arteck) typo

### 3.0.16 (2026-01-28)
* (arteck) fix action dp

### 3.0.15 (2026-01-27)
* (arteck) update

### 3.0.14 (2026-01-27)
* (arteck) back to sharp 0.33.5

### 3.0.13 (2026-01-25)
* (arteck) add action dp

### 3.0.12 (2026-01-05)
* (arteck) Dependencies have been updated
* (MMeinhardt1) typo fix

### 3.0.11 (2025-12-31)
-   (arteck) fix info.connection

### 3.0.10 (2025-12-07)
-   (arteck) Dependencies have been updated
-   (bluefox) Changed role of `color_temp_startup` state to `level` to avoid double `level.temperature` in one device
-   (arteck) fix ZBMINIR2 inching DP
-   (arteck) delete DP colortempstartup

### 3.0.9 (2025-06-19)
-   (bjoernbusch) queue up message parsing
-   (dotcom84) Support for non-default MQTT base topics

### 3.0.8 (2025-06-08)
-   (arteck) fix device is deleted
-   (arteck) fix translation

### 3.0.7 (2025-06-07)
-   (arteck) fix jsonconf

### 3.0.6 (2025-05-31)
-   (arteck) settings restructure
-   (arteck) fix icon not found message

.
.
.

### 0.1.0 (2022-09-29)

-   (o0shojo0o) first release
## 3.2.12 (2026-11-29)
* (arteck) the `available` state now reflects the availability reported by Zigbee2MQTT only; cached device data replayed on WebSocket connect no longer flips an explicitly offline device back to true (#713)
* (arteck) subscribe to state changes with one wildcard pattern instead of one subscription per writable state, which reduces the Redis pattern count and the load on the states DB (#706)
* (DutchmanNL) add pairing from ioBroker: the switch `info.permit_join` opens Zigbee2MQTT's permit join for 254 seconds (false closes it), `info.permit_join_timeout` counts the seconds left and `info.pairing_message` reports open/closed, joined devices and interview results. While Zigbee2MQTT is offline or unreachable the switch stays closed and a request is refused at once

## 3.2.11 (2026-11-07)
* (DutchmanNL) fix devices staying unknown and commands being dropped after a WebSocket reconnect (e.g. heartbeat timeout): the bridge/devices and bridge/groups hash is now reset together with the caches

## 3.2.10 (2026-10-24)
* (arteck) Dependencies have been updated
* (arteck) fix high CPU load: skip reprocessing of unchanged bridge/devices and bridge/groups payloads (e.g. caused by a device in a rejoin/announce loop)
* (arteck) fix restart loop

## 3.2.9 (2026-09-19)
* (arteck) url fix

## 3.2.8 (2026-09-19)
* (arteck) fix also for dummy mqtt if ws selected

## 3.2.7 (2026-09-19)
* (arteck) fix available status direct after new device is paired
* (arteck) fix internal mqtt handling

## 3.2.6 (2026-08-20)
* (arteck) add wait time for internal mqtt server into settings

## 3.2.5 (2026-08-04)
* (arteck) State updates lag issue https://github.com/arteck/ioBroker.zigbee2mqtt/issues/662

## 3.2.4 (2026-06-26)
* (arteck) Dependencies have been updated

## 3.2.3 (2026-06-25)
* (arteck) typo
* (arteck) fix some warnings
* (arteck) fix internal mqtt
* (arteck) fix languages

## 3.2.2 (2026-05-26)
* (arteck) Dependencies have been updated

## 3.2.1 (2026-05-05)
* (copilot) Adapter requires node.js >= 22 now
* (arteck) upd device manager
* (arteck) fix aedes-persistence
* (arteck) fix illuminance

## 3.2.0 (2026-04-26)
* (arteck) del deprectated setStateAsync

## 3.1.9 (2026-04-26)
* (arteck) fix WS close

## 3.1.8 (2026-04-26)
* (arteck) back to old dependency aedes

## 3.1.7 (2026-04-24)
* (arteck) fix illuminance = 0

## 3.1.5 (2026-04-23)
* (arteck) fix illuminance

[Older changelogs can be found there](CHANGELOG_OLD.md)

## 3.1.4 (2026-04-23)
* (arteck) fix illuminance if not exists. we calculate it ourselves

## 3.1.3 (2026-04-23)
* (arteck) fix illuminance_raw 
* (arteck) fix illuminance
* (arteck) fix action state