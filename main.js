'use strict';

// The adapter-core module gives you access to the core ioBroker functions
// you need to create an adapter
const core = require('@iobroker/adapter-core');
const mqtt = require('mqtt');
const utils = require('./lib/utils');
const schedule = require('node-schedule');
const checkConfig = require('./lib/check').checkConfig;
const adapterInfo = require('./lib/messages').adapterInfo;
const zigbee2mqttInfo = require('./lib/messages').zigbee2mqttInfo;
const Z2mController = require('./lib/z2mController').Z2mController;
const DeviceController = require('./lib/deviceController').DeviceController;
const StatesController = require('./lib/statesController').StatesController;
const WebsocketController = require('./lib/websocketController').WebsocketController;
const MqttServerController = require('./lib/mqttServerController').MqttServerController;
const PermitJoinController = require('./lib/permitJoinController').PermitJoinController;
const healthFindings = require('./lib/health').healthFindings;

class Zigbee2mqtt extends core.Adapter {
    /**
     * Erstellt eine neue Instanz des Zigbee2MQTT-Adapters.
     *
     * @param {object} [options] Optionale Adapter-Konfiguration (AdapterOptions)
     */
    constructor(options) {
        super({
            ...options,
            name: 'zigbee2mqtt',
        });

        // Instance-level state (kein Modul-globaler Zustand)
        this.mqttClient = null;
        this.deviceCache = [];
        this.groupCache = [];
        this.createCache = {};
        this.logCustomizations = { debugDevices: '', logfilter: [] };
        this.showInfo = true;
        this.statesController = null;
        this.deviceController = null;
        this.z2mController = null;
        this.websocketController = null;
        this.mqttServerController = null;
        this.permitJoinController = null;
        this.messageParseMutex = Promise.resolve();
        this.mqttReconnectAttempts = 0;
        // Fallback: Wenn nach dem Verbindungsaufbau kein bridge/devices eintrifft
        // (z.B. weil bei "intmqtt" der interne Broker samt Retained-Nachrichten neu
        // erzeugt wurde und Zigbee2MQTT diese nicht von sich aus erneut published),
        // wird EINMALIG versucht, die Geräteliste über die Z2M-WebUI-REST-API
        // nachzuladen. Es wird NIE erneut onReady()/mqtt.connect() aufgerufen, um
        // doppelte Clients/Listener bzw. Port-Konflikte (EADDRINUSE bei intmqtt) zu
        // vermeiden.
        this.deviceReloadTimer = null;
        this.deviceReloadInProgress = false;
        // Fix #692: Zigbee2MQTT republished bridge/devices bzw. bridge/groups bei JEDEM
        // device_announce (z.B. ein Endgerät im Rejoin-Loop alle ~15s), auch wenn sich
        // am Inhalt nichts geändert hat. Ohne diesen Vergleich wurde dadurch für ALLE
        // Geräte createDeviceDefinitions/createOrUpdateDevices (inkl. unindiziertem
        // getForeignObjectsAsync je Gerät für die scene_*-Bereinigung) permanent neu
        // durchlaufen -> dauerhaft hohe js-controller/Objects-DB-Last. Identische
        // Payloads werden daher übersprungen.
        this.lastDevicesJson = null;
        this.lastGroupsJson = null;
        // Letzter bridge/info-Payload, für den Systemzustand von admin (getHealth)
        this.bridgeInfo = null;

        this.on('ready', () => {
            this.onReady().catch((e) => this.log.error(`onReady error: ${e}`));
        });
        this.on('stateChange', (id, state) => {
            this.onStateChange(id, state).catch((e) => this.log.error(`onStateChange error: ${e}`));
        });
        this.on('message', (obj) => {
            this.onMessage(obj).catch((e) => this.log.error(`onMessage error: ${e}`));
        });
        this.on('unload', this.onUnload.bind(this));
    }

