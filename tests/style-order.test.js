import { describe, expect, it } from 'vitest';
import { restoreStyleOrder } from '../scripts/style-order.mjs';

const link = name => `  <link rel="stylesheet" crossorigin href="/assets/${name}.css">\n`;

describe('built stylesheet order', () => {
    it('puts the shared styles back before the page\'s own', () => {
        const source = '<link rel="stylesheet" href="/styles/main.css"><link rel="stylesheet" href="/styles/pages/home.css"><link rel="stylesheet" href="/styles/pages/import.css">';
        const built = `<head>\n${link('import-Dx-5bWWM')}${link('main-eXbyim7w')}${link('home-Dm2Ry4Ov')}</head>`;
        expect(restoreStyleOrder(built, source)).toBe(`<head>\n${link('main-eXbyim7w')}${link('home-Dm2Ry4Ov')}${link('import-Dx-5bWWM')}</head>`);
    });

    it('keeps styles the page does not list, after the ones it does', () => {
        const source = '<link rel="stylesheet" href="styles/main.css"><link rel="stylesheet" href="styles/pages/connect-phone.css">';
        const built = `${link('extra-AAAAAAAA')}${link('connect-phone-BBBBBBBB')}${link('main-CCCCCCCC')}`;
        expect(restoreStyleOrder(built, source)).toBe(`${link('main-CCCCCCCC')}${link('connect-phone-BBBBBBBB')}${link('extra-AAAAAAAA')}`);
    });
});
