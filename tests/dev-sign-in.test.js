// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { createSessionHandler, devSignIn } from '../scripts/dev-sign-in.mjs';

function call(handler, { method = 'GET', url = '/auth/session', host = 'localhost:5177', site = 'same-origin', from = '127.0.0.1' } = {}) {
    const req = { method, url, headers: { host, 'sec-fetch-site': site }, socket: { remoteAddress: from } };
    const next = vi.fn();
    const res = { headers: {}, setHeader(name, value) { this.headers[name] = value; }, end(body) { this.body = body; } };
    return Promise.resolve(handler(req, res, next)).then(() => ({ status: res.statusCode, body: res.body && JSON.parse(res.body), next }));
}

describe('localhost sign-in', () => {
    it('gives this server\'s own pages a token and leaves other paths alone', async () => {
        const handler = createSessionHandler(async () => 'token-1');
        expect(await call(handler)).toMatchObject({ status: 200, body: { token: 'token-1' } });
        expect((await call(handler, { url: '/dashboard' })).next).toHaveBeenCalled();
    });

    it('refuses other sites, other ports, other computers and made-up host names', async () => {
        const makeToken = vi.fn();
        const handler = createSessionHandler(makeToken);
        for (const request of [
            { site: 'cross-site' }, { site: 'same-site' }, { site: undefined }, { site: 'none' },
            { from: '192.168.1.20' }, { host: 'evil.example:5177' },
        ]) {
            const req = { method: 'GET', url: '/auth/session', ...request };
            const result = request.site === undefined && 'site' in request
                ? await call(handler, { ...req, site: '' })
                : await call(handler, req);
            expect(result.status, JSON.stringify(request)).toBe(403);
        }
        expect(makeToken).not.toHaveBeenCalled();
    });

    it('stays logged out after Log out', async () => {
        const handler = createSessionHandler(async () => 'token-1');
        expect((await call(handler, { method: 'POST' })).status).toBe(204);
        await call(handler, { method: 'DELETE' });
        expect((await call(handler)).status).toBe(401);
    });

    it('never runs in a build, and refuses to start half set up', () => {
        const plugin = devSignIn({ uid: '', keyPath: '' });
        expect(plugin.apply).toBe('serve');
        expect(() => plugin.configureServer({})).toThrow(/\.env\.local/);
    });
});
