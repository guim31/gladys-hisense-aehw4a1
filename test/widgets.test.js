// -----------------------------------------------------------------------------
// The `overview` widget: every unit on one card, within the core's budget,
// and the "Turn all off" button, which a setting hides.
// -----------------------------------------------------------------------------

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validateWidgetContent } from '@gladysassistant/integration-sdk';
import { AC_MODES } from '../src/aehw4a1/protocol.js';
import { createAll, createWorld, modules } from './helpers/world.js';

test('widget: one row per unit, what it does, and the button', async (t) => {
  const units = await modules({}, { power: 0, indoor: 19 }, { mode: AC_MODES.FAN });
  const world = await createWorld({ units });
  t.after(() => world.stop());

  let ack = await world.fake.widgetGet('overview', { language: 'fr' });
  assert.match(ack.data.content.components[0].text, /Aucun climatiseur Hisense/);

  await createAll(world);
  await units[2].close();
  await world.hub.pollAll();
  await world.hub.pollAll();
  ack = await world.fake.widgetGet('overview', { language: 'fr' });
  const content = ack.data.content;
  validateWidgetContent(content);
  assert.equal(content.components[0].text, '1 / 3 en marche');
  assert.deepEqual(
    content.components[1].items.map((item) => [item.label, item.value]),
    [
      ['Hisense 192.0.2.10', 'Froid · 24 °C · 27 °C'],
      ['Hisense 192.0.2.11', 'Arrêt · 19 °C'],
      ['Hisense 192.0.2.12', 'Ne répond pas'],
    ],
  );
  assert.equal(content.components[2].action.key, 'all_off');

  const hidden = await world.fake.widgetGet('overview', {
    language: 'en',
    settings: { show_all_off: false },
  });
  assert.equal(hidden.data.content.components.length, 2);

  const done = await world.fake.widgetAction('overview', 'all_off');
  assert.equal(done.success, true);
  assert.equal(done.data.message.fr, 'Climatiseurs éteints : 1');
  assert.equal(units[0].state.power, 0);

  const unknown = await world.fake.widgetAction('overview', 'nope');
  assert.equal(unknown.success, false);
});
