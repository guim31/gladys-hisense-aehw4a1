// -----------------------------------------------------------------------------
// The hub: knows the modules (configured addresses, network search, devices
// already in Gladys), reads them at the configured pace, publishes their
// devices and states to Gladys, runs the commands and fires the scene trigger.
//
// Polling only: a module never pushes its changes (remote control, app). The
// core cannot be trusted to poll either (GladysAssistant/Gladys#3198: a device
// created without `should_poll` is never polled, and keeps it), so the hub
// reads the units the user added by its own timer, every 30 s by default. The
// core's onPoll stays as a fallback and is skipped while the timer runs.
// -----------------------------------------------------------------------------

import { GladysApiError, createLogger } from '@gladysassistant/integration-sdk';
import {
  AC_FAN_SPEED,
  AC_MODE,
  DEVICE_TYPE,
  FAN_COMMANDS,
  FEATURE_KEYS,
  MODE_COMMANDS,
  MODE_EFFECTS,
  MODE_WORDS,
  buildDevice,
  deviceIds,
  deviceName,
  deviceValues,
  featureSpecs,
  gladysFanSpeed,
  gladysMode,
  indoorCelsius,
  platformId,
  targetCelsius,
  targetCommand,
} from './devices.js';
import { SCAN_CONCURRENCY, expandNetwork, mapLimit, networksOf } from './discovery.js';
import { ProblemLog } from './problems.js';
import { CONNECTION_TEXT, UserError, searchText } from './texts.js';

const logger = createLogger({ name: 'hisense-hub' });

export const WIDGET_KEY = 'overview';
export const TRIGGER = 'changed_outside_gladys';
// What changed, for the trigger `change` filter.
export const CHANGES = {
  TURNED_ON: 'turned_on',
  TURNED_OFF: 'turned_off',
  SETTINGS: 'settings',
};

export const HUB_TIMINGS = {
  // Polls in a row without answer before a unit is "unreachable".
  unreachableAfter: 2,
  // An unchanged value is published again at least this often, so Gladys
  // never shows "no recent value" (it does after 48 h).
  heartbeatMs: 6 * 60 * 60_000,
};

// The timer skips a unit read less than half a period ago (by the core's
// onPoll); onPoll skips one read less than 90 % of a period ago.
const TIMER_MIN_GAP = 0.5;
const ONPOLL_MIN_GAP = 0.9;
const POLL_CONCURRENCY = 8;
// Addresses that never answered are tried again every this many timer cycles.
const UNSEEN_EVERY = 5;
// How long a change a Gladys command asked for is not taken for an outside one.
const OWN_CHANGE_PERIODS = 2;
// Changes of these features change what the widget shows.
const WIDGET_KEYS = [
  FEATURE_KEYS.POWER,
  FEATURE_KEYS.MODE,
  FEATURE_KEYS.TARGET,
  FEATURE_KEYS.INDOOR,
];

/** A failure the "Search" action reports in red, with its multi-language text. */
export class SearchFailure extends Error {
  constructor(text) {
    super(text.en);
    this.text = text;
  }
}

/**
 * Gladys refused a call or did not answer (restart, network, rate limit): a
 * passing condition, unlike a bug in the integration.
 */
const isGladysFailure = (err) =>
  err instanceof GladysApiError ||
  err?.name === 'TimeoutError' ||
  err?.name === 'AbortError' ||
  (err instanceof TypeError && err.message === 'fetch failed');

/** "fetch failed (ECONNREFUSED)": the low-level code Node hides in `cause`. */
const describe = (err) => {
  const code = err?.cause?.code;
  return code && !err.message.includes(code) ? `${err.message} (${code})` : err.message;
};

