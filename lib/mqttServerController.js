'use strict';

const Aedes = require('aedes');
const net = require('node:net');
const MemoryPersistence = require('aedes-persistence');

/**
 * Verwaltet den internen oder Dummy-MQTT-Server (Aedes) für den Zigbee2MQTT-Adapter.
 * Wird im intmqtt- und ws-Modus (dummyMqtt) verwendet.
 */
class MqttServerController {
    /**
     * Erstellt eine neue MqttServerController-Instanz.
     *
     * @param {object} adapter Die ioBroker-Adapter-Instanz
     */
    constructor(adapter) {
        this.adapter     = adapter;
        this.mqttServer  = null;
        this.aedesBroker = null;
    }

    /**
     * Prüft ob Port und Bind-Adresse konfiguriert sind.
     *
     * @returns {boolean} true wenn die Konfiguration vollständig ist, sonst false
     */
    _checkConfig() {
        if (!this.adapter.config.mqttServerPort || !this.adapter.config.mqttServerIPBind) {
            this.adapter.log.error('MQTT server config incomplete (mqttServerPort / mqttServerIPBind missing).');
            return false;
        }
        return true;
    }

    /**
     * Hängt authenticate/authorizePublish/authorizeSubscribe-Hooks an den Aedes-Broker.
     * Ohne diese Hooks akzeptiert Aedes JEDEN Client anonym (CWE-306) - insbesondere
     * kritisch wenn mqttServerIPBind nicht auf localhost beschränkt ist. Sind in der
     * Adapter-Konfiguration mqttServerUser/mqttServerPassword gesetzt, werden sie erzwungen.
     * Ohne konfigurierte Zugangsdaten bleibt das bisherige (offene) Verhalten bestehen,
     * damit bestehende Installationen nicht brechen.
     *
     * @param {object} aedes Die Aedes-Broker-Instanz
     * @param {string} label Bezeichnung des Servers für Log-Ausgaben (z.B. "MQTT-Server")
     */
    _attachAuthHooks(aedes, label) {
        aedes.authenticate = (client, username, password, callback) => {
            const cfgUser = this.adapter.config.mqttServerUser;
            const cfgPass = this.adapter.config.mqttServerPassword;
            if (!cfgUser && !cfgPass) {
                return callback(null, true);
            }
            const providedUser = username || '';
            const providedPass = password ? password.toString() : '';
            if (providedUser === cfgUser && providedPass === cfgPass) {
                return callback(null, true);
            }
            this.adapter.log.warn(`${label}: rejected client "${client.id}" - invalid credentials.`);
            const error = new Error('Auth error');
            error.returnCode = 4;
            return callback(error, false);
        };
        aedes.authorizePublish = (client, packet, callback) => callback(null);
        aedes.authorizeSubscribe = (client, sub, callback) => callback(null, sub);
    }

    /**
     * Hängt error- und close-Event-Handler an den internen net.Server.
     *
     * @param {string} label Bezeichnung des Servers für Log-Ausgaben (z.B. "MQTT-Server")
     */
    _attachServerEvents(label) {
        if (!this.mqttServer) {
            return;
        }
        this.mqttServer.on('error', (err) => {
            this.adapter.log.error(`${label} error: ${err && err.message ? err.message : String(err)}`);
        });
        this.mqttServer.on('close', () => {
            this.adapter.log.debug(`${label} closed.`);
        });
    }

