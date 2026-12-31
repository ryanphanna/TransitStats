import { describe, it, expect } from 'vitest';
import { normalCaps } from '../js/shared/stop-names.js';

describe('normalCaps', () => {
  it.each([
    ['LIME RIDGE TERMINAL PLATFORM 2', 'Lime Ridge Terminal Platform 2'],
    ['RICHMOND HILL CENTRE', 'Richmond Hill Centre'],
    ['SUPERIOR AV & E 9TH ST', 'Superior Av & E 9th St'],
    ['OLYMPIC WB & WESTWOOD FS', 'Olympic WB & Westwood FS'],
    ['HIGHWAY 407 STATION', 'Highway 407 Station'],
    ['WILLIAM PENN PRTX STATION', 'William Penn PRTX Station'],
    ['CONFEDERATION GO PLATFORM 4', 'Confederation GO Platform 4'],
    ['FRANK A. COOKE TERMINAL', 'Frank A. Cooke Terminal'],
    ['STATION GUY-CONCORDIA', 'Station Guy-Concordia'],
    ['STATION CÔTE-DES-NEIGES', 'Station Côte-des-Neiges'],
    ['STATION DE CASTELNAU', 'Station de Castelnau'],
    ["STATION DE L'ÉGLISE", "Station de l'Église"],
    ["STATION LUCIEN-L'ALLIER", "Station Lucien-L'Allier"],
    ["STATION PLACE D'ARMES", "Station Place d'Armes"],
    ["QUEEN'S PARK", "Queen's Park"],
    ['RUE DE LA COMMUNE', 'Rue de la Commune'],
    ['GARE DU NORD', 'Gare du Nord'],
    ['PICO EB & LA CIENEGA FS', 'Pico EB & La Cienega FS'],
    ['PICO / DE SOTO', 'Pico / De Soto'],
    ['STATION PIE IX', 'Station Pie IX'],
    ['MCCOWAN RD + ELLESMERE', 'McCowan Rd + Ellesmere'],
    ['KING AT JAMES', 'King at James'],
    ['BAY', 'Bay'],
  ])('%s', (from, to) => {
    expect(normalCaps(from)).toBe(to);
    expect(to.toLowerCase()).toBe(from.toLowerCase()); // only case changes, so matching is unaffected
  });

  it('leaves mixed case, lone short forms and empty values alone', () => {
    for (const name of ['Union Station', 'McGILL Station', 'King St W at BAY ST', 'SODO', '407', '', null, undefined]) {
      expect(normalCaps(name)).toBe(name);
    }
  });
});
