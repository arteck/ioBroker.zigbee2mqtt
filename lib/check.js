/** Die Einstellungen in configuration.yaml, ohne die der Adapter nicht richtig arbeitet */
const SETTINGS = {
    legacyApi:                 'advanced.legacy_api: false',
    legacyAvailabilityPayload: 'advanced.legacy_availability_payload: false',
    deviceLegacy:              'device_options.legacy: false',
    output:                    'advanced.output: json',
};

/**
 * Ermittelt die veralteten/inkompatiblen Einstellungen der Zigbee2MQTT-Konfiguration.
 *
 * @param {object} config  Der config-Block aus dem bridge/info-Payload
 * @param {string} version Die Zigbee2MQTT-Versionsnummer (z.B. "1.35.0")
 * @returns {string[]} Die nötigen Einstellungen (siehe SETTINGS); leer, wenn alles passt
 */
function configProblems(config, version) {
    if (!config) {
        return [];
    }

    const advanced     = config.advanced     || {};
    const deviceOptions = config.device_options || {};
    const problems = [];

    // Fix: version kann undefined/null sein (ältere Z2M-Versionen)
    if (version && version.startsWith('1.')) {
        if (advanced.legacy_api !== false) {
            problems.push(SETTINGS.legacyApi);
        }
        if (advanced.legacy_availability_payload !== false) {
            problems.push(SETTINGS.legacyAvailabilityPayload);
        }
        if (deviceOptions.legacy !== false) {
            problems.push(SETTINGS.deviceLegacy);
        }
    }
    if (advanced.output !== 'attribute_and_json' && advanced.output !== 'json') {
        problems.push(SETTINGS.output);
    }
    return problems;
}

/**
 * Prüft die Zigbee2MQTT-Konfiguration auf veraltete/inkompatible Einstellungen
 * und gibt Fehlermeldungen mit Korrekturhinweisen aus.
 *
 * @param {object} config  Der config-Block aus dem bridge/info-Payload
 * @param {object} log     Das ioBroker-Log-Objekt (this.log)
 * @param {string} version Die Zigbee2MQTT-Versionsnummer (z.B. "1.35.0")
 */
function checkConfig(config, log, version) {
    if (!config || !log) {
        return;
    }

    const problems = configProblems(config, version);

    const checkAPIOptions = {
        legacy_api_enabled:                   problems.includes(SETTINGS.legacyApi),
        legacy_availability_payload_enabled:  problems.includes(SETTINGS.legacyAvailabilityPayload),
        device_legacy_enabled:                problems.includes(SETTINGS.deviceLegacy),
    };

    const checkAPIOptionsOutput = {
        payload_contains_not_json: problems.includes(SETTINGS.output),
    };

    // Fix: version kann undefined/null sein (ältere Z2M-Versionen)
    if (version && version.startsWith('1.')) {
        if (Object.values(checkAPIOptions).filter((x) => x === true).length > 0) {
            log.error('===================================================');
            log.error('===================================================');
            if (checkAPIOptions.legacy_api_enabled === true) {
                log.error('Legacy api is activated, so the adapter can not work correctly!!!');
                log.error('Please add the following lines to your Zigbee2MQTT configuration.yaml:');
                log.error('advanced:');
                log.error(' legacy_api: false');
                log.error('');
            }
            if (checkAPIOptions.legacy_availability_payload_enabled === true) {
                log.error(
                    'Legacy Availability Payload is activated, thus the adapter cannot represent the availability of the devices!!!'
                );
                log.error('Please add the following lines to your Zigbee2MQTT configuration.yaml:');
                log.error('advanced:');
                log.error('legacy_availability_payload: false');
                log.error('');
            }
            if (checkAPIOptions.device_legacy_enabled === true) {
                log.error(
                    'Device Legacy Payload is activated, therefore the adapter may process the states of the devices correctly!!!'
                );
                log.error('Please add the following lines to your Zigbee2MQTT configuration.yaml:');
                log.error('device_options:');
                log.error(' legacy: false');
            }
            log.error('===================================================');
        }
    }
    if (Object.values(checkAPIOptionsOutput).filter((x) => x === true).length > 0) {
        if (checkAPIOptionsOutput.payload_contains_not_json === true) {
            log.error('===================================================');
            log.error(
                'MQTT output type must "attribute_and_json" or "json" , therefore the adapter may process the states of the devices correctly!!!'
            );
            log.error('Please add the following lines to your Zigbee2MQTT configuration.yaml:');
            log.error('advanced:');
            log.error(' output: json');
            log.error('or');
            log.error('advanced:');
            log.error(' output: attribute_and_json');
            log.error('');
            log.error('===================================================');
        }
    }
}

module.exports = {
    checkConfig: checkConfig,
    configProblems: configProblems,
};