/** The status fields a list of commands sets (power, mode, setpoint). */
function commandEffects(commands) {
  const fields = {};
  for (const command of commands) {
    if (command === 'on' || command === 'off') {
      fields.power = command === 'on' ? 1 : 0;
    } else if (typeof command === 'object') {
      fields.target = command.target;
      fields.modeDefault = false;
    } else if (MODE_EFFECTS[command]) {
      Object.assign(fields, MODE_EFFECTS[command]);
    }
  }
  return fields;
}

const isGiven = (value) => value !== undefined && value !== null && String(value).trim() !== '';

export class Hub {
  /**
   * @param {object} options
   * @param {object} options.gladys GladysIntegration (or the SDK's fake)
   * @param {object} options.store persistence (src/store.js)
   * @param {object} options.client Aehw4a1Client
   * @param {boolean} [options.timers] periodic timers (off in tests)
   * @param {object} [options.timings] HUB_TIMINGS overrides
   * @param {() => number} [options.now]
   */
  constructor({ gladys, store, client, timers = true, timings, now = () => Date.now() }) {
    this.gladys = gladys;
    this.store = store;
    this.client = client;
    this.timersEnabled = timers;
    this.timings = { ...HUB_TIMINGS, ...timings };
    this.now = now;
    this.config = null;
    /** @type {Map<string, object>} known modules, by IP address */
    this.records = new Map();
    /** @type {Record<string, string>} modules found by a search: address → version */
    this.found = {};
    this.pending = new Set();
    this.pollTimer = null;
    this.polling = null;
    this.stopped = false;
    this.problems = new ProblemLog(logger);
  }

  // --- Lifecycle -------------------------------------------------------------

  async start(config) {
    this.config = config;
    const data = await this.store.load();
    if (data.found && typeof data.found === 'object') {
      this.found = Object.fromEntries(
        Object.entries(data.found).filter(([host]) => typeof host === 'string'),
      );
    }
    this.syncRecords();
    logger.info(`${this.records.size} AEH-W4A1 module(s) known`);
    await this.refreshMany([...this.records.values()]);
    await this.publishEverything();
    this.startTimers();
  }

  /** Gladys restarted: send again what it may have lost. */
  async resync(config) {
    this.config = config;
    this.syncRecords();
    for (const record of this.records.values()) {
      record.published = {};
      this.gladys.forgetPublishedStates(deviceIds(this.gladys, record.host).device);
    }
    await this.publishEverything();
    await this.publishAllStates();
    // Also when the first start failed half-way.
    this.startTimers();
  }

  async reconfigure(config) {
    const added = config.hosts.filter((host) => !this.records.has(host));
    this.config = config;
    this.syncRecords();
    await this.refreshMany(added.map((host) => this.records.get(host)).filter(Boolean));
    await this.publishEverything();
    this.startTimers();
  }

  startTimers() {
    if (!this.timersEnabled || this.stopped) {
      return;
    }
    clearInterval(this.pollTimer);
    this.pollTimer = setInterval(() => this.track(this.pollAll()), this.config.pollSeconds * 1000);
  }

  async stop() {
    this.stopped = true;
    clearInterval(this.pollTimer);
    await this.idle();
    await this.store.flush();
  }

  /** Keep track of background work, so the tests (and stop) can wait for it. */
  track(promise) {
    const tracked = Promise.resolve(promise)
      .catch((err) => this.backgroundFailed(err))
      .finally(() => this.pending.delete(tracked));
    this.pending.add(tracked);
    return tracked;
  }

  backgroundFailed(err) {
    if (isGladysFailure(err)) {
      this.problems.fail('gladys', `Gladys does not take the Hisense updates: ${describe(err)}`);
    } else {
      this.problems.fail(`bug:${err?.message}`, 'Background task failed', 'error', err);
    }
  }

  gladysRecovered() {
    this.problems.recover('gladys', 'Gladys takes the Hisense updates again');
  }

  async idle() {
    while (this.pending.size > 0) {
      await Promise.all([...this.pending]);
    }
  }

  // --- Known modules -----------------------------------------------------------

