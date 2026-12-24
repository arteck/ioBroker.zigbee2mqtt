'use strict';

const assert = require('assert');
const { ChannelDetector } = require('@iobroker/type-detector');
const { describe, it } = require('mocha');
const { DeviceController } = require('../../lib/deviceController');
const { createDeviceFromExposes } = require('../../lib/exposes');

const adapter = {
    config: {
        brightnessMoveOnOff: false,
        brightnessStepOnOff: false,
        useKelvin: false,
        colorTempSyncColor: false,
        simpleHoldReleaseState: false,
        simpleMoveStopState: false,
        simplePressReleaseState: false,
    },
    log: {
        info: () => {},
        warn: () => {},
        error: () => {},
        debug: () => {},
    },
};

async function detectTypes(exposes, powerSource = 'Mains') {
    const device = await createDeviceFromExposes({
        friendly_name: 'test_device',
        ieee_address: '0xAABBCCDDEEFF0011',
        power_source: powerSource,
        definition: { exposes },
        endpoints: {},
    }, adapter);
    const id = 'zigbee2mqtt.0.test_device';
    const objects = {
        [id]: { _id: id, type: 'device', common: { name: 'test_device' } },
    };

    for (const state of device.states) {
        const stateId = `${id}.${state.id}`;
        objects[stateId] = { _id: stateId, type: 'state', common: { ...state } };
    }

    return (new ChannelDetector()
        .detect({ objects, id }) || [])
        .map((detected) => detected.type);
}

