// Startup deadline of the native player, with simulated time and a simulated server.
// Run: node --test android/tests/test_startup_wait.mjs
import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const read = path => fs.readFileSync(new URL(path, import.meta.url), 'utf8');
const texts = JSON.parse(read('../app/src/main/assets/i18n/en.json'));
const source = read('../../native/mpvVideoPlayer.js');

function setup(t, server) {
    t.mock.timers.enable({apis: ['setTimeout', 'Date'], now: 0});
    const calls = [], errors = [];
    const fetch = (url, options) => { calls.push({at: Date.now(), url, range: options.headers?.Range}); return server(options); };
    const window = {api: {system: {isAndroid: true}, player: {}}, location: {protocol: 'https:'}};
    const context = {window, fetch, setTimeout, clearTimeout, Date, AbortController, URL, console: {log() {}, warn() {}, error() {}, info() {}},
        purefinT: (key, args = {}) => { assert.ok(texts[key], 'missing text ' + key); return texts[key].replace(/\{(\w+)\}/g, (_, n) => args[n]); }};
    window.purefinT = context.purefinT;
    vm.runInNewContext(source, context);
    const player = Object.create(window._mpvVideoPlayer.prototype);
    Object.assign(player, {_sessionId: 1, _sessionActive: true, _started: false, _mediaOpened: false, _currentPlayOptions: {},
        onError(message) { errors.push({at: Date.now(), message}); this._sessionActive = false; }});
    player.startStartupTimer();
    const run = async seconds => { for (let i = 0; i < seconds; i++) { t.mock.timers.tick(1000); for (let n = 0; n < 12; n++) await null; await new Promise(setImmediate); } };
    return {player, calls, errors, run};
}
const answering = async () => new Response(new Uint8Array(65536), {status: 206});
const silent = ({signal}) => new Promise((_, reject) => signal.addEventListener('abort', () => reject(new Error('aborted'))));

test('a slow server is waited for, and playback ends the wait', async t => {
    const {player, calls, errors, run} = setup(t, answering);
    player._startupUrl = 'https://jellyfin.example/Videos/1/stream.mkv';
    await run(74); assert.equal(calls.length, 0);
    await run(100); assert.ok(calls.length >= 3); assert.equal(calls[0].range, 'bytes=0-65535'); assert.deepEqual(errors, []);
    player._started = true; player.clearStartupTimer(); const asked = calls.length;
    await run(300); assert.equal(calls.length, asked); assert.deepEqual(errors, []);
});
test('the wait ends after about five minutes', async t => {
    const {player, errors, run} = setup(t, answering);
    player._startupUrl = 'https://jellyfin.example/Videos/1/stream.mkv';
    await run(400); assert.equal(errors.length, 1);
    assert.ok(errors[0].at >= 300000 && errors[0].at <= 325000, String(errors[0].at)); assert.match(errors[0].message, /never opened/);
});
test('a dead server is reported soon after the first deadline', async t => {
    const {player, errors, run} = setup(t, silent);
    player._startupUrl = 'https://jellyfin.example/Videos/1/stream.mkv';
    await run(120); assert.equal(errors.length, 1); assert.ok(errors[0].at <= 95000); assert.match(errors[0].message, /sent no video data/);
});
test('an opened file that does not start gets its own message', async t => {
    const {player, errors, run} = setup(t, answering);
    player._startupUrl = 'https://jellyfin.example/Videos/1/stream.mkv'; player._mediaOpened = true;
    player._currentPlayOptions = {playerStartPositionTicks: 5};
    await run(400); assert.match(errors[0].message, /try playing from the start/);
});
test('leaving the player ends the wait', async t => {
    const {player, calls, errors, run} = setup(t, silent);
    player._startupUrl = 'https://jellyfin.example/Videos/1/stream.mkv';
    await run(80); assert.equal(calls.length, 1); player._sessionActive = false; player.clearStartupTimer();
    await run(200); assert.equal(calls.length, 1); assert.deepEqual(errors, []);
});
test('a transcode is not asked for and keeps the 75 second limit', async t => {
    const {calls, errors, run} = setup(t, answering);
    await run(80); assert.equal(calls.length, 0); assert.equal(errors.length, 1); assert.equal(errors[0].at, 75000);
});
