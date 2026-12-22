import { describe, it, expect, vi } from 'vitest';
vi.mock('../js/firebase.js', () => ({ db: {} }));
const { cleanModel } = await import('../js/pass/story-link.js');

describe('cleanModel (a shared story from someone else)', () => {
    it('keeps the bold words and plain text', () => {
        expect(cleanModel({ introSay: '<b>Sam</b>, this was your year.' })).toEqual({ introSay: '<b>Sam</b>, this was your year.' });
    });
    it('drops any other markup and the characters that could start it', () => {
        const out = cleanModel({ introSay: '<img src=x onerror=alert(1)>Hi <b>there</b> "x" <script>bad()</script>' });
        expect(out.introSay).not.toMatch(/<(?!\/?b>)/);
        expect(out.introSay).not.toContain('"');
        expect(out.introSay).toContain('<b>there</b>');
    });
    it('cleans nested arrays and objects, and keeps colours to hex values', () => {
        const out = cleanModel({ seasonSay: ['<i>a</i>'], top5: [{ color: 'red" onload="x', key: '501' }], stripeColor: '#e5323b' });
        expect(out.seasonSay).toEqual(['a']);
        expect(out.top5[0].color).toBe('#5b6472');
        expect(out.stripeColor).toBe('#e5323b');
    });
    it('keeps numbers, and turns anything else into nothing', () => {
        expect(cleanModel({ total: 1408, bad: Infinity, f: () => 1 })).toEqual({ total: 1408, bad: 0, f: null });
    });
});
