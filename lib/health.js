'use strict';

const { configProblems } = require('./check');

/**
 * Meldungen an den Systemzustand von admin (Nachricht "getHealth", common.supportedMessages.health).
 *
 * Gemeldet wird nur, was der Adapter schon weiß - ohne Anfrage an Zigbee2MQTT. Eine Meldung ist ein
 * Zustand, kein Ereignis: sie gilt, solange sie gemeldet wird. Was admin selbst prüft (Instanz läuft nicht,
 * info.connection, nicht erreichbare Geräte, schwache Batterien), wird hier nicht wiederholt.
 */

/** admin nimmt höchstens 20 Meldungen pro Instanz */
const MAX_FINDINGS = 20;

const FAQ_CONFIG = 'https://github.com/arteck/ioBroker.zigbee2mqtt/blob/main/docs/EN/EN_faq.md#5';
const Z2M_COORDINATOR_CHECK =
    'https://www.zigbee2mqtt.io/guide/usage/mqtt_topics_and_messages.html#zigbee2mqtt-bridge-request-coordinator-check';
const Z2M_NEW_DEVICES = 'https://www.zigbee2mqtt.io/advanced/support-new-devices/01_support_new_devices.html';

const TEXTS = {
    configTitle: {
        en: 'Zigbee2MQTT settings that do not fit the adapter',
        de: 'Zigbee2MQTT-Einstellungen, die nicht zum Adapter passen',
        ru: 'Настройки Zigbee2MQTT, которые не подходят адаптеру',
        pt: 'Definições do Zigbee2MQTT que não servem ao adaptador',
        nl: 'Zigbee2MQTT-instellingen die niet bij de adapter passen',
        fr: "Paramètres de Zigbee2MQTT incompatibles avec l'adaptateur",
        it: "Impostazioni di Zigbee2MQTT non adatte all'adattatore",
        es: 'Ajustes de Zigbee2MQTT que no encajan con el adaptador',
        pl: 'Ustawienia Zigbee2MQTT niepasujące do adaptera',
        uk: 'Налаштування Zigbee2MQTT, які не підходять адаптеру',
        'zh-cn': '与适配器不兼容的 Zigbee2MQTT 设置',
    },
    config: {
        en: 'The adapter cannot process the data of Zigbee2MQTT correctly. Set in configuration.yaml: %s',
        de: 'Der Adapter kann die Daten von Zigbee2MQTT nicht richtig verarbeiten. Setze in configuration.yaml: %s',
        ru: 'Адаптер не может правильно обрабатывать данные Zigbee2MQTT. Установите в configuration.yaml: %s',
        pt: 'O adaptador não consegue processar corretamente os dados do Zigbee2MQTT. Defina em configuration.yaml: %s',
        nl: 'De adapter kan de gegevens van Zigbee2MQTT niet goed verwerken. Stel in configuration.yaml in: %s',
        fr: "L'adaptateur ne peut pas traiter correctement les données de Zigbee2MQTT. Définissez dans configuration.yaml : %s",
        it: "L'adattatore non può elaborare correttamente i dati di Zigbee2MQTT. Imposta in configuration.yaml: %s",
        es: 'El adaptador no puede procesar bien los datos de Zigbee2MQTT. Establece en configuration.yaml: %s',
        pl: 'Adapter nie może poprawnie przetwarzać danych Zigbee2MQTT. Ustaw w configuration.yaml: %s',
        uk: 'Адаптер не може правильно обробляти дані Zigbee2MQTT. Встановіть у configuration.yaml: %s',
        'zh-cn': '适配器无法正确处理 Zigbee2MQTT 的数据。请在 configuration.yaml 中设置：%s',
    },
    restartTitle: {
        en: 'Zigbee2MQTT needs a restart',
        de: 'Zigbee2MQTT muss neu gestartet werden',
        ru: 'Zigbee2MQTT нужно перезапустить',
        pt: 'O Zigbee2MQTT tem de ser reiniciado',
        nl: 'Zigbee2MQTT moet opnieuw worden gestart',
        fr: 'Zigbee2MQTT doit être redémarré',
        it: 'Zigbee2MQTT deve essere riavviato',
        es: 'Zigbee2MQTT tiene que reiniciarse',
        pl: 'Zigbee2MQTT wymaga ponownego uruchomienia',
        uk: 'Zigbee2MQTT потрібно перезапустити',
        'zh-cn': 'Zigbee2MQTT 需要重启',
    },
    restart: {
        en: 'Changed settings of Zigbee2MQTT only take effect after a restart of Zigbee2MQTT',
        de: 'Geänderte Einstellungen von Zigbee2MQTT wirken erst nach einem Neustart von Zigbee2MQTT',
        ru: 'Изменённые настройки Zigbee2MQTT вступят в силу только после перезапуска Zigbee2MQTT',
        pt: 'As definições alteradas do Zigbee2MQTT só têm efeito depois de reiniciar o Zigbee2MQTT',
        nl: 'Gewijzigde instellingen van Zigbee2MQTT werken pas na een herstart van Zigbee2MQTT',
        fr: "Les paramètres modifiés de Zigbee2MQTT ne prennent effet qu'après un redémarrage de Zigbee2MQTT",
        it: 'Le impostazioni modificate di Zigbee2MQTT hanno effetto solo dopo un riavvio di Zigbee2MQTT',
        es: 'Los ajustes cambiados de Zigbee2MQTT solo se aplican tras reiniciar Zigbee2MQTT',
        pl: 'Zmienione ustawienia Zigbee2MQTT zadziałają dopiero po ponownym uruchomieniu Zigbee2MQTT',
        uk: 'Змінені налаштування Zigbee2MQTT почнуть діяти лише після перезапуску Zigbee2MQTT',
        'zh-cn': 'Zigbee2MQTT 的设置已更改，重启 Zigbee2MQTT 后才会生效',
    },
    permitJoinTitle: {
        en: 'Pairing open without a time limit',
        de: 'Anlernen ohne Zeitlimit offen',
        ru: 'Сопряжение открыто без ограничения по времени',
        pt: 'Emparelhamento aberto sem limite de tempo',
        nl: 'Koppelen open zonder tijdslimiet',
        fr: 'Appairage ouvert sans limite de temps',
        it: 'Associazione aperta senza limite di tempo',
        es: 'Emparejamiento abierto sin límite de tiempo',
        pl: 'Parowanie otwarte bez limitu czasu',
        uk: 'Сполучення відкрите без обмеження часу',
        'zh-cn': '配对无时间限制地开放',
    },
    permitJoin: {
        en: 'Zigbee2MQTT lets new devices join without a time limit, so any device nearby can join the network. Close the pairing (permit_join: false)',
        de: 'Zigbee2MQTT lässt neue Geräte ohne Zeitlimit beitreten, so kann jedes Gerät in der Nähe ins Netz. Schließe das Anlernen (permit_join: false)',
        ru: 'Zigbee2MQTT пускает новые устройства без ограничения по времени, поэтому к сети может подключиться любое устройство поблизости. Закройте сопряжение (permit_join: false)',
        pt: 'O Zigbee2MQTT deixa entrar novos dispositivos sem limite de tempo, por isso qualquer dispositivo próximo pode entrar na rede. Feche o emparelhamento (permit_join: false)',
        nl: 'Zigbee2MQTT laat nieuwe apparaten zonder tijdslimiet toe, zodat elk apparaat in de buurt het netwerk kan betreden. Sluit het koppelen (permit_join: false)',
        fr: "Zigbee2MQTT accepte de nouveaux appareils sans limite de temps : n'importe quel appareil à proximité peut rejoindre le réseau. Fermez l'appairage (permit_join: false)",
        it: "Zigbee2MQTT accetta nuovi dispositivi senza limite di tempo, quindi qualsiasi dispositivo vicino può entrare nella rete. Chiudi l'associazione (permit_join: false)",
        es: 'Zigbee2MQTT acepta dispositivos nuevos sin límite de tiempo, así que cualquier dispositivo cercano puede unirse a la red. Cierra el emparejamiento (permit_join: false)',
        pl: 'Zigbee2MQTT przyjmuje nowe urządzenia bez limitu czasu, więc każde urządzenie w pobliżu może dołączyć do sieci. Zamknij parowanie (permit_join: false)',
        uk: 'Zigbee2MQTT приймає нові пристрої без обмеження часу, тож будь-який пристрій поблизу може приєднатися до мережі. Закрийте сполучення (permit_join: false)',
        'zh-cn': 'Zigbee2MQTT 无时间限制地接受新设备，附近的任何设备都可以加入网络。请关闭配对（permit_join: false）',
    },
    missingRouterTitle: {
        en: 'Routers missing from the coordinator',
        de: 'Router, die dem Koordinator fehlen',
        ru: 'Маршрутизаторы, которых нет в памяти координатора',
        pt: 'Routers em falta no coordenador',
        nl: 'Routers die in de coördinator ontbreken',
        fr: 'Routeurs absents du coordinateur',
        it: 'Router mancanti nel coordinatore',
        es: 'Routers que faltan en el coordinador',
        pl: 'Routery brakujące w koordynatorze',
        uk: 'Маршрутизатори, яких немає в памʼяті координатора',
        'zh-cn': '协调器中缺失的路由器',
    },
    missingRouter: {
        en: 'The router %s is missing from the memory of the coordinator: devices cannot join or rejoin the network through it. Pair it again',
        de: 'Der Router %s fehlt im Speicher des Koordinators: Geräte können über ihn dem Netz nicht beitreten oder sich neu verbinden. Lerne ihn neu an',
        ru: 'Маршрутизатора %s нет в памяти координатора: через него устройства не могут подключиться или переподключиться к сети. Выполните его сопряжение заново',
        pt: 'O router %s falta na memória do coordenador: os dispositivos não conseguem entrar ou voltar a entrar na rede através dele. Emparelhe-o novamente',
        nl: 'De router %s ontbreekt in het geheugen van de coördinator: apparaten kunnen via hem niet toetreden of opnieuw verbinden. Koppel hem opnieuw',
        fr: 'Le routeur %s manque dans la mémoire du coordinateur : les appareils ne peuvent pas rejoindre ou réintégrer le réseau par lui. Appairez-le à nouveau',
        it: 'Il router %s manca nella memoria del coordinatore: i dispositivi non possono unirsi o riconnettersi alla rete tramite esso. Associalo di nuovo',
        es: 'El router %s falta en la memoria del coordinador: los dispositivos no pueden unirse ni volver a unirse a la red a través de él. Vuelve a emparejarlo',
        pl: 'Routera %s brakuje w pamięci koordynatora: urządzenia nie mogą przez niego dołączyć ani ponownie połączyć się z siecią. Sparuj go ponownie',
        uk: 'Маршрутизатора %s немає в памʼяті координатора: через нього пристрої не можуть приєднатися чи повторно підключитися до мережі. Сполучіть його заново',
        'zh-cn': '协调器的内存中缺少路由器 %s：设备无法通过它加入或重新加入网络。请重新配对',
    },
    unsupportedTitle: {
        en: 'Devices that Zigbee2MQTT does not support',
        de: 'Geräte, die Zigbee2MQTT nicht unterstützt',
        ru: 'Устройства, которые Zigbee2MQTT не поддерживает',
        pt: 'Dispositivos que o Zigbee2MQTT não suporta',
        nl: 'Apparaten die Zigbee2MQTT niet ondersteunt',
        fr: 'Appareils non pris en charge par Zigbee2MQTT',
        it: 'Dispositivi non supportati da Zigbee2MQTT',
        es: 'Dispositivos que Zigbee2MQTT no admite',
        pl: 'Urządzenia nieobsługiwane przez Zigbee2MQTT',
        uk: 'Пристрої, які Zigbee2MQTT не підтримує',
        'zh-cn': 'Zigbee2MQTT 不支持的设备',
    },
    unsupported: {
        en: 'Zigbee2MQTT does not support %s yet: only the functions that Zigbee2MQTT detected by itself are available',
        de: 'Zigbee2MQTT unterstützt %s noch nicht: es gibt nur die Funktionen, die Zigbee2MQTT selbst erkannt hat',
        ru: 'Zigbee2MQTT пока не поддерживает %s: доступны только функции, которые Zigbee2MQTT определил сам',
        pt: 'O Zigbee2MQTT ainda não suporta %s: só estão disponíveis as funções que o Zigbee2MQTT detetou sozinho',
        nl: 'Zigbee2MQTT ondersteunt %s nog niet: alleen de functies die Zigbee2MQTT zelf heeft herkend zijn beschikbaar',
        fr: "Zigbee2MQTT ne prend pas encore en charge %s : seules les fonctions que Zigbee2MQTT a détectées lui-même sont disponibles",
        it: 'Zigbee2MQTT non supporta ancora %s: sono disponibili solo le funzioni che Zigbee2MQTT ha rilevato da solo',
        es: 'Zigbee2MQTT aún no admite %s: solo están disponibles las funciones que Zigbee2MQTT detectó por sí mismo',
        pl: 'Zigbee2MQTT nie obsługuje jeszcze %s: dostępne są tylko funkcje, które Zigbee2MQTT samo rozpoznało',
        uk: 'Zigbee2MQTT поки не підтримує %s: доступні лише функції, які Zigbee2MQTT визначив сам',
        'zh-cn': 'Zigbee2MQTT 尚不支持 %s：只有 Zigbee2MQTT 自行识别出的功能可用',
    },
    interviewTitle: {
        en: 'Devices with an unfinished interview',
        de: 'Geräte mit unvollständigem Interview',
        ru: 'Устройства с незавершённым интервью',
        pt: 'Dispositivos com entrevista incompleta',
        nl: 'Apparaten met een onvoltooid interview',
        fr: "Appareils dont l'interview est incomplète",
        it: 'Dispositivi con intervista incompleta',
        es: 'Dispositivos con la entrevista sin terminar',
        pl: 'Urządzenia z niedokończonym wywiadem',
        uk: 'Пристрої з незавершеним інтервʼю',
        'zh-cn': '询问未完成的设备',
    },
    interview: {
        en: 'Zigbee2MQTT did not finish the interview of %s: some functions may be missing. Interview it again in Zigbee2MQTT',
        de: 'Zigbee2MQTT hat das Interview von %s nicht abgeschlossen: einige Funktionen können fehlen. Starte das Interview in Zigbee2MQTT erneut',
        ru: 'Zigbee2MQTT не завершил интервью %s: некоторых функций может не быть. Запустите интервью в Zigbee2MQTT заново',
        pt: 'O Zigbee2MQTT não terminou a entrevista de %s: algumas funções podem faltar. Repita a entrevista no Zigbee2MQTT',
        nl: 'Zigbee2MQTT heeft het interview van %s niet afgerond: sommige functies kunnen ontbreken. Start het interview opnieuw in Zigbee2MQTT',
        fr: "Zigbee2MQTT n'a pas terminé l'interview de %s : certaines fonctions peuvent manquer. Relancez l'interview dans Zigbee2MQTT",
        it: "Zigbee2MQTT non ha completato l'intervista di %s: alcune funzioni potrebbero mancare. Ripeti l'intervista in Zigbee2MQTT",
        es: 'Zigbee2MQTT no terminó la entrevista de %s: pueden faltar algunas funciones. Repite la entrevista en Zigbee2MQTT',
        pl: 'Zigbee2MQTT nie dokończyło wywiadu z %s: może brakować niektórych funkcji. Powtórz wywiad w Zigbee2MQTT',
        uk: 'Zigbee2MQTT не завершив інтервʼю %s: деяких функцій може не бути. Повторіть інтервʼю в Zigbee2MQTT',
        'zh-cn': 'Zigbee2MQTT 未完成对 %s 的询问：可能缺少部分功能。请在 Zigbee2MQTT 中重新询问',
    },
};