  /** Addresses of the devices of this integration already in Gladys. */
  createdHosts() {
    const prefix = deviceIds(this.gladys, '').device;
    return (this.gladys.devices ?? [])
      .map((device) => device.external_id)
      .filter((id) => typeof id === 'string' && id.startsWith(prefix))
      .map((id) => id.slice(prefix.length).replaceAll('-', '.'));
  }

  /** Configured addresses, search results and created devices: one record each. */
  syncRecords() {
    const wanted = new Set([
      ...this.config.hosts,
      ...Object.keys(this.found),
      ...this.createdHosts(),
    ]);
    for (const host of wanted) {
      if (!this.records.has(host)) {
        this.records.set(host, {
          host,
          version: this.found[host] ?? null,
          status: null,
          reachable: null,
          seen: false,
          failures: 0,
          published: {},
          lastReadAt: null,
          lastCoreReadAt: null,
          commandSeq: 0,
        });
      }
    }
    for (const host of this.records.keys()) {
      if (!wanted.has(host)) {
        this.records.delete(host);
      }
    }
  }

  save() {
    return this.store.save({ found: this.found });
  }

  // --- Network search ------------------------------------------------------------

  /**
   * Ask `AT+XMV` to every address of the network given, or of the /24 of the
   * known modules. Resolves with the networks searched and what each gave.
   * @param {string} [networkText] the action field
   */
  async search(networkText) {
    let networks;
    if (isGiven(networkText)) {
      const network = expandNetwork(networkText);
      if (network === null) {
        throw new SearchFailure(searchText('badNetwork', String(networkText).trim().slice(0, 40)));
      }
      networks = [network];
    } else {
      const known = [...new Set([...this.config.hosts, ...this.records.keys()])];
      networks = networksOf(known).map((text) => expandNetwork(text));
    }
    if (networks.length === 0) {
      throw new SearchFailure(searchText('noNetwork'));
    }
    const scans = [];
    for (const { network, hosts } of networks.slice(0, 4)) {
      const results = await mapLimit(hosts, SCAN_CONCURRENCY, (host) => this.client.probe(host));
      const found = hosts.filter((host, index) => results[index].value);
      hosts.forEach((host, index) => {
        if (results[index].value) {
          this.found[host] = results[index].value;
        }
      });
      logger.debug(`${network}: ${found.length} module(s) answer AT+XMV`);
      scans.push({ network, found: found.length });
    }
    await this.save();
    this.syncRecords();
    for (const record of this.records.values()) {
      if (this.found[record.host]) {
        record.version = this.found[record.host];
      }
    }
    await this.refreshMany([...this.records.values()]);
    await this.publishEverything();
    return scans;
  }

  // --- Devices ---------------------------------------------------------------

  /** Devices, transports and connection status, after a change of the modules known. */
  async publishEverything() {
    await this.publishDevices();
    await this.publishTransports();
    await this.publishConnectionStatus();
    this.requestWidgetRefresh();
    this.gladysRecovered();
  }

  /** The modules worth showing in the Discovery tab: answered once, or added. */
  visibleRecords() {
    return [...this.records.values()].filter((record) => record.seen || this.isCreated(record));
  }

  async publishDevices() {
    const devices = this.visibleRecords().map((record) =>
      buildDevice(this.gladys, record, this.config.language),
    );
    await this.gladys.publishDiscoveredDevices(devices);
  }

  /** The record behind a Gladys device external id, or null. */
  resolveDevice(externalId) {
    if (typeof externalId !== 'string') {
      return null;
    }
    const prefix = deviceIds(this.gladys, '').device;
    if (!externalId.startsWith(prefix)) {
      return null;
    }
    const id = externalId.slice(prefix.length);
    return [...this.records.values()].find((record) => platformId(record.host) === id) ?? null;
  }

