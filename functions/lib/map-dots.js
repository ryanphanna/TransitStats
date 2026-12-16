// GENERATED from js/shared/map-dots.js by scripts/sync-shared.mjs. Do not edit.
// How a stop's dot looks: the same size everywhere, darker the more it's used. Shared by the site's
// maps and the share picture (functions/lib/profile-picture.js), so the two always match.
const MAP_PIN_COLOR = '#066b4b';
const MAP_PIN_MIN_COLOR = '#78b99d';

function hexToRgb(hex) {
    return hex.match(/[\da-f]{2}/gi).map(value => parseInt(value, 16));
}

function rgbToHex(rgb) {
    return `#${rgb.map(value => value.toString(16).padStart(2, '0')).join('')}`;
}

function blend(from, to, amount) {
    const start = hexToRgb(from);
    const end = hexToRgb(to);
    return rgbToHex(start.map((value, index) => Math.round(value + ((end[index] - value) * amount))));
}

function getUsageMarkerStyle(point, maxUsage, { baseRadius = 4 } = {}) {
    const intensityUsage = Math.max(1, Number(point.intensityUsage ?? point.usage) || 1);
    const usageRatio = maxUsage <= 1
        ? 0
        : Math.log(intensityUsage) / Math.log(maxUsage);
    const usageIntensity = Math.pow(Math.max(0, Math.min(1, usageRatio)), 0.65);
    const baseColor = MAP_PIN_COLOR;

    if (point.estimated) {
        // A guessed exit is an outline only: dashed ring, faint fill, so it
        // never reads as a stop the rider actually exited at.
        return {
            radius: baseRadius,
            fillColor: '#ffffff',
            color: MAP_PIN_COLOR,
            weight: 1.5,
            opacity: 0.9,
            fillOpacity: 0.35,
            dashArray: '2 3',
        };
    }

    return {
        radius: baseRadius,
        fillColor: blend(MAP_PIN_MIN_COLOR, baseColor, 0.2 + (usageIntensity * 0.8)),
        color: '#eaf8f2',
        weight: 1.25,
        opacity: 0.78 + (usageIntensity * 0.22),
        fillOpacity: 0.64 + (usageIntensity * 0.28),
    };
}

module.exports = { getUsageMarkerStyle };