    /**
     * Wird aufgerufen sobald der Adapter bereit ist (alle Objekte initialisiert).
     * Initialisiert alle Controller und baut die Verbindung zu Zigbee2MQTT auf.
     */
    async onReady() {
        this.statesController = new StatesController(this, this.deviceCache, this.groupCache, this.logCustomizations, this.createCache);
        this.deviceController = new DeviceController(
            this,
            this.deviceCache,
            this.groupCache,
            this.config,
            this.logCustomizations,
            this.createCache
        );
        this.z2mController = new Z2mController(this, this.deviceCache, this.groupCache, this.logCustomizations);
        this.permitJoinController = new PermitJoinController(this);
        // Ein beim letzten Lauf offenes Anlernen gilt bis zum ersten bridge/info als geschlossen
        await this.closePermitJoin('adapter restarted');

        adapterInfo(this.config, this.log);

        this.setState('info.connection', false, true);

        const debugDevicesState = await this.getStateAsync('info.debugmessages');
        if (debugDevicesState && debugDevicesState.val) {
            this.logCustomizations.debugDevices = String(debugDevicesState.val);
        }

        const logfilterState = await this.getStateAsync('info.logfilter');
        if (logfilterState && logfilterState.val) {
            this.logCustomizations.logfilter = String(logfilterState.val)
                .split(';')
                .filter((x) => x);
        }

        if (this.config.coordinatorCheck === true) {
            try {
                schedule.scheduleJob('coordinatorCheck', this.config.coordinatorCheckCron, () => {
                    this.onStateChange('manual_trigger._.info.coordinator_check', { ack: false, val: null })
                        .catch((e) => this.log.error(`coordinatorCheck trigger error: ${e}`));
                });
            } catch (e) {
                this.log.error(e);
            }
        }

        // MQTT
        if (['exmqtt', 'intmqtt'].includes(this.config.connectionType)) {
            // External MQTT-Server
            if (this.config.connectionType === 'exmqtt') {
                if (!this.config.externalMqttServerIP) {
                    this.log.warn('Please configure the External MQTT-Server connection!');
                    return;
                }

                const mqttClientOptions = {
                    clientId: `ioBroker.zigbee2mqtt_${Math.random().toString(16).slice(2, 8)}`,
                    clean: true,
                    reconnectPeriod: 500,
                    connectTimeout: 10000,
                };

                if (this.config.externalMqttServerCredentials === true) {
                    mqttClientOptions.username = this.config.externalMqttServerUsername;
                    mqttClientOptions.password = this.config.externalMqttServerPassword;
                }

                this.mqttClient = mqtt.connect(
                    `mqtt://${this.config.externalMqttServerIP}:${this.config.externalMqttServerPort}`,
                    mqttClientOptions
                );
            } else {
                // Internal MQTT-Server
                this.mqttServerController = new MqttServerController(this);
                const serverStarted = await this.mqttServerController.createMQTTServer();
                if (!serverStarted) {
                    this.log.error('Internal MQTT server could not be started. The adapter cannot connect to Zigbee2MQTT.');
                    this.setState('info.connection', false, true);
                    return;
                }
                // Kurze Pause damit der OS-Socket tatsächlich bereit ist (createMQTTServer wartet bereits auf listen)
                await this.delay(this.config.webUIWait || 200);
                this.mqttClient = mqtt.connect(`mqtt://${this.config.mqttServerIPBind}:${this.config.mqttServerPort}`, {
                    clientId: `ioBroker.zigbee2mqtt_${Math.random().toString(16).slice(2, 8)}`,
                    clean: true,
                    reconnectPeriod: 500,
                    connectTimeout: 10000,
                });
            }

            // MQTT Client Events
            this.mqttClient.on('connect', () => {
                this.mqttReconnectAttempts = 0;
                this.log.info(
                    `Connect to Zigbee2MQTT over ${this.config.connectionType === 'exmqtt' ? 'external mqtt' : 'internal mqtt'} connection.`
                );
                this.setStateChangedAsync('info.connection', true, true).catch((e) =>
                    this.log.error(`MQTT connect setStateChangedAsync error: ${e}`)
                );
                if (!this.config.baseTopic) {
                    this.log.error('baseTopic is not configured – cannot subscribe to MQTT topics!');
                    return;
                }
                this.mqttClient.subscribe(`${this.config.baseTopic}/#`, (err) => {
                    if (err) {
                        this.log.error(`MQTT subscribe error: ${err && err.message ? err.message : String(err)}`);
                    }
                });
                // Einmaliger Fallback-Check: kommt innerhalb von 5s kein bridge/devices
                // (z.B. verlorene Retained-Messages bei intmqtt-Neustart), versuche die
                // Geräteliste über die Z2M-WebUI-REST-API nachzuladen.
                this.scheduleDeviceReloadFallback();
            });

            this.mqttClient.on('reconnect', () => {
                this.mqttReconnectAttempts++;
                if (this.mqttReconnectAttempts === 1 || this.mqttReconnectAttempts % 20 === 0) {
                    this.log.info(`MQTT client reconnecting to Zigbee2MQTT... (attempt ${this.mqttReconnectAttempts})`);
                }
            });

            this.mqttClient.on('offline', async () => {
                this.log.warn('MQTT client offline – connection to Zigbee2MQTT lost.');
                await this.setStateChangedAsync('info.connection', false, true).catch((e) =>
                    this.log.error(`MQTT offline setStateChangedAsync error: ${e}`)
                );
                await this.closePermitJoin('connection to Zigbee2MQTT lost');
                try {
                    if (this.statesController) {
                        await this.statesController.setAllAvailableToFalse();
                    }
                } catch (e) {
                    this.log.error(`MQTT offline setAllAvailableToFalse error: ${e}`);
                }
            });

            this.mqttClient.on('close', async () => {
                this.log.debug('MQTT client connection closed.');
                await this.setStateChangedAsync('info.connection', false, true).catch((e) =>
                    this.log.error(`MQTT close setStateChangedAsync error: ${e}`)
                );
                await this.closePermitJoin('connection to Zigbee2MQTT lost');
            });

            this.mqttClient.on('error', (err) => {
                this.log.error(`MQTT client error: ${err && err.message ? err.message : String(err)}`);
            });

            this.mqttClient.on('message', (topic, payload) => {
                // baseTopic-Prefix vollständig entfernen – funktioniert auch bei mehrstufigem baseTopic (z.B. home/zigbee2mqtt)
                const basePrefix = this.config.baseTopic ? `${this.config.baseTopic}/` : null;
                if (!basePrefix || !topic.startsWith(basePrefix)) {
                    this.log.debug(`MQTT message with unexpected topic format: ${topic}`);
                    return;
                }
                const payloadStr = payload.toString();
                let parsedPayload;
                try {
                    parsedPayload = payloadStr === '' ? null : JSON.parse(payloadStr);
                } catch {
                    parsedPayload = payloadStr;
                }
                const messageObj = {
                    payload: parsedPayload,
                    topic: topic.slice(basePrefix.length),
                };
                this.messageParse(messageObj).catch((err) => {
                    this.log.error(`messageParse error: ${err}`);
                });
            });
        } else if (this.config.connectionType === 'ws') {
            // Websocket
            if (!this.config.wsServerIP) {
                this.log.warn('Please configure the Websoket connection!');
                return;
            }

            if (this.config.dummyMqtt === true) {
                this.mqttServerController = new MqttServerController(this);
                const serverStarted = await this.mqttServerController.createDummyMQTTServer();
                if (!serverStarted) {
                    this.log.error('Dummy MQTT server could not be started – WebSocket mode cannot continue.');
                    this.setState('info.connection', false, true);
                    return;
                }
                await this.delay(200);
            }

            this.startWebsocket();
        }
    }