  createdDevice(record) {
    const id = deviceIds(this.gladys, record.host).device;
    return (this.gladys.devices ?? []).find((device) => device.external_id === id) ?? null;
  }

  isCreated(record) {
    return this.createdDevice(record) !== null;
  }

  /** The units the user added to Gladys. */
  createdRecords() {
    return [...this.records.values()].filter((record) => this.isCreated(record));
  }

  require(externalId) {
    const record = this.resolveDevice(externalId);
    if (!record) {
      throw new UserError('unknown', this.config?.language);
    }
    return record;
  }

  label(record) {
    return this.createdDevice(record)?.name ?? deviceName(record.host);
  }

  // --- States ----------------------------------------------------------------

  /**
   * Publish what changed for one unit, if the user created it, and every
   * value again after the heartbeat delay. Resolves with the keys that changed.
   */
  async publishStates(record) {
    if (!record.status || !this.isCreated(record)) {
      return [];
    }
    const ids = deviceIds(this.gladys, record.host);
    const values = deviceValues(record.status);
    const states = [];
    const changed = [];
    for (const spec of featureSpecs(this.config.language)) {
      const value = values[spec.key];
      if (value === undefined) {
        continue;
      }
      states.push({ device_feature_external_id: ids.feature(spec.key), state: value });
      if (record.published[spec.key] !== value) {
        changed.push(spec.key);
      }
    }
    await this.gladys.publishChangedStates(states, { heartbeat: this.timings.heartbeatMs });
    for (const key of changed) {
      record.published[key] = values[key];
    }
    return changed;
  }

  async publishAllStates() {
    for (const record of this.records.values()) {
      try {
        await this.publishStates(record);
      } catch (err) {
        this.backgroundFailed(err);
      }
    }
  }

  /** The user added a device: send its states and badge again, nudge the widget. */
  async onDeviceCreated(device) {
    const record = this.resolveDevice(device?.external_id);
    if (!record) {
      return;
    }
    record.published = {};
    this.gladys.forgetPublishedStates(device.external_id);
    await this.publishStates(record);
    await this.publishTransports([record]);
    this.requestWidgetRefresh();
  }

  async publishTransports(records = [...this.records.values()]) {
    const entries = records
      .filter((record) => this.isCreated(record))
      .map((record) => ({
        external_id: deviceIds(this.gladys, record.host).device,
        transport: record.reachable === true ? 'local' : 'unreachable',
      }));
    for (let at = 0; at < entries.length; at += 100) {
      await this.gladys.publishTransports(entries.slice(at, at + 100));
    }
  }

  async publishConnectionStatus() {
    const records = [...this.records.values()];
    if (records.length === 0) {
      await this.gladys.setConnectionStatus(false, CONNECTION_TEXT.noDevice);
    } else if (!records.some((record) => record.reachable === true)) {
      await this.gladys.setConnectionStatus(false, CONNECTION_TEXT.noAnswer);
    } else {
      await this.gladys.setConnectionStatus(true);
    }
  }

  requestWidgetRefresh() {
    this.gladys.requestWidgetRefresh(WIDGET_KEY);
  }

  // --- Polling -----------------------------------------------------------------

  /** Read some units, in parallel (at most a few at a time). */
  async refreshMany(records) {
    const results = await mapLimit(records, POLL_CONCURRENCY, (record) => this.refresh(record));
    results
      .filter((result) => result.error)
      .forEach((result) => this.backgroundFailed(result.error));
  }

  /**
   * Read every unit the user added (the timer's job), and every few cycles
   * the addresses that never answered yet (a unit powered on later).
   */
  pollAll() {
    this.pollCycle = (this.pollCycle ?? 0) + 1;
    const records = this.createdRecords();
    if (this.pollCycle % UNSEEN_EVERY === 0) {
      records.push(...[...this.records.values()].filter((r) => !r.seen && !this.isCreated(r)));
    }
    this.polling ??= mapLimit(records, POLL_CONCURRENCY, (record) =>
      // Skipped only when the core's poll read the unit just before.
      this.refresh(record, { since: record.lastCoreReadAt, minGap: TIMER_MIN_GAP }),
    )
      .then((results) => {
        const errors = results.filter((result) => result.error).map((result) => result.error);
        errors.forEach((err) => this.backgroundFailed(err));
        if (errors.length === 0) {
          this.gladysRecovered();
        }
      })
      .finally(() => {
        this.polling = null;
      });
    return this.polling;
  }

