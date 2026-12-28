// How the update window shows the release notes from GitHub, and when the app looks for a new version.
// Run: node --test android/tests/test_update_notes.mjs
import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const source = fs.readFileSync(new URL('../app/src/main/assets/kinoVersion.js', import.meta.url), 'utf8');
class Node {
    constructor(tag) { this.tag = tag; this.children = []; }
    set textContent(value) { this.children = [String(value)]; }
    append(...nodes) { this.children.push(...nodes); }
    addEventListener() {}
}
const show = node => typeof node === 'string' ? node.replace(/</g, '&lt;') : `<${node.tag}>${node.children.map(show).join('')}</${node.tag}>`;
const window = {};
window.addEventListener = () => {};
vm.runInNewContext(source, {window, document: {createElement: tag => new Node(tag), addEventListener() {}}, setTimeout() {}});
const notes = window.purefinUpdateNotes;
const render = (body, tag) => notes.renderNotes(body, tag).map(show).join('');

test('headings, lists and bold text, without the title that repeats the version', () => {
    assert.equal(render('## PureFin v3.4.0-pf3\r\n\r\n### Fixed\r\n- **Slow start:** Faster now.\r\n- Second\r\n', 'v3.4.0-pf3'),
        '<h4>Fixed</h4><ul><li><strong>Slow start:</strong> Faster now.</li><li>Second</li></ul>');
});
test('paragraphs, code and links', () => {
    assert.equal(render('One\ntwo\n\nSee [the page](https://example.org/a) and `code`.', 'v1'),
        '<p>One two</p><p>See <a>the page</a> and <code>code</code>.</p>');
});
test('HTML and other addresses stay plain text', () => {
    assert.equal(render('<img src=x onerror=alert(1)> [x](javascript:alert(1))'), '<p>&lt;img src=x onerror=alert(1)> [x](javascript:alert(1))</p>');
    assert.equal(render(''), '');
});

test('every version since the installed one is listed, newest first', () => {
    const releases = notes.sortReleases([
        {tag_name: 'v3.3.7-pf1'}, {tag_name: 'v3.4.0-pf10'}, {tag_name: 'v3.4.0-pf2'}, {tag_name: 'v3.5.0-pf1', draft: true}, {tag_name: 'v3.4.0-pf9', prerelease: true}, {tag_name: 'v3.4.0-pf1'}
    ]).map(release => ({tag: release.tag_name, body: '- ' + release.tag_name}));
    assert.deepEqual(Array.from(releases, release => release.tag), ['v3.4.0-pf10', 'v3.4.0-pf2', 'v3.4.0-pf1', 'v3.3.7-pf1']);
    const missed = current => notes.renderMissedNotes(releases, current).map(show).join('');
    assert.equal(missed('3.4.0-pf1'), '<h3>v3.4.0-pf10</h3><ul><li>v3.4.0-pf10</li></ul><h3>v3.4.0-pf2</h3><ul><li>v3.4.0-pf2</li></ul>');
    assert.equal(missed('3.4.0-pf2'), '<ul><li>v3.4.0-pf10</li></ul>');
    assert.equal(missed('3.4.0-pf10'), '');
});

// A page with its own clock, storage, network and gear button. `answers` holds one entry per request to GitHub.
const HOUR = 3600e3;
function page({cachedHoursAgo, cachedTag = 'v1.0.0-pf1', answers = []} = {}) {
    let now = 1e12, id = 0;
    const timers = new Map(), events = {}, store = {}, badge = {on: null}, state = {requests: 0};
    if (cachedHoursAgo !== undefined) store.purefin_update_cache_v2 = JSON.stringify({tag: cachedTag, checkedAt: now - cachedHoursAgo * HOUR});
    const listen = (name, run) => { (events[name] ||= []).push(run); };
    const document = {hidden: false, addEventListener: listen, getElementById: () => ({classList: {toggle: (name, on) => { badge.on = on; }}})};
    const navigator = {onLine: true};
    const window = {jmpInfo: {version: '1.0.0-pf1'}, addEventListener: listen};
    vm.runInNewContext(source, {
        window, document, navigator, AbortSignal: {timeout: () => undefined}, performance: {now: () => now - 1e12}, Date: {now: () => now},
        localStorage: {getItem: key => store[key] ?? null, setItem: (key, value) => { store[key] = value; }},
        setTimeout: (run, ms) => { timers.set(++id, {run, at: now + ms}); return id; }, clearTimeout: key => timers.delete(key),
        fetch: () => { state.requests++; const answer = answers.shift() ?? 'ok'; return typeof answer === 'function' ? answer() : answer === 'ok' ? Promise.resolve(reply()) : Promise.reject(new Error(answer)); },
    });
    const settle = async () => { for (let i = 0; i < 20; i++) await null; };
    return {
        state, badge, navigator, window, settle,
        async wait(ms) {
            now += ms;
            for (const [key, timer] of [...timers]) if (timer.at <= now) { timers.delete(key); timer.run(); }
            await settle();
        },
        async fire(name) { for (const run of events[name] || []) run(); await settle(); },
        async front(hidden = false) { document.hidden = hidden; await this.fire('visibilitychange'); },
    };
}
const reply = () => ({ok: true, json: async () => [{tag_name: 'v1.0.0-pf2', assets: []}]});

test('coming back after more than 12 hours finds the update and marks the gear', async () => {
    const app = page({cachedHoursAgo: 1});
    await app.wait(2500);
    assert.deepEqual([app.state.requests, app.badge.on], [0, false]);
    await app.front(true); await app.wait(12 * HOUR);
    assert.equal(app.state.requests, 0);
    await app.front();
    assert.deepEqual([app.state.requests, app.badge.on, app.window.purefinLatestRelease.isNewer], [1, true, true]);
});
test('a fresh answer is not asked for again', async () => {
    const app = page({cachedHoursAgo: 11});
    await app.wait(2500); await app.front(); await app.fire('online');
    assert.equal(app.state.requests, 0);
});
test('a failed check at the start is repeated once the network is back', async () => {
    const app = page({answers: ['offline']});
    app.navigator.onLine = false; await app.wait(2500);
    assert.deepEqual([app.state.requests, app.badge.on], [1, null]);
    app.navigator.onLine = true; await app.fire('online');
    assert.deepEqual([app.state.requests, app.badge.on], [2, true]);
});
test('failures while online wait two minutes, however often the app comes back', async () => {
    const app = page({answers: ['HTTP 403']});
    await app.wait(2500);
    for (let i = 0; i < 10; i++) { await app.front(true); await app.front(); await app.fire('online'); }
    await app.wait(60e3);
    assert.equal(app.state.requests, 1);
    await app.wait(61e3);
    assert.deepEqual([app.state.requests, app.badge.on], [2, true]);
});
test('never two requests at once, and a request that fails meanwhile is repeated', async () => {
    let fail;
    const app = page({answers: [() => new Promise((_, reject) => { fail = reject; })]});
    await app.wait(2500); await app.front(); await app.fire('online');
    assert.equal(app.state.requests, 1);
    fail(new Error('network changed')); await app.settle();
    assert.equal(app.state.requests, 1);
    await app.wait(121e3);
    assert.deepEqual([app.state.requests, app.badge.on], [2, true]);
});
test('nothing is asked for in the background', async () => {
    const app = page();
    await app.front(true); await app.wait(2500); await app.fire('online');
    assert.equal(app.state.requests, 0);
    await app.front();
    assert.equal(app.state.requests, 1);
});