    /**
     * Erstellt (einmalig) den WebsocketController und initiiert die WS-Verbindung.
     * Wird beim Start und nach einem Verbindungsabbruch aufgerufen.
     */
    startWebsocket() {
        // Controller nur einmal erstellen – bei Reconnect wird derselbe wiederverwendet
        if (!this.websocketController) {
            this.websocketController = new WebsocketController(this);
        }
        this.websocketController.initWsClient();
    }

    /**
     * Plant einen einmaligen Fallback-Timer: Kommt innerhalb von 5 Sekunden kein
     * bridge/devices von Zigbee2MQTT an (deviceCache bleibt leer), wird versucht,
     * die Geräteliste über einen kurzlebigen WebSocket-Request gegen die Z2M-WebUI
     * nachzuladen (Zigbee2MQTT bietet dort KEINE REST-API – nur den WebSocket unter
     * `/api`, denselben, den auch connectionType "ws" nutzt).
     * Wird KEIN neuer MQTT-Client / Broker erzeugt – nur eine einmalige, kurzlebige
     * zusätzliche WS-Verbindung.
     *
     * @param {string} reason Grund des Reloads (z.B. startup/runtime:event)
     * @param {number} delayMs Verzögerung bis zum Reload-Start in Millisekunden
     * @param {boolean} force  Auch bei bereits gefülltem deviceCache ausführen
     */
    scheduleDeviceReloadFallback(reason = 'startup', delayMs = 5000, force = false) {
        if (this.deviceReloadTimer) {
            clearTimeout(this.deviceReloadTimer);
        }
        this.deviceReloadTimer = this.setTimeout(() => {
            this.deviceReloadTimer = null;
            this.tryFallbackDeviceReload({ reason, force }).catch((e) => this.log.error(`tryFallbackDeviceReload error: ${e}`));
        }, delayMs);
    }

    /**
     * Plant ein kurzfristiges, erzwungenes Nachladen der Device-Liste zur Laufzeit
     * (z.B. nach device_joined / device_interview_*), damit neue Geräte ohne
     * Adapter-Neustart erscheinen.
     *
     * @param {string} trigger Auslösendes Event/Topic
     */
    scheduleRuntimeDeviceReload(trigger) {
        this.log.debug(`Scheduling runtime device reload (trigger: ${trigger})`);
        this.scheduleDeviceReloadFallback(`runtime:${trigger}`, 2500, true);
    }

    /**
     * Führt fn in derselben Warteschlange (Mutex) wie messageParse aus, damit es sich nicht
     * mit einer gerade laufenden Nachricht verzahnt. Nie aus messageParse heraus aufrufen
     * (würde auf sich selbst warten).
     *
     * @param {() => Promise<void>} fn Die auszuführende Funktion
     */
    async runSerialized(fn) {
        const prev = this.messageParseMutex;
        const run = (async () => {
            try {
                await prev;
            } catch {
                // ignore
            }
            await fn();
        })();
        // vor dem ersten await eingereiht; die Warteschlange läuft auch weiter, wenn fn wirft
        this.messageParseMutex = run.catch(() => {});
        await run;
    }

    /**
     * Meldet das Anlernen (permit_join) als geschlossen, z.B. wenn Zigbee2MQTT nicht mehr
     * erreichbar ist. Läuft im Mutex von messageParse: ein bridge/info davor ist dann ganz
     * verarbeitet, eines danach öffnet erst wieder nach bridge/state "online".
     * Fehler werden nur geloggt, damit der aufrufende Ablauf weiterläuft.
     *
     * @param {string} reason Grund für info.pairing_message
     */
    async closePermitJoin(reason) {
        const controller = this.permitJoinController;
        if (!controller) {
            return;
        }
        await this.runSerialized(async () => {
            try {
                await controller.close(reason);
            } catch (e) {
                this.log.error(`closePermitJoin error: ${e && e.message ? e.message : String(e)}`);
            }
        });
    }

    /**
     * Gibt bridge/state an das Anlernen weiter. Nur aus messageParse aufrufen (hält den Mutex schon).
     * Fehler werden nur geloggt.
     *
     * @param {boolean} online true, wenn Zigbee2MQTT "online" meldet
     */
    async permitJoinBridgeState(online) {
        if (!this.permitJoinController) {
            return;
        }
        try {
            await this.permitJoinController.onBridgeState(online);
        } catch (e) {
            this.log.error(`permit_join bridge/state error: ${e && e.message ? e.message : String(e)}`);
        }
    }

