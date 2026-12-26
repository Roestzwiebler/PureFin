// Which audio track mpv is told to play, for the original file and for a transcoded stream.
// Run: node --test android/tests/test_audio_track.mjs
import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const source = fs.readFileSync(new URL('../../native/mpvVideoPlayer.js', import.meta.url), 'utf8');
const streams = [
    {Index: 0, Type: 'Video'}, {Index: 1, Type: 'Audio', Language: 'jpn'},
    {Index: 2, Type: 'Audio', Language: 'ger'}, {Index: 3, Type: 'Audio', Language: 'eng'}
];

function setup(playMethod) {
    const chosen = [], window = {api: {player: {setAudioStream: id => chosen.push(id)}}};
    vm.runInNewContext(source, {window, console: {log() {}, warn() {}, error() {}, info() {}}, URL, setTimeout, clearTimeout});
    const player = Object.create(window._mpvVideoPlayer.prototype);
    Object.assign(player, {_playMethod: playMethod, _currentPlayOptions: {mediaSource: {MediaStreams: streams}}});
    return {player, chosen};
}

test('the original file keeps the place of each track', () => {
    for (const method of ['DirectPlay', 'DirectStream']) {
        const {player, chosen} = setup(method);
        for (const index of [1, 2, 3, -1]) player.setAudioStreamIndex(index);
        assert.deepEqual(chosen, [1, 2, 3, -1]);
    }
});
test('a transcoded stream has only the chosen track', () => {
    const {player, chosen} = setup('Transcode');
    for (const index of [1, 2, 3, -1]) player.setAudioStreamIndex(index);
    assert.deepEqual(chosen, [1, 1, 1, -1]);
    assert.equal(player.getAudioTrackNumber(streams, 2, 'Transcode'), 1);
    assert.equal(player.getAudioTrackNumber(streams, 2, 'DirectPlay'), 2);
});
test('a track chosen in the player goes through the website, which restarts a transcoded stream', () => {
    const {player, chosen} = setup('Transcode'), asked = [];
    const full = new (player.constructor)({dashboard: {default: {setBackdropTransparency() {}}}, playbackManager: {setAudioStreamIndex: (index, target) => asked.push([index, target])}});
    full.onAudioStreamRequested('3');
    assert.equal(asked.length, 1);
    assert.equal(asked[0][0], 3);
    assert.equal(asked[0][1], full);
    assert.deepEqual(chosen, []);
});