  /** The core's poll: a fallback, skipped while the timer reads the unit. */
  async onPoll(device) {
    const record = this.resolveDevice(device?.external_id);
    if (!record) {
      return;
    }
    // One attempt: the core waits for the ack only a few seconds.
    const read = await this.refresh(record, {
      since: record.lastReadAt,
      minGap: ONPOLL_MIN_GAP,
      attempts: 1,
    });
    if (read) {
      record.lastCoreReadAt = record.lastReadAt;
    }
  }

  /**
   * Read one unit and publish what changed. Skipped (resolves false) when
   * `since` is less than `minGap` polling periods ago.
   */
  async refresh(record, { since = null, minGap = 0, attempts } = {}) {
    const periodMs = this.config.pollSeconds * 1000;
    if (typeof since === 'number' && this.now() - since < periodMs * minGap) {
      return false;
    }
    record.lastReadAt = this.now();
    const seq = record.commandSeq;
    let status;
    try {
      status = await this.client.status(record.host, { attempts });
    } catch (err) {
      if (err.kind === 'bad-answer') {
        this.problems.fail(
          `read:${record.host}`,
          `Cannot read ${this.label(record)}: ${err.message}`,
        );
      }
      await this.failed(record, err);
      return true;
    }
    this.problems.recover(`read:${record.host}`, `${this.label(record)} reads again`);
    if (seq !== record.commandSeq) {
      // A Gladys command ran meanwhile: this reading may predate it.
      return true;
    }
    await this.applyReading(record, status);
    return true;
  }

  /**
   * A fresh status: publish what changed, follow the reachability, fire the
   * trigger when the unit was changed outside Gladys.
   */
  async applyReading(record, status, { own = false } = {}) {
    const before = record.status;
    record.status = status;
    record.lastStatusAt = this.now();
    record.failures = 0;
    const mode = gladysMode(status);
    if (
      status.power &&
      (mode === AC_MODE.COOLING || mode === AC_MODE.HEATING) &&
      targetCelsius(status) !== null &&
      !this.isOwnDefault(record, status)
    ) {
      // The setpoint the user keeps for cooling and heating, restored after
      // a mode command (which carries its own default).
      record.comfortTarget = targetCelsius(status);
    }
    this.problems.recover(`lost:${record.host}`);
    if (!record.seen) {
      record.seen = true;
      if (before === null && !this.isCreated(record)) {
        // A new module answered: offer it in the Discovery tab.
        await this.probeVersion(record);
        await this.publishDevices();
      }
    }
    if (record.reachable !== true) {
      const wasLost = record.reachable === false;
      record.reachable = true;
      logger.info(
        `${this.label(record)} ${wasLost ? 'answers again' : 'answers'} at ${record.host}`,
      );
      await this.publishTransports([record]);
      await this.publishConnectionStatus();
      this.requestWidgetRefresh();
    }
    if (!own && before) {
      this.detectOutsideChange(record, before, status);
    }
    const changed = await this.publishStates(record);
    if (changed.some((key) => WIDGET_KEYS.includes(key))) {
      this.requestWidgetRefresh();
    }
  }

  /** The module's version (`AT+XMV`), once: shown in the device params. */
  async probeVersion(record) {
    if (record.version) {
      return;
    }
    try {
      record.version = await this.client.probe(record.host);
    } catch (err) {
      logger.debug(`No version from ${record.host}: ${err.message}`);
    }
  }