    /**
     * Eine Nachricht an Zigbee2MQTT konnte nicht gesendet werden. Betrifft sie permit_join,
     * wird der Schalter auf den letzten bekannten Zustand zurückgesetzt und der Grund gemeldet.
     *
     * @param {{topic: string}} message Die nicht gesendete Z2M-Nachricht
     * @param {string}          reason  Grund für info.pairing_message
     */
    async reportSendFailure(message, reason) {
        if (!this.permitJoinController || !message || message.topic !== 'bridge/request/permit_join') {
            return;
        }
        try {
            await this.permitJoinController.onRequestFailed(reason);
        } catch (e) {
            this.log.error(`reportSendFailure error: ${e && e.message ? e.message : String(e)}`);
        }
    }

    /**
     * Lädt die Geräteliste einmalig nach, falls nach dem Verbindungsaufbau
     * (MQTT-connect ODER WebSocket-open) innerhalb von 5s kein bridge/devices
     * empfangen wurde. Wird u.a. benötigt, wenn bei "intmqtt"/"ws"+dummyMqtt der
     * interne Broker neu erzeugt wurde und Zigbee2MQTT die Retained-Nachrichten
     * nicht von sich aus erneut published.
     *
     * Zigbee2MQTT hat keine REST-API für Geräte – daher wird hierfür kurzzeitig
     * (max. 8s) eine zusätzliche WebSocket-Verbindung zur Z2M-WebUI (`/api`)
     * aufgebaut, auf die erste `bridge/devices`-Nachricht gewartet und die
     * Verbindung danach sofort wieder geschlossen.
     *
     * @param {{ reason?: string, force?: boolean }} [options] Steuerung für Runtime/Startup-Reload
     */
    async tryFallbackDeviceReload(options = {}) {
        const force = options && options.force === true;
        const reason = options && options.reason ? String(options.reason) : 'unknown';

        if (this.deviceReloadInProgress) {
            this.log.debug(`Skipping fallback device reload (${reason}) - already in progress.`);
            return;
        }

        if (!force && this.deviceCache.length > 0) {
            // bridge/devices ist zwischenzeitlich normal eingetroffen – nichts zu tun
            return;
        }
        if (!this.config.webUIServer || !this.config.webUIPort) {
            this.log.debug('Fallback device reload skipped – WebUI address/port not configured.');
            return;
        }
        if (!this.deviceController || !this.statesController) {
            this.log.debug('Fallback device reload: controllers not yet initialized, aborting.');
            return;
        }
        const deviceController = this.deviceController;
        const statesController = this.statesController;
        this.deviceReloadInProgress = true;
        this.log.warn(
            `No recent bridge/devices update detected (${reason}) - trying fallback via temporary WebSocket ` +
            'request to the Zigbee2MQTT WebUI.'
        );

        const WebSocketClient = require('ws');
        const wsScheme = this.config.webUIScheme === 'https' ? 'wss' : 'ws';
        const url = `${wsScheme}://${this.config.webUIServer}:${this.config.webUIPort}/api`;
        const FALLBACK_TIMEOUT_MS = 8000;

        try {
            await new Promise((resolvePromise) => {
                let settled = false;
                let fallbackWs = null;
                let timeoutHandle = null;

                const finish = (errorMessage) => {
                    if (settled) {
                        return;
                    }
                    settled = true;
                    if (timeoutHandle) {
                        clearTimeout(timeoutHandle);
                    }
                    if (fallbackWs) {
                        try {
                            fallbackWs.removeAllListeners();
                            // Fix #701: Wird terminate() auf einem WebSocket aufgerufen, das sich
                            // noch im CONNECTING-Zustand befindet, emittiert die 'ws'-Bibliothek
                            // synchron ein neues 'error'-Event ("WebSocket was closed before the
                            // connection was established"). Da removeAllListeners() den zuvor
                            // registrierten Error-Handler bereits entfernt hat, führte dieses
                            // Event zu einer unhandled exception und damit zum Absturz des
                            // gesamten Adapters (UNCAUGHT_EXCEPTION / Restart-Loop). Ein No-Op-
                            // Error-Listener fängt dieses nachträgliche Event ab.
                            fallbackWs.on('error', () => {
                                // Erwartetes Event beim Abbruch eines noch nicht verbundenen
                                // WebSockets - absichtlich ignoriert.
                            });
                            fallbackWs.terminate();
                        } catch {
                            // ignore cleanup errors
                        }
                    }
                    if (errorMessage) {
                        this.log.error(
                            `Fallback device reload via WebUI WebSocket failed: ${errorMessage}. ` +
                            'Please verify that the Zigbee2MQTT frontend is enabled and reachable, or restart ' +
                            'Zigbee2MQTT once to force it to re-publish bridge/devices.'
                        );
                    }
                    resolvePromise(undefined);
                };

                try {
                    fallbackWs = new WebSocketClient(url, { rejectUnauthorized: false });
                } catch (e) {
                    finish(e && e.message ? e.message : String(e));
                    return;
                }

                timeoutHandle = this.setTimeout(() => finish('timeout waiting for bridge/devices'), FALLBACK_TIMEOUT_MS);

                fallbackWs.on('message', (data) => {
                    let msg;
                    try {
                        msg = JSON.parse(data.toString());
                    } catch {
                        return;
                    }
                    if (!msg || msg.topic !== 'bridge/devices' || !Array.isArray(msg.payload)) {
                        return;
                    }
                    (async () => {
                        try {
                            await deviceController.createDeviceDefinitions(msg.payload);
                            await deviceController.createOrUpdateDevices();
                            await statesController.subscribeWritableStates();
                            await statesController.processQueue();
                            this.log.info(
                                `Fallback device reload completed - ${msg.payload.length} device(s) imported via WebUI WebSocket.`
                            );
                            finish();
                        } catch (e) {
                            finish(e && e.message ? e.message : String(e));
                        }
                    })();
                });

                fallbackWs.on('error', (err) => {
                    finish(err && err.message ? err.message : String(err));
                });

                fallbackWs.on('close', () => {
                    finish('WebSocket closed before bridge/devices arrived');
                });
            });
        } finally {
            this.deviceReloadInProgress = false;
        }
    }

