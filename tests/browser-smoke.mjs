import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { setTimeout as wait } from 'node:timers/promises';
import { chromium } from 'playwright';

const port = process.env.BROWSER_PORT || '5199';
const baseUrl = process.env.BROWSER_BASE_URL || `http://127.0.0.1:${port}`;
let devServer;

async function isReady() {
    try {
        const response = await fetch(`${baseUrl}/`);
        return response.ok;
    } catch {
        return false;
    }
}

async function startServerIfNeeded() {
    if (await isReady()) return;
    devServer = spawn('npm', ['run', 'dev', '--', '--host', '127.0.0.1', '--port', port], {
        cwd: new URL('..', import.meta.url),
        stdio: 'ignore',
    });

    for (let attempt = 0; attempt < 40; attempt += 1) {
        if (await isReady()) return;
        await wait(250);
    }
    throw new Error(`Vite did not become ready at ${baseUrl}`);
}

async function assertSignedOutRedirect(page, path, expected = '/#sign-in') {
    await page.goto(`${baseUrl}${path}`, { waitUntil: 'domcontentloaded' });
    await page.waitForURL(`${baseUrl}${expected}`, { timeout: 20_000 });
    const url = new URL(page.url());
    assert.equal(url.pathname + url.search + url.hash, expected);
    await page.locator('#auth-phone').waitFor();
}

await startServerIfNeeded();
const browser = await chromium.launch({ headless: true });
try {
    const page = await browser.newPage();
    // The dev server has no /auth/session endpoint (it answers with index.html),
    // which the auth guard reads as "unsure" and waits 60s. Production answers
    // 401 when nobody is signed in, so do the same here.
    await page.route('**/auth/session', route => route.fulfill({
        status: 401,
        contentType: 'application/json',
        body: JSON.stringify({ error: 'no session' }),
    }));
    await page.goto(`${baseUrl}/`, { waitUntil: 'domcontentloaded' });
    await assertSignedOutRedirect(page, '/dashboard');
    await assertSignedOutRedirect(page, '/recap', '/?next=%2Frecap#sign-in');

    // The sign-in card stays out of the way until asked for.
    await page.goto(`${baseUrl}/`, { waitUntil: 'domcontentloaded' });
    const phone = page.locator('#auth-phone');
    assert.equal(await phone.isVisible(), false);

    // Every button opens it, focus goes in and comes back, and typed text survives closing.
    for (const [opener, close] of [
        ['.home-login', () => page.keyboard.press('Escape')],
        ['.home-hero .home-cta', () => page.mouse.click(5, 300)],
        ['.home-start .home-cta', () => page.locator('.signin-close').click()],
    ]) {
        await page.locator(opener).click();
        await phone.waitFor();
        assert.equal(await page.evaluate(() => document.activeElement.id), 'auth-phone');
        assert.equal(new URL(page.url()).hash, '#sign-in');
        await phone.fill('416555');
        await close();
        await phone.waitFor({ state: 'hidden' });
        await page.waitForFunction(() => location.hash === ''); // the dialog's close event comes a tick later
        assert.equal(await page.evaluate(selector => document.activeElement === document.querySelector(selector), opener), true);
        assert.equal(await phone.inputValue(), '416555');
    }

    // Direct links, and a reload part-way through, land in the panel.
    for (const path of ['/#sign-in', '/?next=%2Frecap']) {
        await page.goto(`${baseUrl}/privacy`, { waitUntil: 'domcontentloaded' });
        await page.goto(`${baseUrl}${path}`, { waitUntil: 'domcontentloaded' });
        await page.waitForFunction(() => document.activeElement?.id === 'auth-phone');
        await page.reload({ waitUntil: 'domcontentloaded' });
        await page.waitForFunction(() => document.activeElement?.id === 'auth-phone');
    }
    assert.equal(await phone.getAttribute('placeholder'), 'Phone or email');
    assert.match(await page.locator('#btn-auth-request-code').textContent(), /^Log in/);
    assert.equal(await page.locator('#btn-auth-invite-mode').isVisible(), true);

    // An invite link opens the card with its code in and the cursor in the email box, also
    // when the page starts hidden for a returning rider. The code survives the ts_internal cleanup.
    for (const returning of [false, true]) {
        await page.goto(`${baseUrl}/privacy`, { waitUntil: 'domcontentloaded' });
        if (returning) await page.evaluate(() => localStorage.setItem('transitstats_shared_session_sync', '1'));
        await page.goto(`${baseUrl}/?code=TEST-1234&ts_internal=1`, { waitUntil: 'domcontentloaded' });
        await page.waitForFunction(() => document.activeElement?.id === 'auth-phone' && document.querySelector('#auth-invite-code').value);
        assert.equal(await phone.getAttribute('placeholder'), 'Email');
        assert.equal(await page.locator('#auth-invite-code').isVisible(), true);
        assert.equal(await page.locator('#auth-invite-code').inputValue(), 'TEST-1234');
        assert.equal(await page.locator('#btn-auth-invite-mode').isVisible(), false);
        assert.match(await page.locator('#btn-auth-request-code').textContent(), /^Join/);
        await page.locator('#btn-auth-invite-back').click();
        assert.match(await page.locator('#btn-auth-request-code').textContent(), /^Log in/);
        assert.equal(await page.locator('#auth-invite-code').isVisible(), false);
        assert.equal(await page.locator('#btn-auth-invite-mode').isVisible(), true);
        assert.equal(new URL(page.url()).search + new URL(page.url()).hash, '?code=TEST-1234#sign-in');
    }
    await page.evaluate(() => localStorage.removeItem('transitstats_shared_session_sync'));

    // A sign-in link shows only the loading screen, then asks which email it was sent to if the server doesn't know.
    let answerLookup;
    await page.route('**/api', (route) => {
        const headers = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'Content-Type' };
        if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
        answerLookup = () => route.fulfill({ status: 200, headers, contentType: 'application/json', body: '{"email":null}' });
        return undefined;
    });
    await page.goto(`${baseUrl}/privacy`, { waitUntil: 'domcontentloaded' });
    await page.goto(`${baseUrl}/?next=%2Fpass&mode=signIn&oobCode=test&apiKey=test`, { waitUntil: 'domcontentloaded' });
    await page.getByText('Logging you in…').waitFor();
    for (let i = 0; !answerLookup && i < 40; i += 1) await wait(250);
    assert.equal(await page.locator('#sign-in').isVisible(), false);
    assert.equal(await page.locator('#sign-in').evaluate(panel => panel.open), false);
    answerLookup();
    await page.getByText('Confirm your email').waitFor();
    assert.equal(await page.getByText('Logging you in…').isVisible(), false);
    assert.equal(await page.locator('#auth-email').evaluate(input => input === document.activeElement), true);
    assert.equal(new URL(page.url()).search, '?next=%2Fpass');
    console.log('Browser smoke checks passed.');
} finally {
    await browser.close();
    devServer?.kill('SIGTERM');
}