  /**
   * What a Gladys command asked for, remembered a couple of poll periods: a
   * unit that applies it late, or a read-back that failed, must not make the
   * next poll take it for a change made with the remote.
   */
  expect(record, commands) {
    const fields =
      record.expected && this.now() < record.expected.until ? record.expected.fields : {};
    const asked = commandEffects(commands);
    Object.assign(fields, asked);
    record.expected = {
      fields,
      until: this.now() + OWN_CHANGE_PERIODS * this.config.pollSeconds * 1000,
    };
    return asked;
  }

  /** Whether `value` of `field` is what a recent Gladys command asked for. */
  isExpected(record, field, value) {
    const expected = record.expected;
    return Boolean(expected && this.now() < expected.until && expected.fields[field] === value);
  }

  /** The default setpoint of a mode command Gladys just sent, not the user's. */
  isOwnDefault(record, status) {
    const expected = record.expected;
    return Boolean(
      expected &&
      this.now() < expected.until &&
      expected.fields.modeDefault === true &&
      expected.fields.target === status.target,
    );
  }

  /** Fire the trigger when power, mode or setpoint moved without Gladys. */
  detectOutsideChange(record, before, after) {
    const moved = (field) =>
      before[field] !== after[field] && !this.isExpected(record, field, after[field]);
    let change = null;
    if (moved('power')) {
      change = after.power ? CHANGES.TURNED_ON : CHANGES.TURNED_OFF;
    } else if (before.power === after.power && after.power && (moved('mode') || moved('target'))) {
      change = CHANGES.SETTINGS;
    }
    if (change === null || !this.isCreated(record)) {
      return;
    }
    const mode = gladysMode(after);
    this.track(
      this.gladys.publishSceneEvent(TRIGGER, {
        device: deviceIds(this.gladys, record.host).device,
        change,
        power: after.power ? 'on' : 'off',
        mode: mode === null ? null : MODE_WORDS[mode],
        target_temperature: targetCelsius(after),
        indoor_temperature: indoorCelsius(after),
      }),
    );
  }

  /**
   * A read without answer. After a few in a row the unit is unreachable (power
   * cut, Wi-Fi lost, new address): its last states stay, its badge says so.
   */
  async failed(record, err) {
    if (this.stopped) {
      return;
    }
    logger.debug(`${record.host}: ${err?.message}`);
    record.failures += 1;
    if (record.failures < this.timings.unreachableAfter && record.reachable !== null) {
      return;
    }
    if (record.reachable !== false) {
      const wasReachable = record.reachable === true;
      record.reachable = false;
      if (wasReachable) {
        logger.info(`${this.label(record)} no longer answers at ${record.host}`);
      } else {
        this.problems.fail(`lost:${record.host}`, `No AEH-W4A1 module answers at ${record.host}`);
      }
      await this.publishTransports([record]);
      await this.publishConnectionStatus();
      this.requestWidgetRefresh();
    }
  }

  // --- Commands ----------------------------------------------------------------

  /**
   * Send commands one after the other, then read the unit back and publish
   * what it applied.
   * @param {object} record
   * @param {Array<string | object>} commands for client.command()
   */
  async send(record, commands) {
    record.commandSeq += 1;
    const asked = this.expect(record, commands);
    try {
      // One queued task: another command cannot slip in between.
      await this.client.commands(record.host, commands);
    } catch (err) {
      if (err.kind) {
        await this.failed(record, err);
        throw new UserError('unreachable', this.config.language, { cause: err });
      }
      throw err;
    }
    record.commandSeq += 1;
    try {
      const status = await this.client.status(record.host);
      await this.applyReading(record, status, { own: true });
      return status;
    } catch (err) {
      // The command went through: assume it applied; the next poll checks.
      logger.debug(`${record.host}: no status after the command (${err.message})`);
      if (record.status) {
        // Only what these commands asked: older expectations may be stale.
        const { modeDefault: _modeDefault, ...fields } = asked;
        record.status = { ...record.status, ...fields };
      }
      return record.status;
    }
  }

