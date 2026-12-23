/**
 * The build links the shared main.css after a page's own styles, the reverse of what the page's HTML
 * asks for, so shared rules beat page rules on the live site but not on localhost. This puts the
 * built stylesheet links back in the order the source page lists them.
 */
const builtLink = /[ \t]*<link rel="stylesheet"[^>]*href="\/assets\/([\w-]+?)-[\w-]{8}\.css"[^>]*>\n?/g;

export function restoreStyleOrder(builtHtml, sourceHtml) {
    const wanted = [...sourceHtml.matchAll(/href="[^"]*styles\/(?:pages\/)?([\w-]+)\.css"/g)].map(match => match[1]);
    const links = [...builtHtml.matchAll(builtLink)].map(match => ({ tag: match[0], name: match[1] }));
    // Styles the page doesn't list itself (brought in by a script) stay after the ones it does.
    const rank = ({ name }) => (wanted.includes(name) ? wanted.indexOf(name) : wanted.length);
    const sorted = [...links].sort((a, b) => rank(a) - rank(b));
    let next = 0;
    return builtHtml.replace(builtLink, () => sorted[next++].tag);
}
