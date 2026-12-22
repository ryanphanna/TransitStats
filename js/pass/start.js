import { ctx } from './ctx.js';
import { buildDots } from './dots.js';
import { drawSummaryList } from './summary-list.js';
import { drawMonths, monthsPlan } from './seasons.js';
import { buildStation, drawEcho } from './station.js';
import { initStory, go } from './story.js';
import { initShare } from './share.js';
import { flowIntoNumber, hideLoading } from './loading.js';

const $ = id => document.getElementById(id);

/**
 * Puts the numbers on the page and starts the story. The copy in the model is already escaped where it
 * carries markup (<b> around the key words); the nickname and the labels go in as plain text.
 */
export async function startPass(model, { screen = 0 } = {}) {
    // Canvas text doesn't wait for web fonts: the number needs the real one before it is drawn.
    try { await document.fonts.load("800 100px 'Schibsted Grotesk'"); } catch { /* the fallback font draws instead */ }

    $('yearTag').textContent = model.YEAR;
    $('stampYear').textContent = model.YEAR;
    $('introSay').innerHTML = model.introSay;
    $('nightSay').innerHTML = model.nightSay;
    $('ticketSay').innerHTML = model.ticketSay;
    $('ticketNo').textContent = model.ticketNo;
    $('sumLabel').textContent = model.sumLabel;
    $('sumSay').innerHTML = model.sumSay;
    $('through').textContent = model.through;
    const name = $('ticketName');
    name.replaceChildren(...model.nickname.lines.flatMap((line, i) => (i ? [document.createElement('br'), line] : [line])));
    $('ticketWrap').setAttribute('aria-label', `Your transit nickname: ${model.nickname.text}`);
    $('ticket').style.setProperty('--band', model.stripeColor);

    initStory(model);
    initShare(model);
    ctx.screens[2].dataset.dur = monthsPlan(model).total.toFixed(1);
    buildStation(model);
    drawMonths(model);
    if (!drawSummaryList(model)) drawEcho(model);
    buildDots(model);
    $('passStatus').hidden = true; $('passRetry').hidden = true;
    requestAnimationFrame(() => {
        go(screen);
        // The loading dots flow into the number; any other opening screen just loses them.
        if (screen === 0) flowIntoNumber(); else hideLoading();
    });
}
