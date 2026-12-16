// -----------------------------------------------------------------------------
// Registers every SDK handler on a GladysIntegration (or the SDK's fake) and
// returns the hub, so index.js stays a few lines and the tests drive the very
// same wiring.
// -----------------------------------------------------------------------------

import { createLogger } from '@gladysassistant/integration-sdk';
import { Aehw4a1Client } from './aehw4a1/client.js';
import { normalizeConfig } from './config.js';
import { Hub, SearchFailure } from './hub.js';
import { SCENE_ACTIONS } from './scenes.js';
import { Store } from './store.js';
import { INIT_FAILED, searchMessage } from './texts.js';
import { WIDGETS } from './widgets.js';

const logger = createLogger({ name: 'hisense-app' });

// Retry delays of a failed start: 30 s, doubling, 5 min at most.
const START_RETRY_MS = 30_000;
const START_RETRY_MAX_MS = 5 * 60_000;

/** A failed action: Gladys shows the message in red, in the user's language. */
export class ActionFailure extends Error {
  constructor(text) {
    super(text.en);
    this.message = text;
  }
}

/**
 * @param {object} gladys GladysIntegration instance
 * @param {object} [options] test seams: store, connect, clientTimings, timers, timings, now,
 *   startRetryMs
 */
export function registerHandlers(gladys, options = {}) {
  const client = new Aehw4a1Client({ connect: options.connect, timings: options.clientTimings });
  const hub = new Hub({
    gladys,
    store: options.store ?? new Store(),
    client,
    timers: options.timers ?? true,
    timings: options.timings,
    now: options.now,
  });

  // Resolved once the hub has started; every handler waits for it, so a
  // command arriving during the first reads is not lost.
  let resolveReady;
  const ready = new Promise((resolve) => {
    resolveReady = resolve;
  });
  let started = false;
  const whenReady =
    (fn) =>
    async (...args) => {
      await ready;
      return fn(...args);
    };

  // A failed start (Gladys answering 5xx while the WebSocket stays up) is
  // tried again with a backoff, and at the next connection.
  let retryTimer = null;
  const firstRetry = options.startRetryMs ?? START_RETRY_MS;
  let retryDelay = firstRetry;
  let stopped = false;
  const initialize = async () => {
    clearTimeout(retryTimer);
    retryTimer = null;
    try {
      const config = normalizeConfig(await gladys.getConfig());
      if (started) {
        // A reconnection (Gladys restarted): re-sync what Gladys may have lost.
        await hub.resync(config);
        return;
      }
      await hub.start(config);
      started = true;
      retryDelay = firstRetry;
    } catch (err) {
      logger.error('Initialization failed', err);
      await gladys.setConnectionStatus(false, INIT_FAILED).catch(() => {});
      if (!started && !stopped) {
        retryTimer = setTimeout(() => initialize(), retryDelay);
        retryTimer.unref?.();
        retryDelay = Math.min(retryDelay * 2, START_RETRY_MAX_MS);
      }
    } finally {
      resolveReady();
    }
  };
  gladys.on('connected', initialize);

  gladys.onSetValue(whenReady((device, feature, value) => hub.setValue(device, feature, value)));

  // The hub reads the units by its own timer; this only serves a Gladys that
  // polls, and is skipped while the timer runs.
  gladys.onPoll(whenReady((device) => hub.onPoll(device)));

  gladys.onDeviceCreated(whenReady((device) => hub.onDeviceCreated(device)));
  // A renamed or deleted device changes the widget's rows.
  gladys.onDeviceUpdated(whenReady(async () => hub.requestWidgetRefresh()));
  gladys.onDeviceDeleted(whenReady(async () => hub.requestWidgetRefresh()));

  gladys.onConfigUpdated(
    whenReady(async (newConfig) => {
      await hub.reconfigure(normalizeConfig(newConfig));
    }),
  );

  gladys.onAction(
    'search',
    whenReady(async (fields = {}) => {
      logger.info('Action: search for AEH-W4A1 modules');
      let scans;
      try {
        scans = await hub.search(fields?.network);
      } catch (err) {
        if (err instanceof SearchFailure) {
          throw new ActionFailure(err.text);
        }
        throw err;
      }
      const summary = hub.summary(scans);
      const message = searchMessage(summary);
      // No module answering, or none found on the network the user gave, is
      // a failure: Gladys shows it in red.
      const given = typeof fields?.network === 'string' && fields.network.trim() !== '';
      if (
        !summary.devices.some((device) => device.reachable) ||
        (given && scans.every((scan) => scan.found === 0))
      ) {
        throw new ActionFailure(message);
      }
      return message;
    }),
  );

  for (const [key, handler] of Object.entries(SCENE_ACTIONS)) {
    gladys.onSceneAction(
      key,
      whenReady((fields) => handler(hub, { fields })),
    );
  }

  for (const [key, widget] of Object.entries(WIDGETS)) {
    gladys.onWidgetGet(
      key,
      whenReady((request) => widget.get(hub, request)),
    );
    gladys.onWidgetAction(
      key,
      whenReady((actionKey, params, context = {}) =>
        widget.action(hub, { actionKey, params, ...context }),
      ),
    );
  }

  return {
    hub,
    ready,
    stop: () => {
      stopped = true;
      clearTimeout(retryTimer);
      return hub.stop();
    },
  };
}
