// -----------------------------------------------------------------------------
// Texts the integration sends to Gladys outside the widget (src/widgets.js):
// connection status, the "Search" report and the errors a user sees. Four
// languages, the four of the Gladys interface; German says "du", Spanish
// "usted". test/i18n.test.js checks every table.
// -----------------------------------------------------------------------------

export const INIT_FAILED = {
  en: 'Initialization failed, check the integration logs.',
  fr: "L'initialisation a échoué, consultez les logs de l'intégration.",
  de: 'Initialisierung fehlgeschlagen, sieh dir die Protokolle der Integration an.',
  es: 'La inicialización ha fallado, consulte los registros de la integración.',
};

// Shown by Gladys under the integration name when it is not connected.
export const CONNECTION_TEXT = {
  noDevice: {
    en: 'No air conditioner yet: enter the IP addresses of the AEH-W4A1 modules, or search the network.',
    fr: 'Aucun climatiseur : saisissez les adresses IP des modules AEH-W4A1, ou lancez une recherche sur le réseau.',
    de: 'Noch kein Klimagerät: Gib die IP-Adressen der AEH-W4A1-Module ein oder durchsuche das Netzwerk.',
    es: 'Aún no hay aire acondicionado: introduzca las direcciones IP de los módulos AEH-W4A1 o busque en la red.',
  },
  noAnswer: {
    en: 'No AEH-W4A1 module answers.',
    fr: 'Aucun module AEH-W4A1 ne répond.',
    de: 'Kein AEH-W4A1-Modul antwortet.',
    es: 'Ningún módulo AEH-W4A1 responde.',
  },
};

// Errors of a command, shown by Gladys (scene, widget, device box).
export const ERROR_TEXT = {
  unreachable: {
    en: 'The air conditioner does not answer. Check that it is powered and on the Wi-Fi.',
    fr: 'Le climatiseur ne répond pas. Vérifiez qu’il est alimenté et connecté au Wi-Fi.',
    de: 'Das Klimagerät antwortet nicht. Prüfe, ob es Strom hat und im WLAN ist.',
    es: 'El aire acondicionado no responde. Compruebe que está encendido y conectado al wifi.',
  },
  unknown: {
    en: 'This air conditioner is not known: check its address in the integration settings.',
    fr: 'Ce climatiseur est inconnu : vérifiez son adresse dans la configuration de l’intégration.',
    de: 'Dieses Klimagerät ist unbekannt: Prüfe seine Adresse in den Einstellungen der Integration.',
    es: 'Este aire acondicionado es desconocido: compruebe su dirección en la configuración de la integración.',
  },
  off: {
    en: 'The air conditioner is off: turn it on before changing this setting.',
    fr: 'Le climatiseur est éteint : allumez-le avant de changer ce réglage.',
    de: 'Das Klimagerät ist aus: Schalte es ein, bevor du diese Einstellung änderst.',
    es: 'El aire acondicionado está apagado: enciéndalo antes de cambiar este ajuste.',
  },
  fanMode: {
    en: 'The fan speed can only be chosen in Cooling or Fan mode (Auto: Cooling only). Turbo works in every mode.',
    fr: 'La vitesse de ventilation se choisit seulement en mode Froid ou Ventilation (Auto : Froid seulement). Turbo marche dans tous les modes.',
    de: 'Die Lüftergeschwindigkeit lässt sich nur im Modus Kühlen oder Lüften wählen (Auto: nur Kühlen). Turbo geht in jedem Modus.',
    es: 'La velocidad del ventilador solo se elige en modo Frío o Ventilación (Auto: solo Frío). Turbo funciona en todos los modos.',
  },
};

/** "The air conditioner does not answer…" in the configured language. */
export const errorText = (key, language) => ERROR_TEXT[key][language] ?? ERROR_TEXT[key].en;

/** An error whose message Gladys shows: the text in the configured language. */
export class UserError extends Error {
  constructor(key, language, options) {
    super(errorText(key, language), options);
    this.name = 'UserError';
    this.key = key;
  }
}

const MAX_LISTED = 8;

