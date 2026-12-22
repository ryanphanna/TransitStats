/**
 * Monthly texting alert. Every text in or out costs money, so each one is counted in
 * usage/sms-YYYY-MM (Toronto month). The first time a month's total reaches the alert
 * level, every admin with a linked phone gets one text saying so. The level is
 * config/smsBudget.alertAt (a number of texts), DEFAULT_ALERT_AT when that is unset,
 * so it can change without a deploy. Counting never blocks or fails a text.
 */
const logger = require('./logger');

const DEFAULT_ALERT_AT = 2000;

function monthKey(now = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Toronto', year: 'numeric', month: '2-digit' }).formatToParts(now);
  return `${parts.find(p => p.type === 'year').value}-${parts.find(p => p.type === 'month').value}`;
}

async function alertLevel(db) {
  const snap = await db.collection('config').doc('smsBudget').get();
  const value = Number(snap.exists ? snap.data()?.alertAt : NaN);
  return Number.isFinite(value) && value > 0 ? value : DEFAULT_ALERT_AT;
}

/**
 * Count one text. Returns the month's total when this text is the one that reaches the
 * alert level (exactly once a month), otherwise null.
 * @param {'in'|'out'} direction
 */
async function countText(direction, { db, now = new Date(), alertAt } = {}) {
  const level = alertAt ?? await alertLevel(db);
  const ref = db.collection('usage').doc(`sms-${monthKey(now)}`);
  return db.runTransaction(async (tx) => {
    const data = (await tx.get(ref)).data() || {};
    const sent = (data.sent || 0) + (direction === 'out' ? 1 : 0);
    const received = (data.received || 0) + (direction === 'in' ? 1 : 0);
    const total = sent + received;
    const crossing = !data.alerted && total >= level;
    tx.set(ref, { sent, received, ...(crossing ? { alerted: true } : {}) }, { merge: true });
    return crossing ? total : null;
  });
}

/** The admins' linked phones, for the alert. */
async function adminPhones(db) {
  const admins = await db.collection('allowedUsers').where('isAdmin', '==', true).get();
  const emails = admins.docs.map(d => d.id.toLowerCase());
  if (!emails.length) return [];
  const phones = await db.collection('phoneNumbers').where('email', 'in', emails.slice(0, 30)).get();
  return phones.docs.map(d => d.id);
}

/**
 * Count a text and, if it reaches this month's alert level, text the admins.
 * `send` puts one text on the wire (twilio deliverSms). Never throws.
 */
async function trackText(direction, send) {
  if (process.env.TS_TEST_MODE && !process.env.TS_TEST_SMS_BUDGET) return;
  try {
    const { db } = require('./db/core');
    const total = await countText(direction, { db });
    if (total === null) return;
    const message = `TransitStats: ${total.toLocaleString('en-US')} texts so far this month, which reaches your alert level. Riders' texts keep working.`;
    for (const phone of await adminPhones(db)) await send(phone, message);
    logger.warn('Monthly text alert sent', { total });
  } catch (error) {
    logger.error('Text count failed', { error: error?.message });
  }
}

module.exports = { trackText, countText, monthKey, DEFAULT_ALERT_AT };