  /** A fresh status before a command that depends on it. */
  async current(record) {
    if (record.status && record.lastStatusAt && this.now() - record.lastStatusAt < 5000) {
      return record.status;
    }
    try {
      const status = await this.client.status(record.host);
      record.lastReadAt = this.now();
      // A plain read: a change made with the remote since the last poll still fires the trigger.
      await this.applyReading(record, status);
      return status;
    } catch (err) {
      await this.failed(record, err);
      throw new UserError('unreachable', this.config.language, { cause: err });
    }
  }

  /** A Gladys command on a feature of one of the devices. */
  async setValue(device, feature, value) {
    const record = this.require(device?.external_id);
    const prefix = `${device.external_id}:`;
    const key = feature?.external_id?.startsWith(prefix)
      ? feature.external_id.slice(prefix.length)
      : null;
    const number = Number(value);
    if (!Number.isFinite(number)) {
      throw new Error(`Invalid value "${value}" for ${key}`);
    }
    logger.info(`${this.label(record)}: ${key} set to ${value}`);
    switch (key) {
      case FEATURE_KEYS.POWER:
        await this.send(record, [number ? 'on' : 'off']);
        break;
      case FEATURE_KEYS.MODE:
        await this.setMode(record, Math.round(number));
        break;
      case FEATURE_KEYS.TARGET:
        await this.setTarget(record, number);
        break;
      case FEATURE_KEYS.FAN:
        await this.setFan(record, Math.round(number));
        break;
      case FEATURE_KEYS.SWING_VERTICAL:
        await this.whenOn(record, [number ? 'vert_swing' : 'vert_dir']);
        break;
      case FEATURE_KEYS.SWING_HORIZONTAL:
        await this.whenOn(record, [number ? 'hor_swing' : 'hor_dir']);
        break;
      case FEATURE_KEYS.ECO:
        await this.setEco(record, Boolean(number));
        break;
      default:
        throw new Error(`The feature ${key} cannot be controlled`);
    }
  }

  /** Commands that mean nothing to a unit that is off (Home Assistant's rule). */
  async whenOn(record, commands) {
    const status = await this.current(record);
    if (!status.power) {
      throw new UserError('off', this.config.language);
    }
    await this.send(record, commands);
  }

  /**
   * A mode, turning the unit on if needed. The mode commands of the module
   * carry a default setpoint (26 °C cooling, 23 °C heating): the last
   * cooling or heating setpoint is sent again, as a remote keeps it.
   */
  async setMode(record, mode, { target = null } = {}) {
    const command = MODE_COMMANDS[mode];
    if (!command) {
      throw new Error(`Unknown mode ${mode}`);
    }
    const before = await this.current(record);
    const keep = target ?? record.comfortTarget ?? null;
    const commands = [command];
    if (!before.power) {
      commands.push('on');
    }
    const after = await this.send(record, commands);
    const wanted = mode === AC_MODE.COOLING || mode === AC_MODE.HEATING ? keep : target;
    if (wanted !== null && after) {
      // Compared in the unit's own scale (°F units count in whole °F).
      const setpoint = targetCommand(after, wanted);
      if (after.target !== setpoint.target) {
        await this.send(record, [setpoint]);
      }
    }
  }

  /** The setpoint: the unit must be on (Home Assistant's rule). */
  async setTarget(record, celsius) {
    const status = await this.current(record);
    if (!status.power) {
      throw new UserError('off', this.config.language);
    }
    await this.send(record, [targetCommand(status, celsius)]);
  }