    /**
     * Startet den internen MQTT-Server mit In-Memory-Persistenz (aedes + aedes-persistence-memory).
     * Wartet auf den erfolgreichen listen()-Aufruf bevor die Methode zurückkehrt.
     * Hinweis: aedes-persistence-nedb wurde entfernt, da es das veraltete nedb-Paket
     * mit util.isDate verwendet (entfernt in Node.js v12+). In-Memory ist für einen
     * internen Broker ausreichend – Clients subscriben sich bei Reconnect automatisch neu.
     */
    async createMQTTServer() {
        if (!this._checkConfig()) {
            return false;
        }
        try {
            const db = MemoryPersistence();
            const aedes = Aedes({ persistence: db });
            this.aedesBroker = aedes;
            this._attachAuthHooks(aedes, 'MQTT-Server');
            this.mqttServer  = net.createServer(aedes.handle);
            this._attachServerEvents('MQTT-Server');

            await new Promise((resolve, reject) => {
                this.mqttServer.once('error', reject);
                this.mqttServer.listen(
                    this.adapter.config.mqttServerPort,
                    this.adapter.config.mqttServerIPBind,
                    () => {
                        this.mqttServer.removeListener('error', reject);
                        this.adapter.log.info(
                            `Starting MQTT-Server on IP ${this.adapter.config.mqttServerIPBind} and Port ${this.adapter.config.mqttServerPort}`
                        );
                        resolve();
                    }
                );
            });
            return true;
        } catch (err) {
            const code = err && err.code ? err.code : '';
            if (code === 'EACCES' || code === 'EADDRINUSE') {
                this.adapter.log.error(
                    `Port ${this.adapter.config.mqttServerPort} is already in use or requires admin privileges. ` +
                    `Please change the port in the adapter settings or stop the other service.`
                );
            } else {
                this.adapter.log.error(`createMQTTServer error: ${err && err.message ? err.message : String(err)}`);
            }
            // Sicherstellen dass kein halboffener Server übrig bleibt
            this.closeServer();
            return false;
        }
    }

    /**
     * Startet einen Dummy-MQTT-Server ohne Persistenz.
     * Wird im WebSocket-Modus (dummyMqtt=true) benötigt damit Z2M einen MQTT-Broker findet.
     */
    async createDummyMQTTServer() {
        if (!this._checkConfig()) {
            return false;
        }
        try {
             const aedes = Aedes();
            this.aedesBroker = aedes;
            this._attachAuthHooks(aedes, 'DummyMQTT-Server');
            this.mqttServer  = net.createServer(aedes.handle);
            this._attachServerEvents('DummyMQTT-Server');

            await new Promise((resolve, reject) => {
                this.mqttServer.once('error', reject);
                this.mqttServer.listen(
                    this.adapter.config.mqttServerPort,
                    this.adapter.config.mqttServerIPBind,
                    () => {
                        this.mqttServer.removeListener('error', reject);
                        this.adapter.log.info(
                            `Starting DummyMQTT-Server on IP ${this.adapter.config.mqttServerIPBind} and Port ${this.adapter.config.mqttServerPort}`
                        );
                        resolve();
                    }
                );
            });
            return true;
        } catch (err) {
            const code = err && err.code ? err.code : '';
            if (code === 'EACCES' || code === 'EADDRINUSE') {
                this.adapter.log.error(
                    `Port ${this.adapter.config.mqttServerPort} is already in use or requires admin privileges. ` +
                    `Please change the port in the adapter settings or stop the other service.`
                );
            } else {
                this.adapter.log.error(`createDummyMQTTServer error: ${err && err.message ? err.message : String(err)}`);
            }
            this.closeServer();
            return false;
        }
    }

    /**
     * Schließt den MQTT-Server und den Aedes-Broker sicher.
     * Wird beim Adapter-Stop oder nach einem Fehler beim Start aufgerufen.
     */
    closeServer() {
        if (this.aedesBroker) {
            const broker = this.aedesBroker;
            this.aedesBroker = null;
            try {
                broker.close(() => {
                    this.adapter.log.debug('Aedes broker closed.');
                });
            } catch (err) {
                this.adapter.log.error(`closeServer aedesBroker.close() error: ${err}`);
            }
        }
        if (this.mqttServer) {
            const server = this.mqttServer;
            this.mqttServer = null;
            try {
                server.close((err) => {
                    if (err) {
                        this.adapter.log.debug(`MQTT server close callback error: ${err.message}`);
                    }
                });
            } catch (err) {
                this.adapter.log.error(`closeServer mqttServer.close() error: ${err}`);
            }
        }
    }
}

module.exports = {
    MqttServerController,
};