    /**
     * Parst eine eingehende MQTT- oder WebSocket-Nachricht von Zigbee2MQTT
     * und leitet sie an den zuständigen Controller weiter.
     * Alle Aufrufe werden serialisiert (Mutex), um Race-Conditions zu vermeiden.
     *
     * @param {{ topic: string, payload: any }} messageObj Die zu verarbeitende Nachricht
     */
    async messageParse(messageObj) {
        // Mutex: serialisiert alle messageParse-Aufrufe
        // Wichtig: lock muss IMMER wieder freigegeben werden, auch bei early return / Fehler.
        let release = () => {};
        const lock = new Promise((resolve) => (release = resolve));
        const prev = this.messageParseMutex;
        this.messageParseMutex = lock;

        // Wenn prev rejected hat, wollen wir trotzdem weiterarbeiten (sonst blockiert alles)
        try {
            await prev;
        } catch {
            // ignore
        }

        try {
            if (!messageObj || typeof messageObj !== 'object') {
                return;
            }
            if (!this.statesController || !this.deviceController || !this.z2mController) {
                this.log.debug('messageParse: controllers not yet initialized, dropping message.');
                return;
            }

            switch (messageObj.topic) {
                case 'Coordinator/availability': {
                    const coordState = typeof messageObj.payload === 'object' && messageObj.payload !== null
                        ? messageObj.payload.state
                        : messageObj.payload;
                    await this.setStateChangedAsync('info.coordinator_status', coordState, true);
                    break;
                }
                case 'bridge/info':
                    if (messageObj.payload) {
                        this.bridgeInfo = messageObj.payload;
                    }
                    if (this.permitJoinController) {
                        await this.permitJoinController.onBridgeInfo(messageObj.payload);
                    }
                    if (this.showInfo && messageObj.payload) {
                        await zigbee2mqttInfo(messageObj.payload, this.log);
                        if (messageObj.payload.config && messageObj.payload.version) {
                            checkConfig(messageObj.payload.config, this.log, messageObj.payload.version);
                        }
                        this.showInfo = false;
                    }
                    break;
                case 'bridge/state': {
                    const bridgeState = typeof messageObj.payload === 'object' && messageObj.payload !== null
                        ? messageObj.payload.state
                        : messageObj.payload;
                    if (bridgeState !== 'online') {
                        // zuerst: ein Fehler in setAllAvailableToFalse darf das Schließen nicht überspringen
                        await this.permitJoinBridgeState(false);
                        await this.statesController.setAllAvailableToFalse();
                        this.showInfo = true;
                        // Fix #692: nach einem Bridge-Offline-Event (z.B. Reconnect) den
                        // gecachten bridge/devices-/bridge/groups-Hash verwerfen, damit die
                        // nächste (ggf. inhaltlich gleiche) Payload einmalig wieder voll
                        // verarbeitet wird - sichert Konsistenz, falls sich währenddessen
                        // doch etwas geändert hat.
                        this.lastDevicesJson = null;
                        this.lastGroupsJson = null;
                    }
                    await this.setStateChangedAsync('info.connection', bridgeState === 'online', true);
                    if (bridgeState === 'online') {
                        await this.permitJoinBridgeState(true);
                    }
                    break;
                }
                case 'bridge/devices':
                    if (this.deviceReloadTimer) {
                        clearTimeout(this.deviceReloadTimer);
                        this.deviceReloadTimer = null;
                    }
                    // Fix #692: identische bridge/devices-Payloads (z.B. durch ein Gerät im
                    // Rejoin-/Announce-Loop) nicht erneut komplett verarbeiten -> vermeidet
                    // unnötige, teure Objects-DB-Zugriffe für ALLE Geräte.
                    {
                        const devicesJson = JSON.stringify(messageObj.payload);
                        if (devicesJson === this.lastDevicesJson) {
                            this.log.debug('bridge/devices unchanged - skipped');
                            break;
                        }
                        this.lastDevicesJson = devicesJson;
                    }
                    await this.deviceController.createDeviceDefinitions(messageObj.payload);
                    await this.deviceController.createOrUpdateDevices();
                    await this.deviceController.checkAndProgressDeviceRemove();
                    await this.statesController.subscribeWritableStates();
                    await this.statesController.processQueue();
                    break;
                case 'bridge/groups':
                    // Fix #692: analog zu bridge/devices - identische Gruppen-Payloads überspringen.
                    {
                        const groupsJson = JSON.stringify(messageObj.payload);
                        if (groupsJson === this.lastGroupsJson) {
                            this.log.debug('bridge/groups unchanged - skipped');
                            break;
                        }
                        this.lastGroupsJson = groupsJson;
                    }
                    await this.deviceController.createGroupDefinitions(messageObj.payload);
                    await this.deviceController.createOrUpdateDevices();
                    await this.statesController.subscribeWritableStates();
                    await this.statesController.processQueue();
                    break;
                case 'bridge/response/coordinator_check':
                    await this.deviceController.processCoordinatorCheck(messageObj.payload);
                    break;
                case 'bridge/logging':
                    if (this.config.proxyZ2MLogs === true) {
                        await this.z2mController.proxyZ2MLogs(messageObj);
                    }
                    break;
                case 'bridge/response/device/rename':
                    await this.deviceController.renameDeviceInCache(messageObj);
                    await this.deviceController.createOrUpdateDevices();
                    await this.statesController.processQueue();
                    break;
                case 'bridge/response/device/interview': {
                    const interviewPayload = messageObj.payload || {};
                    const interviewStatus = interviewPayload.status || (interviewPayload.data && interviewPayload.data.status);
                    if (['successful', 'ok', 'finished', 'completed'].includes(String(interviewStatus).toLowerCase())) {
                        this.scheduleRuntimeDeviceReload('bridge/response/device/interview');
                    }
                    break;
                }
                case 'bridge/response/permit_join':
                    if (this.permitJoinController) {
                        await this.permitJoinController.onPermitJoinResponse(messageObj.payload);
                    }
                    break;
                case 'bridge/event': {
                    if (this.permitJoinController) {
                        await this.permitJoinController.onBridgeEvent(messageObj.payload);
                    }
                    const evType = messageObj.payload && messageObj.payload.type;
                    const evData = messageObj.payload && messageObj.payload.data;
                    if (evType === 'device_announce' && evData && evData.friendly_name) {
                        const newMessage = { payload: { available: true }, topic: evData.friendly_name };
                        await this.statesController.processDeviceMessage(newMessage);
                    } else if (
                        evType === 'device_joined' ||
                        evType === 'device_interview' ||
                        evType === 'device_interview_successful'
                    ) {
                        this.scheduleRuntimeDeviceReload(`bridge/event:${evType}`);
                    } else if (evType === 'device_leave' && evData && evData.friendly_name) {
                        const newMessage = { payload: { available: false }, topic: evData.friendly_name };
                        await this.statesController.processDeviceMessage(newMessage);
                    }
                    break;
                }
                case 'bridge/config':
                case 'bridge/health':
                case 'bridge/definitions':
                case 'bridge/extensions':
                case 'bridge/response/device/configure':
                case 'bridge/response/device/remove':
                case 'bridge/response/device/options':
                case 'bridge/response/networkmap':
                case 'bridge/response/options':
                case 'bridge/response/restart':
                case 'bridge/response/backup':
                case 'bridge/response/install_code/add':
                case 'bridge/response/group/add':
                case 'bridge/response/group/remove':
                case 'bridge/response/group/members/add':
                case 'bridge/response/group/members/remove':
                case 'bridge/response/touchlink/scan':
                case 'bridge/response/touchlink/identify':
                case 'bridge/response/touchlink/factory_reset':
                    break;
                default: {
                    if (!messageObj.topic || typeof messageObj.topic !== 'string') {
                        break;
                    }
                    if (messageObj.topic.endsWith('/availability')) {
                        if (messageObj.payload === null || messageObj.payload === undefined) {
                            break;
                        }
                        const deviceTopic = messageObj.topic.replace('/availability', '');
                        if (!deviceTopic) {
                            break;
                        }
                        const availState = typeof messageObj.payload === 'object'
                            ? messageObj.payload.state
                            : messageObj.payload;
                        const newMessage = {
                            payload: { available: availState === 'online' },
                            topic: deviceTopic,
                        };
                        await this.statesController.processDeviceMessage(newMessage);
                    } else {
                        if (!utils.isObject(messageObj.payload)) {
                            break;
                        }
                        if (messageObj.topic.endsWith('/set')) {
                            break;
                        }
                        await this.statesController.processDeviceMessage(messageObj);
                    }
                    break;
                }
            }
        } finally {
            // Mutex immer freigeben
            release();
        }
    }

