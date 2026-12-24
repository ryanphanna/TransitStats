// On an iPhone the map runs behind the clock and Safari's toolbar. Safari only paints a page behind
// the clock once it's scrolled, so the page starts scrolled down by --edge-top (dashboard-atlas.css)
// and is held there; it can't be scrolled by hand. Everywhere else --edge-top isn't set.
function hold() {
    const top = parseFloat(getComputedStyle(document.body).getPropertyValue('--edge-top')) || 0;
    // The keyboard moves the page itself while someone is typing.
    if (!top || document.activeElement?.matches('input, textarea, select')) return;
    if (Math.abs(window.scrollY - top) > 1) window.scrollTo(0, top);
}

export function holdPhoneEdges() {
    if (!window.CSS?.supports?.('-webkit-touch-callout', 'none')) return;
    if ('scrollRestoration' in window.history) window.history.scrollRestoration = 'manual';
    hold();
    ['load', 'pageshow', 'resize', 'scroll'].forEach(type => window.addEventListener(type, hold));
    document.addEventListener('focusout', () => setTimeout(hold, 100));
}
