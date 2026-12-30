// Anonymous counts of the main steps, in Google Analytics. Only ever a fixed step name (and a fixed
// word where one is listed at the call): never anything about the person or what they typed or chose.
// Internal sessions never get window.gtag (see the snippet in each page's head), so they aren't counted.
export function track(name, params) {
    try {
        window.gtag?.('event', name, ...(params ? [params] : []));
    } catch { /* counting must never get in anyone's way */ }
}