/**
 * Setzt einen Wert in die Texte aller Sprachen ein.
 *
 * @param {Record<string, string>} texts Texte mit "%s"
 * @param {string} value                 Der Wert
 * @returns {Record<string, string>} Die Texte mit dem Wert
 */
function fill(texts, value) {
    /** @type {Record<string, string>} */
    const result = {};
    for (const [lang, text] of Object.entries(texts)) {
        result[lang] = text.replace('%s', () => value);
    }
    return result;
}

/**
 * Die Meldungen des Adapters für den Systemzustand von admin, Fehler zuerst.
 *
 * @param {object}  input                      Was der Adapter weiß
 * @param {string}  input.namespace            Die Instanz, z.B. "zigbee2mqtt.0"
 * @param {object}  [input.bridgeInfo]         Der letzte bridge/info-Payload
 * @param {boolean} [input.permitJoinEndless]  Anlernen offen ohne Ende (Zigbee2MQTT 1.x mit permit_join: true)
 * @param {Array<{ieee_address: string, friendly_name?: string}>} [input.missingRouters] Ergebnis des Coordinator-Checks
 * @param {Array<object>} [input.devices]      Der deviceCache
 * @returns {Array<object>} Die Meldungen, höchstens 20
 */
function healthFindings(input) {
    const findings = [];
    // der Tab von Zigbee2MQTT in admin, z.B. #tab-zigbee2mqtt-0
    const z2mTab = `#tab-${input.namespace.replace('.', '-')}`;
    const bridgeInfo = input.bridgeInfo;

    if (bridgeInfo) {
        const problems = configProblems(bridgeInfo.config, bridgeInfo.version);
        if (problems.length) {
            findings.push({
                check: 'z2mConfigIncompatible',
                severity: 'error',
                lens: 'config',
                title: TEXTS.configTitle,
                message: fill(TEXTS.config, problems.join(', ')),
                link: FAQ_CONFIG,
            });
        }
        if (bridgeInfo.restart_required === true) {
            findings.push({
                check: 'restartRequired',
                severity: 'warning',
                lens: 'running',
                title: TEXTS.restartTitle,
                message: TEXTS.restart,
                link: z2mTab,
            });
        }
    }

    if (input.permitJoinEndless) {
        findings.push({
            check: 'permitJoinOpen',
            severity: 'warning',
            lens: 'security',
            title: TEXTS.permitJoinTitle,
            message: TEXTS.permitJoin,
            link: z2mTab,
        });
    }

    for (const router of Array.isArray(input.missingRouters) ? input.missingRouters : []) {
        if (!router || !router.ieee_address) {
            continue;
        }
        findings.push({
            check: 'missingRouters',
            severity: 'warning',
            lens: 'devices',
            subject: `${input.namespace}.${router.ieee_address}`,
            title: TEXTS.missingRouterTitle,
            message: fill(TEXTS.missingRouter, router.friendly_name || router.ieee_address),
            link: Z2M_COORDINATOR_CHECK,
        });
    }

    for (const device of Array.isArray(input.devices) ? input.devices : []) {
        // abgeschaltete Geräte hat der Benutzer bewusst stillgelegt
        if (!device || !device.ieee_address || device.disabled === true) {
            continue;
        }
        const subject = `${input.namespace}.${device.ieee_address}`;
        const name = device.id || device.ieee_address;
        if (device.interviewCompleted === false) {
            findings.push({
                check: 'interviewIncomplete',
                severity: 'info',
                lens: 'devices',
                subject,
                title: TEXTS.interviewTitle,
                message: fill(TEXTS.interview, name),
                link: z2mTab,
            });
        } else if (device.supported === false) {
            findings.push({
                check: 'unsupportedDevice',
                severity: 'info',
                lens: 'devices',
                subject,
                title: TEXTS.unsupportedTitle,
                message: fill(TEXTS.unsupported, name),
                link: Z2M_NEW_DEVICES,
            });
        }
    }

    // die Reihenfolge oben ist schon Fehler, Warnungen, Hinweise
    return findings.slice(0, MAX_FINDINGS);
}

module.exports = {
    healthFindings,
};