// The pieces of the "Search" report, one table per language.
export const SEARCH_TEXT = {
  en: {
    none: 'No AEH-W4A1 module answers.',
    count: (total, reachable) => `${total} air conditioner(s), ${reachable} answering:`,
    unreachable: 'not answering',
    scanned: (network, found) => `${network} searched: ${found} module(s) found.`,
    noNetwork:
      'Nothing to search: enter the network to search (e.g. 192.168.1.0/24) or the address of a module.',
    badNetwork: (text) =>
      `"${text}" is not a network Gladys can search: write it like 192.168.1.0/24 (/22 to /30).`,
    ignored: (list) => `Ignored addresses: ${list}.`,
  },
  fr: {
    none: 'Aucun module AEH-W4A1 ne répond.',
    count: (total, reachable) => `${total} climatiseur(s), ${reachable} répondent :`,
    unreachable: 'ne répond pas',
    scanned: (network, found) => `${network} parcouru : ${found} module(s) trouvé(s).`,
    noNetwork:
      "Rien à parcourir : saisissez le réseau à parcourir (ex. 192.168.1.0/24) ou l'adresse d'un module.",
    badNetwork: (text) =>
      `« ${text} » n'est pas un réseau que Gladys peut parcourir : écrivez-le comme 192.168.1.0/24 (/22 à /30).`,
    ignored: (list) => `Adresses ignorées : ${list}.`,
  },
  de: {
    none: 'Kein AEH-W4A1-Modul antwortet.',
    count: (total, reachable) => `${total} Klimagerät(e), davon ${reachable} erreichbar:`,
    unreachable: 'antwortet nicht',
    scanned: (network, found) => `${network} durchsucht: ${found} Modul(e) gefunden.`,
    noNetwork:
      'Nichts zu durchsuchen: Gib das zu durchsuchende Netzwerk (z. B. 192.168.1.0/24) oder die Adresse eines Moduls ein.',
    badNetwork: (text) =>
      `„${text}“ ist kein Netzwerk, das Gladys durchsuchen kann: Schreibe es wie 192.168.1.0/24 (/22 bis /30).`,
    ignored: (list) => `Ignorierte Adressen: ${list}.`,
  },
  es: {
    none: 'Ningún módulo AEH-W4A1 responde.',
    count: (total, reachable) => `${total} aire(s) acondicionado(s), ${reachable} responden:`,
    unreachable: 'no responde',
    scanned: (network, found) => `${network} explorada: ${found} módulo(s) encontrado(s).`,
    noNetwork:
      'Nada que explorar: introduzca la red que desea explorar (p. ej. 192.168.1.0/24) o la dirección de un módulo.',
    badNetwork: (text) =>
      `«${text}» no es una red que Gladys pueda explorar: escríbala como 192.168.1.0/24 (/22 a /30).`,
    ignored: (list) => `Direcciones ignoradas: ${list}.`,
  },
};

/** One SEARCH_TEXT entry in every language (`args` for the functions). */
export function searchText(key, ...args) {
  return Object.fromEntries(
    Object.entries(SEARCH_TEXT).map(([language, text]) => [
      language,
      typeof text[key] === 'function' ? text[key](...args) : text[key],
    ]),
  );
}

/** The report shown under the "Search" button, in every language. */
export function searchMessage(summary) {
  return Object.fromEntries(
    Object.entries(SEARCH_TEXT).map(([language, text]) => [language, searchReport(summary, text)]),
  );
}

function searchReport({ devices, scans, invalidHosts }, text) {
  const lines = scans.map(({ network, found }) => text.scanned(network, found));
  const reachable = devices.filter((device) => device.reachable).length;
  if (reachable === 0) {
    lines.push(text.none);
  }
  if (devices.length > 0) {
    lines.push(text.count(devices.length, reachable));
    // The first ones: the message stays readable under the button.
    const list = devices
      .slice(0, MAX_LISTED)
      .map(({ name, host, reachable: up }) =>
        name === host || name.endsWith(` ${host}`)
          ? `${name}${up ? '' : ` (${text.unreachable})`}`
          : `${name} (${host}${up ? '' : `, ${text.unreachable}`})`,
      );
    lines.push(`${list.join(', ')}${devices.length > MAX_LISTED ? '…' : '.'}`);
  }
  if (invalidHosts.length > 0) {
    lines.push(text.ignored(invalidHosts.slice(0, 3).join(', ')));
  }
  return lines.join(' ');
}