    /**
     * Verarbeitet interne ioBroker-Nachrichten (z.B. Admin-UI-Kommandos).
     *
     * @param {ioBroker.Message} obj Das eingehende Nachrichtenobjekt
     */
    async onMessage(obj) {
        if (!obj || !obj.command) {
            return;
        }

        if (obj.command === 'getHealth') {
            // Systemzustand von admin: nur aus dem, was der Adapter schon weiß - ohne Anfrage an Zigbee2MQTT
            if (obj.callback) {
                const permitJoin = this.permitJoinController;
                const findings = healthFindings({
                    namespace: this.namespace,
                    bridgeInfo: this.bridgeInfo,
                    // Zigbee2MQTT 1.x mit permit_join: true meldet kein Ende
                    permitJoinEndless: !!permitJoin && permitJoin.open === true && !permitJoin.endTime,
                    missingRouters: this.deviceController ? this.deviceController.missingRouters : [],
                    devices: this.deviceCache,
                });
                this.sendTo(obj.from, obj.command, findings, obj.callback);
            }
            return;
        }

        if (obj.command === 'deleteOldStates') {
            const deletedList = [];
            const errorList  = [];
            try {
                // Guard: Caches müssen gefüllt sein – sonst würden ALLE States gelöscht
                if (this.deviceCache.length === 0 && this.groupCache.length === 0) {
                    const warn = 'deleteOldStates: device list is empty – adapter not connected to Zigbee2MQTT yet. Aborting.';
                    this.log.warn(warn);
                    if (obj.callback) {
                        this.sendTo(obj.from, obj.command, { error: warn }, obj.callback);
                    }
                    return;
                }

                // Nur echte Geräte (kein group_*) – Gruppen werden beim Löschen komplett ausgelassen
                const knownStateIDs = new Set();
                for (const device of this.deviceCache) {
                    if (!device || !device.ieee_address || !Array.isArray(device.states)) {
                        continue;
                    }
                    const base = `${this.namespace}.${device.ieee_address}`;
                    for (const state of device.states) {
                        if (state && state.id) {
                            knownStateIDs.add(`${base}.${state.id}`);
                        }
                    }
                    // additional-Channel und Pflicht-States immer erlauben
                    knownStateIDs.add(`${base}.additional`);
                    knownStateIDs.add(`${base}.available`);
                    knownStateIDs.add(`${base}.last_seen`);
                    knownStateIDs.add(`${base}.send_payload`);
                }

                // Alle vorhandenen Adapter-Objekte laden
                const allObjects = await this.getAdapterObjectsAsync();
                if (!allObjects) {
                    const warn = 'deleteOldStates: getAdapterObjectsAsync returned null – aborting.';
                    this.log.error(warn);
                    if (obj.callback) {
                        this.sendTo(obj.from, obj.command, { error: warn }, obj.callback);
                    }
                    return;
                }
                for (const id of Object.keys(allObjects)) {
                    const iobObj = allObjects[id];

                    // Nur States löschen – keine channels, devices, folders
                    if (!iobObj || iobObj.type !== 'state') {
                        continue;
                    }

                    // info.* States niemals löschen
                    if (id.includes('.info.')) {
                        continue;
                    }

                    // Gruppen-States (group_*) niemals löschen
                    // Format: adapter.instance.ieee_address.stateid → parts[2] ist ieee_address
                    const parts = id.split('.');
                    if (parts.length >= 3 && parts[2].startsWith('group_')) {
                        continue;
                    }

                    // additional.* Sub-States erlauben
                    if (parts.length >= 5) {
                        const additionalBase = parts.slice(0, 4).join('.');
                        if (knownStateIDs.has(additionalBase)) {
                            continue;
                        }
                    }

                    // Wenn nicht im bekannten Set → löschen
                    if (!knownStateIDs.has(id)) {
                        try {
                            await this.delObjectAsync(id);
                            deletedList.push(id);
                            this.log.debug(`deleteOldStates: deleted ${id}`);
                        } catch (e) {
                            errorList.push(id);
                            this.log.warn(`deleteOldStates: could not delete ${id}: ${e}`);
                        }
                    }
                }

                // Liste aller gelöschten States als Warning ausgeben
                if (deletedList.length > 0) {
                    this.log.warn(`deleteOldStates: deleted ${deletedList.length} state(s):`);
                    for (const deletedId of deletedList) {
                        this.log.warn(`  - ${deletedId}`);
                    }
                }
                if (errorList.length > 0) {
                    this.log.warn(`deleteOldStates: failed to delete ${errorList.length} state(s):`);
                    for (const errId of errorList) {
                        this.log.warn(`  - ${errId}`);
                    }
                }

                const msg = `Deleted ${deletedList.length} old state(s)${errorList.length > 0 ? `, ${errorList.length} error(s)` : ''}.`;
                this.log.info(`deleteOldStates: ${msg}`);
                if (obj.callback) {
                    this.sendTo(obj.from, obj.command, { result: msg }, obj.callback);
                }
            } catch (e) {
                this.log.error(`deleteOldStates error: ${e}`);
                if (obj.callback) {
                    this.sendTo(obj.from, obj.command, { error: String(e) }, obj.callback);
                }
            }
        }
    }

