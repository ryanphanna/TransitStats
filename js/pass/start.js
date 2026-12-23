import { profileAddress } from '../shared/short-links.js';
import { ctx, TOPROUTES } from './ctx.js';
import { buildDots } from './dots.js';
import { drawSummaryList } from './summary-list.js';
import { drawMonths, monthsPlan } from './seasons.js';
import { buildTunnel } from './tunnel.js';
import { buildStation, drawEcho } from './station.js';
import { initStory, go } from './story.js';
import { initShare } from './share.js';

const $ = id => document.getElementById(id);

/**
 * Puts the numbers on the page and starts the story. The copy in the model is already escaped where it
 * carries markup (<b> around the key words); the nickname and the labels go in as plain text.
 */
export async function startPass(model, { screen = 0, uid = null, shared = false, friendModel = null, links } = {}) {
    // Canvas text doesn't wait for web fonts: the number needs the real one before it is drawn.
    try { await document.fonts.load("800 100px 'Schibsted Grotesk'"); } catch { /* the fallback font draws instead */ }

    $('yearTag').textContent = model.YEAR;
    $('yearTag').dataset.year = model.YEAR; $('yearTag').dataset.summary = model.sumLabel;
    $('stampYear').textContent = model.YEAR;
    $('introSay').innerHTML = model.introSay;
    $('nightSay').innerHTML = model.nightSay;
    $('ticketSay').innerHTML = model.ticketSay;
    $('ticketNo').textContent = model.ticketNo;
    $('sumLabel').textContent = model.sumLabel;
    $('sumSay').innerHTML = model.sumSay;
    if (model.nickIntro) $('nickIntro').innerHTML = model.nickIntro;
    const ranks = model.rankedBy === 'stops' ? 'stops' : 'routes';
    $('board').setAttribute('aria-label', shared ? `Top ${ranks}` : `Your top ${ranks}`);
    $('through').textContent = model.through;
    if (model.profileUser && !shared) $('footSite').textContent = profileAddress(model.profileUser);
    const name = $('ticketName');
    name.replaceChildren(...model.nickname.lines.flatMap((line, i) => (i ? [document.createElement('br'), line] : [line])));
    $('ticketWrap').setAttribute('aria-label', `Your transit nickname: ${model.nickname.text}`);
    $('ticket').style.setProperty('--band', model.stripeColor);

    initStory(model);
    initShare(model, { uid, shared, friendModel, links });
    if (!model.top5.length) ctx.screens[TOPROUTES].dataset.dur = 4; // an empty platform has nothing to read
    ctx.screens[2].dataset.dur = monthsPlan(model).total.toFixed(1);
    buildStation(model);
    drawMonths(model);
    buildTunnel(model);
    if (!drawSummaryList(model)) drawEcho(model);
    buildDots(model);
    $('passRetry').hidden = true;
    requestAnimationFrame(() => go(screen));
}
