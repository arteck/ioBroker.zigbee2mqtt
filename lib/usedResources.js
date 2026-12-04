'use strict';

/** Feature flag of js-controller 8+, which keeps the used resources (ports, serial ports, ...) per host */
const USED_RESOURCES_FEATURE = 'CONTROLLER_USED_RESOURCES';

/**
 * Report a resource this instance uses to js-controller, which lists it per host and warns when it is used twice.
 * Does nothing on a js-controller without the registry.
 *
 * @param {{ registerUsedResource?: (type: string, data: Record<string, string | number>) => Promise<void>, supportsFeature?: (feature: string) => boolean, log: { warn: (message: string) => void } }} adapter
 *     the adapter instance (the API of js-controller 8 is optional: older `@iobroker/types` do not know it)
 * @param {'tcpPort' | 'udpPort' | 'serialPort'} type the resource type
 * @param {Record<string, string | number>} data the resource, e.g. { port: 8080, bind: '0.0.0.0' } or { port: '/dev/ttyUSB0' }
 * @returns {Promise<boolean>} true if js-controller registered it
 */
async function registerUsedResource(adapter, type, data) {
    if (
        typeof adapter.registerUsedResource !== 'function' ||
        typeof adapter.supportsFeature !== 'function' ||
        !adapter.supportsFeature(USED_RESOURCES_FEATURE)
    ) {
        return false;
    }
    try {
        await adapter.registerUsedResource(type, data);
        return true;
    } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        adapter.log.warn(`Cannot report the used ${type} ${JSON.stringify(data)} to js-controller: ${message}`);
        return false;
    }
}

module.exports = { registerUsedResource };