describe('type-detector compatibility', () => {
    it('detects an on/off lamp as a light, not a socket', async () => {
        const types = await detectTypes([{
            type: 'light',
            features: [{ name: 'state', property: 'state', access: 7 }],
        }]);

        assert.ok(types.includes('light'));
        assert.ok(!types.includes('socket'));
    });

    it('detects dimmable and color lights', async () => {
        const dimmerTypes = await detectTypes([{
            type: 'light',
            features: [
                { name: 'state', property: 'state', access: 7 },
                { name: 'brightness', property: 'brightness', access: 7, value_min: 0, value_max: 254 },
            ],
        }]);
        const colorTypes = await detectTypes([{
            type: 'light',
            features: [
                { name: 'state', property: 'state', access: 7 },
                { name: 'brightness', property: 'brightness', access: 7 },
                { name: 'color_temp', property: 'color_temp', access: 7, value_min: 150, value_max: 500 },
                { name: 'color_xy', property: 'color', access: 7 },
            ],
        }]);

        assert.ok(dimmerTypes.includes('dimmer'));
        assert.ok(!dimmerTypes.includes('socket'));
        assert.ok(colorTypes.includes('rgbSingle'));
    });

    it('detects blinds from their position state', async () => {
        const types = await detectTypes([{
            type: 'cover',
            features: [{
                type: 'numeric',
                name: 'position',
                property: 'position',
                access: 7,
                value_min: 0,
                value_max: 100,
            }],
        }]);

        assert.ok(types.includes('blind'));
    });

    it('detects fans, electricity meters, and locks', async () => {
        const fanTypes = await detectTypes([{
            type: 'fan',
            features: [
                { type: 'binary', name: 'state', property: 'state', access: 7 },
                { type: 'numeric', name: 'speed', property: 'speed', access: 7, value_min: 1, value_max: 3 },
            ],
        }]);
        const electricityTypes = await detectTypes([
            { type: 'numeric', name: 'power', property: 'power', access: 1, unit: 'W' },
            { type: 'numeric', name: 'current', property: 'current', access: 1, unit: 'A' },
            { type: 'numeric', name: 'voltage', property: 'voltage', access: 1, unit: 'V' },
            { type: 'numeric', name: 'energy', property: 'energy', access: 1, unit: 'kWh' },
        ]);
        const lockTypes = await detectTypes([{
            type: 'binary',
            name: 'lock',
            property: 'lock',
            access: 3,
        }]);

        assert.ok(fanTypes.includes('fan'));
        assert.ok(!fanTypes.includes('socket'));
        assert.ok(electricityTypes.includes('electricity'));
        assert.ok(lockTypes.includes('lock'));
    });

    it('detects standard sensors and alarms', async () => {
        const contactTypes = await detectTypes([{
            type: 'binary',
            name: 'contact',
            property: 'contact',
            access: 1,
        }], 'Battery');
        const floodTypes = await detectTypes([{
            type: 'binary',
            name: 'water_leak',
            property: 'water_leak',
            access: 1,
        }], 'Battery');
        const fireTypes = await detectTypes([{
            type: 'binary',
            name: 'smoke',
            property: 'smoke',
            access: 1,
        }], 'Battery');
        const coTypes = await detectTypes([{
            type: 'binary',
            name: 'carbon_monoxide',
            property: 'carbon_monoxide',
            access: 1,
        }], 'Battery');
        const motionTypes = await detectTypes([{
            type: 'binary',
            name: 'occupancy',
            property: 'occupancy',
            access: 1,
        }], 'Battery');
        const temperatureTypes = await detectTypes([{
            type: 'numeric',
            name: 'temperature',
            property: 'temperature',
            access: 1,
            unit: '°C',
        }], 'Battery');

        assert.ok(contactTypes.includes('contact'));
        assert.ok(floodTypes.includes('floodAlarm'));
        assert.ok(fireTypes.includes('fireAlarm'));
        assert.ok(coTypes.includes('coAlarm'));
        assert.ok(motionTypes.includes('motion'));
        assert.ok(temperatureTypes.includes('temperature'));
    });

    it('stores runtime classifications and refreshes changed roles', async () => {
        const device = await createDeviceFromExposes({
            friendly_name: 'test_lamp',
            ieee_address: '0xAABBCCDDEEFF0011',
            power_source: 'Mains',
            definition: {
                exposes: [{
                    type: 'light',
                    features: [{ name: 'state', property: 'state', access: 7 }],
                }],
            },
            endpoints: {},
        }, adapter);
        const writes = [];
        const runtimeAdapter = {
            ...adapter,
            name: 'zigbee2mqtt',
            instance: 0,
            namespace: 'zigbee2mqtt.0',
            on: () => {},
            extendObjectAsync: async (id, object) => writes.push([id, object]),
            getForeignObjectsAsync: async () => ({}),
        };
        const createCache = {};
        const controller = new DeviceController(
            runtimeAdapter,
            [device],
            [],
            runtimeAdapter.config,
            {},
            createCache
        );

        await controller.createOrUpdateDevices();
        const deviceObject = writes.find(([id]) => id === device.ieee_address)[1];
        assert.deepStrictEqual(deviceObject.native.typeDetector, ['light']);
        assert.deepStrictEqual(deviceObject.native.exposeTypes, device.exposeTypes);
        assert.strictEqual(deviceObject.native.exposeTypes[0].features[0].access, 7);

        const previousWriteCount = writes.length;
        device.states.find((state) => state.id === 'state').role = 'sensor.motion';
        await controller.createOrUpdateDevices();

        const changedWrites = writes.slice(previousWriteCount);
        const updatedDevice = changedWrites.find(([id]) => id === device.ieee_address)[1];
        const updatedState = changedWrites.find(([id]) => id === `${device.ieee_address}.state`)[1];
        assert.ok(updatedDevice.native.typeDetector.includes('motion'));
        assert.strictEqual(updatedState.common.role, 'sensor.motion');
    });

    it('stores expose data for devices without a specific detector match', async () => {
        const device = await createDeviceFromExposes({
            friendly_name: 'custom_sensor',
            ieee_address: '0x1122334455667788',
            power_source: 'Battery',
            definition: {
                exposes: [{
                    type: 'numeric',
                    name: 'custom_measurement',
                    property: 'custom_measurement',
                    access: 1,
                    unit: 'ppm',
                    value_min: 0,
                    value_max: 500,
                }],
            },
            endpoints: {},
        }, adapter);
        const writes = [];
        const runtimeAdapter = {
            ...adapter,
            name: 'zigbee2mqtt',
            instance: 0,
            namespace: 'zigbee2mqtt.0',
            on: () => {},
            extendObjectAsync: async (id, object) => writes.push([id, object]),
            getForeignObjectsAsync: async () => ({}),
        };
        const controller = new DeviceController(runtimeAdapter, [device], [], runtimeAdapter.config, {}, {});

        await controller.createOrUpdateDevices();

        const deviceObject = writes.find(([id]) => id === device.ieee_address)[1];
        assert.deepStrictEqual(deviceObject.native.exposeTypes, [{
            type: 'numeric',
            name: 'custom_measurement',
            property: 'custom_measurement',
            unit: 'ppm',
            access: 1,
            value_min: 0,
            value_max: 500,
        }]);
        assert.ok(Array.isArray(deviceObject.native.typeDetector));
    });
});
