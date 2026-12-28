import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';

// Every top-level page shares the same core head. Pages may add to it (wrapped
// loads its ticket fonts) but must not drop any of it.
// Intentional gaps go in the allow-lists below, with the reason.
const PAGES = readdirSync('.').filter(f => f.endsWith('.html'));

// No Google Analytics: legal pages.
const NO_GA = ['privacy.html', 'terms.html'];

const head = page => /<head>([\s\S]*?)<\/head>/i.exec(readFileSync(page, 'utf8'))?.[1] ?? '';

describe('top-level pages share the core head', () => {
    it('finds the pages', () => {
        expect(PAGES).toEqual(expect.arrayContaining(['index.html', 'dashboard.html', 'recap.html', 'public.html']));
    });

    it.each(PAGES)('%s has the core tags', page => {
        const h = head(page);
        expect(h, 'viewport').toMatch(/<meta name="viewport"/);
        expect(h, 'Inter font').toMatch(/fonts\.googleapis\.com\/css2\?[^"]*family=Inter[:&"]/);
        expect(h, 'main.css').toMatch(/<link rel="stylesheet" href="\/?styles\/main\.css">/);
        // Lucide is bundled with the app, never loaded from a CDN.
        expect(readFileSync(page, 'utf8'), 'Lucide CDN').not.toMatch(/<script[^>]*src="[^"]*lucide[^"]*"/i);
        if (!NO_GA.includes(page)) expect(h, 'GA snippet').toContain("var ID = 'G-Z8L60LPC8G'");
    });

    it('both pages a sign-in link can open take it out of the address before analytics runs', () => {
        // The group is the script's body, which is what gets run.
        const LINK = /<script>(\s*\(function \(\) \{\s*var q = new URLSearchParams[\s\S]*?)<\/script\s*>/i;
        const [index, imports] = ['index.html', 'import.html'].map(head);
        const [snippet, body] = LINK.exec(index);
        expect(LINK.exec(imports)[0]).toBe(snippet);
        for (const h of [index, imports]) expect(h.indexOf(snippet)).toBeLessThan(h.indexOf("var ID = 'G-Z8L60LPC8G'"));

        const run = (address) => {
            window.history.replaceState({}, '', address);
            document.documentElement.className = '';
            delete window.signInLink;
            new Function(body)();
            return { address: location.pathname + location.search, link: window.signInLink, screen: document.documentElement.className };
        };
        const link = '/?next=%2Fpass&mode=signIn&oobCode=CODE-1&apiKey=KEY&lang=en';
        expect(run(link)).toEqual({ address: '/?next=%2Fpass', link: location.origin + link, screen: 'link-pending' });
        window.dispatchEvent(new Event('load')); // the page's own script never took the link
        expect(document.documentElement.className).toBe('');
        expect(run('/?next=%2Fpass')).toEqual({ address: '/?next=%2Fpass', link: undefined, screen: '' });
    });

    it('allow-listed pages exist and really lack the tag', () => {
        for (const p of NO_GA) expect(head(p), p).not.toContain('G-Z8L60LPC8G');
    });
});