  /**
   * The fan speed: the unit must be on, in Cooling or Fan mode, and Auto is
   * refused in Fan mode (Home Assistant's rules, from the module's behavior).
   * Turbo is the module's `efficient` flag, on top of the speed, in any mode.
   */
  async setFan(record, speed) {
    if (speed !== AC_FAN_SPEED.TURBO && !FAN_COMMANDS[speed]) {
      throw new Error(`Unknown fan speed ${speed}`);
    }
    const status = await this.current(record);
    if (!status.power) {
      throw new UserError('off', this.config.language);
    }
    if (speed === AC_FAN_SPEED.TURBO) {
      // Turbo is a preset of every mode (Home Assistant's "boost").
      await this.send(record, ['turbo_on']);
      return;
    }
    const mode = gladysMode(status);
    if (
      (mode !== AC_MODE.COOLING && mode !== AC_MODE.FAN) ||
      (mode === AC_MODE.FAN && speed === AC_FAN_SPEED.AUTO)
    ) {
      throw new UserError('fanMode', this.config.language);
    }
    await this.send(
      record,
      status.turbo ? ['turbo_off', FAN_COMMANDS[speed]] : [FAN_COMMANDS[speed]],
    );
  }

  /** Energy saving, turning the unit on first (Home Assistant's preset). */
  async setEco(record, on) {
    const status = await this.current(record);
    if (!on) {
      await this.send(record, ['energysave_off']);
      return;
    }
    await this.send(record, status.power ? ['energysave_on'] : ['on', 'energysave_on']);
  }

  /**
   * Turn a unit on with a mode, an optional setpoint and fan speed (the
   * scene action). A fan speed the mode does not allow is skipped.
   * @returns {object} the record
   */
  async applySettings(deviceExternalId, { mode, target, fan }) {
    const record = this.require(deviceExternalId);
    const value = isGiven(target) ? Number(String(target).replace(',', '.')) : NaN;
    logger.info(`${this.label(record)}: settings applied (mode ${MODE_WORDS[mode]})`);
    await this.setMode(record, mode, { target: Number.isFinite(value) ? value : null });
    if (isGiven(fan) && gladysFanSpeed(record.status) !== fan) {
      const allowed =
        fan === AC_FAN_SPEED.TURBO ||
        mode === AC_MODE.COOLING ||
        (mode === AC_MODE.FAN && fan !== AC_FAN_SPEED.AUTO);
      if (allowed) {
        await this.setFan(record, fan);
      } else {
        logger.info(`${this.label(record)}: fan speed left to the unit in this mode`);
      }
    }
    return record;
  }

  /** Turn a unit on or off (the widget). */
  async switchPower(deviceExternalId, on) {
    const record = this.require(deviceExternalId);
    logger.info(`${this.label(record)}: turned ${on ? 'on' : 'off'}`);
    await this.send(record, [on ? 'on' : 'off']);
  }

  /**
   * Turn off every unit the user added that is on. Each one not known to be
   * lost is read first: one turned on with the remote since the last poll is
   * turned off too. Resolves with how many were turned off; fails when one of
   * them could not be.
   */
  async turnOffAll() {
    const candidates = this.createdRecords().filter((record) => record.reachable !== false);
    logger.info('Turning off every Hisense air conditioner');
    const results = await mapLimit(candidates, POLL_CONCURRENCY, async (record) => {
      record.lastStatusAt = null; // force a fresh read
      const status = await this.current(record);
      if (!status.power) {
        return false;
      }
      await this.send(record, ['off']);
      return true;
    });
    const failure = results.find((result) => result.error);
    if (failure) {
      throw failure.error;
    }
    return results.filter((result) => result.value).length;
  }

  /** What the Configuration screen's "Search" action reports. */
  summary(scans = []) {
    return {
      scans,
      invalidHosts: this.config.invalidHosts,
      devices: [...this.records.values()].map((record) => ({
        name: this.label(record),
        host: record.host,
        reachable: record.reachable === true,
      })),
    };
  }
}

export { AC_MODE, DEVICE_TYPE };
