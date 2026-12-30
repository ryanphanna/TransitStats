/**
 * When the usual agency should give way. Made-up riders and stops.
 * Run with: node --test test_agency_fit.js
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { checkUsualAgency } = require('./lib/agency-fit');

// stops: { agency: [{ code, name, routes }] }
function lookups(stops) {
  const at = agency => stops[agency] || [];
  return {
    checkCode: async (code, agency) => (at(agency).some(s => s.code === code) ? 'found' : 'notFound'),
    findByName: async (name, agency) => at(agency)
      .filter(s => s.name.toLowerCase() === name.toLowerCase())
      .map(s => ({ stopCode: s.code })),
    routesAt: async (code, agency) => at(agency).find(s => s.code === code)?.routes || null,
  };
}

const ride = (agency, route, startStopName, startStopCode = null) => ({ agency, route, startStopName, startStopCode });
const run = (input, rides, stops = {}) => checkUsualAgency(
  { stopCode: null, stopName: null, agency: 'TTC', rides, ...input }, lookups(stops),
);

test('a route never ridden elsewhere stays on the usual agency without any lookup', async () => {
  const result = await checkUsualAgency(
    { route: '504', stopName: 'King / Spruce', agency: 'TTC', rides: [ride('TTC', '504', 'King / Elm')] },
    { checkCode: assert.fail, findByName: assert.fail, routesAt: assert.fail },
  );
  assert.equal(result, null);
});

test('boarded this route at this stop elsewhere and never on the usual agency', async () => {
  const rides = [ride('GO Transit', '77C', 'Harbour Loop'), ride('TTC', '77A', 'Elm Loop')];
  assert.deepEqual(await run({ route: '77C', stopName: 'Harbour Loop' }, rides), { agency: 'GO Transit' });
});

test('the stop decides between two agencies with the same route number', async () => {
  const rides = [ride('GO Transit', '88', 'Orchard'), ride('TTC', '88', 'Maple / Elm')];
  assert.deepEqual(await run({ route: '88', stopName: 'Orchard' }, rides), { agency: 'GO Transit' });
  assert.equal(await run({ route: '88', stopName: 'Maple / Elm' }, rides), null);
});

test('a usual-agency stop that the route does not serve gives way to one that has both', async () => {
  const stops = {
    TTC: [{ code: '1', name: 'Central', routes: ['510'] }],
    'GO Transit': [{ code: '2', name: 'Central', routes: ['77'] }],
  };
  const rides = [ride('GO Transit', '77', 'Harbour')];
  assert.deepEqual(await run({ route: '77C', stopName: 'Central' }, rides, stops), { agency: 'GO Transit' });
});

test('a new or misspelt stop name stays on the usual agency', async () => {
  assert.equal(await run({ route: '88', stopName: 'Elmm / Oak' }, [ride('GO Transit', '88', 'Orchard')]), null);
});

test('a stop with no route data is not proof against the usual agency', async () => {
  const stops = { TTC: [{ code: '1', name: 'Central', routes: null }] };
  assert.equal(await run({ route: '88', stopName: 'Central' }, [ride('GO Transit', '88', 'Orchard')], stops), null);
});

test('a code the usual agency does not have asks, offering the most ridden other agency', async () => {
  const rides = [
    ride('MiWay', '91', 'Elm'), ride('HSR', '91', 'Oak'),
    ride('HSR', '91', 'Ash'), ride('TTC', '91B', 'Birch'),
  ];
  assert.deepEqual(await run({ route: '91', stopCode: '99999' }, rides), { ask: 'HSR' });
});

test('a code the usual agency has is left alone on a route already ridden there', async () => {
  const stops = { TTC: [{ code: '1', name: 'Central', routes: ['510'] }] };
  const rides = [ride('TTC', '91', 'Elm'), ride('HSR', '91', 'Oak')];
  assert.equal(await run({ route: '91', stopCode: '1' }, rides, stops), null);
});

test('a stop both agencies have on the route asks, even when only one was boarded at', async () => {
  const stops = { TTC: [{ code: '1', name: 'Central', routes: ['88'] }] };
  const rides = [ride('GO Transit', '88', 'Central')];
  assert.deepEqual(await run({ route: '88', stopName: 'Central' }, rides, stops), { ask: 'GO Transit' });
});