    /**
     * Wird beim Stoppen des Adapters aufgerufen.
     * Trennt alle Verbindungen, stoppt Timer und ruft abschließend callback() auf.
     *
     * @param {() => void} callback Muss am Ende zwingend aufgerufen werden
     */
    async onUnload(callback) {
        try {
            if (this.deviceReloadTimer) {
                clearTimeout(this.deviceReloadTimer);
                this.deviceReloadTimer = null;
            }
            if (['exmqtt', 'intmqtt'].includes(this.config.connectionType)) {
                if (this.mqttClient) {
                    try {
                        this.mqttClient.removeAllListeners();
                        this.mqttClient.end(true);
                    } catch (e) {
                        this.log.error(`[onUnload] Fehler beim Schließen des MQTT-Clients: ${e.message}`);
                    }
                }
            }
            if (this.config.connectionType === 'intmqtt' || this.config.dummyMqtt === true) {
                try {
                    if (this.mqttServerController) {
                        this.mqttServerController.closeServer();
                    }
                } catch (e) {
                    this.log.error(`[onUnload] Fehler beim Schließen des MQTT-Servers: ${e.message}`);
                }
            }
            if (this.config.connectionType === 'ws') {
                try {
                    if (this.websocketController) {
                        this.websocketController.closeConnection();
                    }
                } catch (e) {
                    this.log.error(`[onUnload] Fehler beim Schließen der WebSocket-Verbindung: ${e.message}`);
                }
            }
            try {
                if (this.statesController) {
                    await this.statesController.setAllAvailableToFalse();
                }
            } catch (e) {
                this.log.error(`[onUnload] Fehler beim Setzen aller States auf false: ${e.message}`);
            }
            try {
                if (this.websocketController) {
                    this.websocketController.allTimerClear();
                }
            } catch (e) {
                this.log.error(`[onUnload] Fehler beim Zurücksetzen der WebSocket-Timer: ${e.message}`);
            }
            try {
                if (this.statesController) {
                    this.statesController.allTimerClear();
                }
            } catch (e) {
                this.log.error(`[onUnload] Fehler beim Zurücksetzen der States-Timer: ${e.message}`);
            }
            await this.closePermitJoin('adapter stopped');
            if (this.permitJoinController) {
                this.permitJoinController.allTimerClear();
            }

            this.setState('info.connection', false, true);

            // Schedule-Job beenden
            const job = schedule.scheduledJobs['coordinatorCheck'];
            if (job) {
                job.cancel();
            }
        } finally {
            // callback() wird IMMER aufgerufen – auch wenn oben etwas wirft
            // Ohne das hängt der Adapter-Stop dauerhaft
            callback();
        }
    }

