'use strict';

const assert = require('assert');
const { healthFindings } = require('../../lib/health');
const { configProblems } = require('../../lib/check');

const GOOD_CONFIG = {
    advanced: { legacy_api: false, legacy_availability_payload: false, output: 'json' },
    device_options: { legacy: false },
};

const device = (ieee, extra) => ({ id: `Gerät ${ieee}`, ieee_address: ieee, supported: true, interviewCompleted: true, ...extra });

describe('configProblems', () => {
    it('liefert nichts ohne config oder bei korrekter Konfiguration', () => {
        assert.deepStrictEqual(configProblems(null, '1.37.1'), []);
        assert.deepStrictEqual(configProblems(GOOD_CONFIG, '1.37.1'), []);
        assert.deepStrictEqual(configProblems({ advanced: { output: 'attribute_and_json' } }, '2.1.0'), []);
    });

    it('nennt die nötigen Einstellungen', () => {
        assert.deepStrictEqual(configProblems({ advanced: { output: 'attribute' } }, '1.38.0'), [
            'advanced.legacy_api: false',
            'advanced.legacy_availability_payload: false',
            'device_options.legacy: false',
            'advanced.output: json',
        ]);
        // die Legacy-Einstellungen gibt es nur bei v1
        assert.deepStrictEqual(configProblems({ advanced: { legacy_api: true } }, '2.0.0'), ['advanced.output: json']);
    });
});

describe('healthFindings', () => {
    it('meldet nichts, solange alles passt oder noch nichts bekannt ist', () => {
        assert.deepStrictEqual(healthFindings({ namespace: 'zigbee2mqtt.0' }), []);
        assert.deepStrictEqual(
            healthFindings({
                namespace: 'zigbee2mqtt.0',
                bridgeInfo: { version: '2.1.0', config: GOOD_CONFIG, restart_required: false },
                permitJoinEndless: false,
                missingRouters: [],
                devices: [device('0x01')],
            }),
            []
        );
    });

    it('meldet eine inkompatible Konfiguration mit den nötigen Einstellungen und einen nötigen Neustart', () => {
        const findings = healthFindings({
            namespace: 'zigbee2mqtt.1',
            bridgeInfo: { version: '1.38.0', config: { ...GOOD_CONFIG, advanced: { ...GOOD_CONFIG.advanced, output: 'attribute' } }, restart_required: true },
        });
        assert.deepStrictEqual(
            findings.map((f) => [f.check, f.severity, f.lens, f.link]),
            [
                ['z2mConfigIncompatible', 'error', 'config', 'https://github.com/arteck/ioBroker.zigbee2mqtt/blob/main/docs/EN/EN_faq.md#5'],
                ['restartRequired', 'warning', 'running', '#tab-zigbee2mqtt-1'],
            ]
        );
        assert.ok(findings[0].message.en.endsWith('configuration.yaml: advanced.output: json'), findings[0].message.en);
    });

    it('meldet endloses Anlernen, fehlende Router und Geräte', () => {
        const findings = healthFindings({
            namespace: 'zigbee2mqtt.0',
            permitJoinEndless: true,
            missingRouters: [{ friendly_name: 'Steckdose', ieee_address: '0x0a' }],
            devices: [
                device('0x01', { supported: false }),
                device('0x02', { interviewCompleted: false, supported: false }),
                device('0x03', { supported: false, disabled: true }),
                device('0x04'),
            ],
        });
        assert.deepStrictEqual(
            findings.map((f) => [f.check, f.severity, f.lens, f.subject]),
            [
                ['permitJoinOpen', 'warning', 'security', undefined],
                ['missingRouters', 'warning', 'devices', 'zigbee2mqtt.0.0x0a'],
                ['unsupportedDevice', 'info', 'devices', 'zigbee2mqtt.0.0x01'],
                ['interviewIncomplete', 'info', 'devices', 'zigbee2mqtt.0.0x02'],
            ]
        );
        assert.ok(findings[1].message.de.includes('Der Router Steckdose fehlt'), findings[1].message.de);
        assert.ok(findings[2].message.en.includes('Gerät 0x01'), findings[2].message.en);

        // alle Texte in allen Sprachen
        for (const finding of findings) {
            for (const texts of [finding.title, finding.message]) {
                assert.strictEqual(Object.keys(texts).length, 11);
                assert.ok(Object.values(texts).every((text) => text && !text.includes('%s')));
            }
        }
    });

    it('meldet höchstens 20 Punkte', () => {
        const devices = [];
        for (let i = 0; i < 30; i++) {
            devices.push(device(`0x${i}`, { supported: false }));
        }
        assert.strictEqual(healthFindings({ namespace: 'zigbee2mqtt.0', devices }).length, 20);
    });
});
