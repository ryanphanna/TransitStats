import fs from 'node:fs';
import { expect, it } from 'vitest';

it('the old trip map page redirects to the dashboard', () => {
    const hosting = JSON.parse(fs.readFileSync('firebase.json', 'utf8')).hosting;
    const redirects = (Array.isArray(hosting) ? hosting : [hosting]).flatMap(site => site.redirects || []);
    for (const source of ['/route-heatmap', '/route-heatmap.html']) {
        expect(redirects).toContainEqual(expect.objectContaining({ source, destination: '/dashboard' }));
    }
});