    /**
     * Prüft exakt, ob die State-ID ein info-State dieses Adapters ist.
     *
     * Bewusst kein loses `endsWith('info.<name>')`: seit der Wildcard-Subscription
     * (siehe StatesController.subscribeWritableStates) erreichen uns alle
     * State-Changes des eigenen Namespace – ein Geräte-State, der zufällig auf
     * "info.<name>" endet, darf nicht als Adapter-Kommando gelten.
     *
     * @param {string} id   Vollständige State-ID
     * @param {string} name Name des info-States, z.B. "logfilter"
     * @returns {boolean} true wenn die ID exakt auf diesen info-State zeigt
     */
    isOwnInfoState(id, name) {
        return id === `${this.namespace}.info.${name}`;
    }

    /**
     * Reagiert auf Änderungen von ioBroker-States.
     * Wandelt den State-Change in eine Zigbee2MQTT-Nachricht um und sendet sie.
     *
     * @param {string} id        Vollständige State-ID (z.B. zigbee2mqtt.0.0xAABB.state)
     * @param {ioBroker.State | null | undefined} state Das neue State-Objekt
     */
    async onStateChange(id, state) {
        if (state && state.ack === false) {
            if (this.isOwnInfoState(id, 'debugmessages')) {
                this.logCustomizations.debugDevices = state.val != null ? String(state.val) : '';
                await this.setState(id, state.val, true).catch(e => this.log.error(`[stateChange] Fehler beim Setzen von ${id}: ${e.message}`));
                return;
            }
            if (this.isOwnInfoState(id, 'logfilter')) {
                this.logCustomizations.logfilter = state.val != null
                    ? String(state.val).split(';').filter((x) => x)
                    : [];
                await this.setState(id, state.val, true).catch(e => this.log.error(`[stateChange] Fehler beim Setzen von ${id}: ${e.message}`));
                return;
            }

            if (!this.z2mController) {
                this.log.debug(`onStateChange: z2mController not yet initialized, dropping state change for ${id}.`);
                return;
            }

            const message = await this.z2mController.createZ2MMessage(id, state);
            if (!message || !message.topic) {
                return;
            }

            // Ohne Zigbee2MQTT online käme keine Antwort: sofort ablehnen statt beim unbestätigten Wunsch zu bleiben
            if (
                message.topic === 'bridge/request/permit_join' &&
                this.permitJoinController &&
                this.permitJoinController.bridgeOnline !== true
            ) {
                this.log.warn(`Cannot send permit_join, Zigbee2MQTT is offline. (${id})`);
                await this.reportSendFailure(message, 'Zigbee2MQTT is offline');
                return;
            }

            if (['exmqtt', 'intmqtt'].includes(this.config.connectionType)) {
                if (!this.mqttClient || !this.mqttClient.connected) {
                    this.log.warn(`Cannot publish state, MQTT client not connected. (${id})`);
                    await this.reportSendFailure(message, 'no connection to Zigbee2MQTT');
                    return;
                }
                if (!this.config.baseTopic) {
                    this.log.error('baseTopic is not configured – cannot publish state!');
                    await this.reportSendFailure(message, 'baseTopic is not configured');
                    return;
                }
                try {
                    this.mqttClient.publish(
                        `${this.config.baseTopic}/${message.topic}`,
                        JSON.stringify(message.payload),
                        (err) => {
                            if (err) {
                                this.log.error(`MQTT publish error for ${id}: ${err && err.message ? err.message : String(err)}`);
                                this.reportSendFailure(message, 'MQTT publish error');
                            }
                        }
                    );
                } catch (e) {
                    this.log.error(`MQTT publish exception for ${id}: ${e}`);
                    await this.reportSendFailure(message, 'MQTT publish error');
                }
            } else if (this.config.connectionType === 'ws') {
                if (!this.websocketController) {
                    this.log.warn(`Cannot send state, WebSocket not initialized. (${id})`);
                    await this.reportSendFailure(message, 'no connection to Zigbee2MQTT');
                    return;
                }
                const sent = this.websocketController.send(JSON.stringify({ topic: message.topic, payload: message.payload }));
                if (!sent) {
                    await this.reportSendFailure(message, 'no connection to Zigbee2MQTT');
                }
            }
        }
    }
}

if (require.main !== module) {
    /**
     * @param {object} [options] Optionale Adapter-Konfiguration (AdapterOptions)
     */
    module.exports = (options) => new Zigbee2mqtt(options);
} else {
    new Zigbee2mqtt();
}
