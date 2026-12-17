// Serves a public profile's map picture: the link preview, or one for Save picture (?download=1, with &shape=tall for a full phone screen).
const { onRequest } = require('firebase-functions/v2/https');
const { getPublicProfilePayload, validTimeZone } = require('./public-profile');
const { renderProfilePicture } = require('./profile-picture');

/** Link previews are wide; Save picture asks for square (the default) or tall. */
function pictureShape({ download, shape }) {
  if (!download) return 'wide';
  return shape === 'tall' ? 'tall' : 'square';
}

async function handlePublicProfileOg(req, res) {
  const username = String(req.query.user || '').trim().toLowerCase();
  if (!username) {
    res.status(400).send('Missing user parameter');
    return;
  }
  // Match the interactive profile's coordinate resolution so the share image
  // contains all known stops, while caching the rendered PNG for crawlers.
  const period = ['year', 'month'].includes(req.query.period) ? req.query.period : 'all';
  const result = await getPublicProfilePayload(username, {
    includePoints: true,
    resolveStops: true,
    period,
    timeZone: validTimeZone(req.query.tz),
  });
  if (result.statusCode !== 200) {
    res.status(result.statusCode).send(result.body?.error || 'Profile unavailable');
    return;
  }
  // A period with no rides gets no picture (the client says so) instead of an empty map.
  if (period !== 'all' && !(Number(result.body?.totalTrips) > 0)) {
    res.set('Access-Control-Allow-Origin', '*');
    res.status(404).send('No trips in this period');
    return;
  }
  try {
    const image = await renderProfilePicture(result.body, { shape: pictureShape(req.query) });
    res.set('Content-Type', 'image/jpeg');
    res.set('Access-Control-Allow-Origin', '*'); // public data; lets Save picture work from any page origin
    res.set('Cache-Control', 'public, max-age=60, s-maxage=60');
    if (req.query.download) res.set('Content-Disposition', `attachment; filename="transitstats-${username.replace(/[^a-z0-9_-]/g, '')}.jpg"`);
    res.status(200).send(image);
  } catch (error) {
    console.error('Public profile OG image failed:', error.message);
    res.status(500).send('Image unavailable');
  }
}

exports.publicProfileOg = onRequest({ memory: '2GiB', cpu: 2, concurrency: 4, maxInstances: 4 }, handlePublicProfileOg);
exports.pictureShape = pictureShape;
