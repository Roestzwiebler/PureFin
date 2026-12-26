// How the update window shows the release notes from GitHub.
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
vm.runInNewContext(source, {window, document: {createElement: tag => new Node(tag)}, setTimeout() {}});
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
