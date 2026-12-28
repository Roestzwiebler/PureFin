// PureFin: Version & GitHub Release update checker (accessible from the gear menu).
(function (global) {
    'use strict';
    const REPO = 'Roestzwiebler/PureFin';
    const API_URL = `https://api.github.com/repos/${REPO}/releases?per_page=30`;
    const RELEASES_URL = `https://github.com/${REPO}/releases/latest`;
    const CACHE_KEY = 'purefin_update_cache_v2';
    const CACHE_TTL_MS = 12 * 60 * 60 * 1000;
    const RETRY_MS = 2 * 60 * 1000; // GitHub allows 60 requests an hour without an account.
    const TIMEOUT_MS = 20 * 1000;

    let dialog = null, style = null;
    let pending = null, blockedUntil = 0, retryTimer = 0;
    const t = (key, vars) => (typeof global.purefinT === 'function' ? global.purefinT(key, vars) : key);
    const version = () => String(global.jmpInfo?.version || global.__tigerestBootstrap?.version || '').trim();
    const build = () => String(global.jmpInfo?.buildNumber || global.__tigerestBootstrap?.buildNumber || '').trim();

    function parseVersion(raw) {
        const clean = String(raw || '').trim().replace(/^v/i, '');
        const [core, suffix = ''] = clean.split('-', 2);
        const nums = core.split('.').map(n => parseInt(n, 10) || 0);
        while (nums.length < 4) nums.push(0);
        const revMatch = suffix.match(/(\d+)/);
        const rev = revMatch ? parseInt(revMatch[1], 10) : 0;
        return [...nums.slice(0, 4), rev];
    }

    function isNewerVersion(latest, current) {
        if (!latest || !current) return false;
        const a = parseVersion(latest), b = parseVersion(current);
        for (let i = 0; i < a.length; i++) {
            if (a[i] !== b[i]) return a[i] > b[i];
        }
        return false;
    }

    // Published versions, newest first.
    function sortReleases(list) {
        return (Array.isArray(list) ? list : []).filter(release => release?.tag_name && !release.draft && !release.prerelease)
            .sort((a, b) => isNewerVersion(a.tag_name, b.tag_name) ? -1 : isNewerVersion(b.tag_name, a.tag_name) ? 1 : 0);
    }

    function syncBadge() {
        const btn = document.getElementById('tigerest-mpv-settings-button');
        if (btn) btn.classList.toggle('purefin-has-update', !!global.purefinLatestRelease?.isNewer);
    }

    function openExternal(url) {
        const target = url || RELEASES_URL;
        if (global.api?.system?.openExternalUrl) {
            Promise.resolve(global.api.system.openExternalUrl(target)).catch(() => global.open(target, '_blank'));
        } else {
            global.open(target, '_blank');
        }
    }

    async function fetchLatestRelease(force = false) {
        if (!force) {
            try {
                const cached = JSON.parse(localStorage.getItem(CACHE_KEY) || 'null');
                if (cached && (Date.now() - cached.checkedAt) < CACHE_TTL_MS) {
                    const info = { ...cached, isNewer: isNewerVersion(cached.tag, version()) };
                    global.purefinLatestRelease = info;
                    syncBadge();
                    return info;
                }
            } catch { /* ignore cache errors */ }
        }
        // One request at a time: whoever asks meanwhile gets the same answer.
        if (!pending) pending = requestLatestRelease().catch(error => {
            if (navigator.onLine !== false) blockedUntil = performance.now() + RETRY_MS;
            throw error;
        }).finally(() => { pending = null; });
        return pending;
    }

    async function requestLatestRelease() {
        const resp = await fetch(API_URL, { headers: { Accept: 'application/vnd.github+json' }, cache: 'no-store', signal: AbortSignal.timeout?.(TIMEOUT_MS) });
        if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
        const releases = sortReleases(await resp.json());
        const data = releases[0];
        if (!data) throw new Error('No release');
        const tag = String(data.tag_name).trim();
        const assets = Array.isArray(data.assets) ? data.assets : [];
        const apk = assets.find(a => /arm64-v8a.*\.apk$/i.test(a.name || '')) || assets.find(a => /\.apk$/i.test(a.name || ''));
        const info = {
            tag,
            // Newest first; the window shows those the installed version does not have yet.
            releases: releases.map(release => ({ tag: String(release.tag_name).trim(), body: String(release.body || '').trim() })),
            downloadUrl: apk?.browser_download_url || data.html_url || RELEASES_URL,
            releaseUrl: data.html_url || RELEASES_URL,
            checkedAt: Date.now(),
            isNewer: isNewerVersion(tag, version()),
        };
        try { localStorage.setItem(CACHE_KEY, JSON.stringify(info)); } catch { /* ignore */ }
        global.purefinLatestRelease = info;
        syncBadge();
        return info;
    }

    function createStyle() {
        if (style?.isConnected) return;
        style = document.createElement('style'); style.id = 'kino-version-style';
        style.textContent = `
          /* A modal dialog blocks taps on the page behind it, but not scrolling. */
          html:has(#kino-version-dialog[open]) body { overflow:hidden !important; }
          #kino-version-dialog, #kino-version-dialog .kino-update-notes { overscroll-behavior:contain; }
          #kino-version-dialog { box-sizing:border-box; width:min(460px,calc(100% - 32px)); max-height:calc(100dvh - 48px); overflow:auto; padding:24px; border:1px solid #1B365D; border-radius:18px; background:#13161d; color:#eceef2; font:15px/1.6 system-ui,sans-serif; color-scheme:dark; }
          #kino-version-dialog[open] { display:flex; flex-direction:column; }
          #kino-version-dialog > * { flex:none; }
          #kino-version-dialog::backdrop { background:rgba(5,10,18,.84); backdrop-filter:blur(6px); }
          #kino-version-dialog h2 { margin:0 0 8px; font-size:21px; color:var(--tgs-accent, #38D9FF); }
          #kino-version-dialog p { margin:8px 0; white-space:pre-wrap; overflow-wrap:anywhere; }
          #kino-version-dialog .kino-update-status { margin-top:12px; padding:10px 12px; border-radius:10px; background:rgba(56,217,255,.08); border:1px solid rgba(56,217,255,.22); font-size:14px; }
          #kino-version-dialog .kino-update-notes { flex:0 1 auto; min-height:96px; box-sizing:border-box; margin-top:12px; padding:12px; max-height:50dvh; overflow:auto; border-radius:10px; background:linear-gradient(#1c1f26,#1c1f26) 0 100%/100% 34px no-repeat local,linear-gradient(transparent,rgba(0,0,0,.6)) 0 100%/100% 30px no-repeat scroll,#1c1f26; border:1px solid rgba(255,255,255,.09); font-size:13.5px; line-height:1.5; overflow-wrap:anywhere; color:#d5dce6; }
          #kino-version-dialog .kino-update-notes > :first-child { margin-top:0; }
          #kino-version-dialog .kino-update-notes > :last-child { margin-bottom:0; }
          #kino-version-dialog .kino-update-notes h3 { margin:20px 0 8px; padding-top:14px; border-top:1px solid rgba(255,255,255,.12); font-size:16px; font-weight:700; color:#fff; }
          #kino-version-dialog .kino-update-notes > h3:first-child { padding-top:0; border-top:0; }
          #kino-version-dialog .kino-update-notes h4 { margin:12px 0 6px; font-size:14.5px; font-weight:650; color:var(--tgs-accent, #38D9FF); }
          #kino-version-dialog .kino-update-notes ul { margin:0 0 8px; padding-left:18px; }
          #kino-version-dialog .kino-update-notes li { margin:0 0 8px; }
          #kino-version-dialog .kino-update-notes strong { color:#fff; font-weight:650; }
          #kino-version-dialog .kino-update-notes a { color:var(--tgs-accent, #38D9FF); }
          #kino-version-dialog .kino-actions { display:flex; flex-wrap:wrap; gap:10px; margin-top:18px; }
          @media (max-height:480px) { #kino-version-dialog { max-height:calc(100dvh - 24px); padding:14px 20px; } #kino-version-dialog .kino-actions { margin-top:12px; } }
          #kino-version-dialog button { font:inherit; min-height:44px; padding:9px 16px; border-radius:9px; border:1px solid #48505d; background:#242a35; color:#ecedf2; cursor:pointer; }
          #kino-version-dialog button:first-child { background:var(--tgs-accent, #38D9FF); border-color:var(--tgs-accent, #38D9FF); color:#050D1D; font-weight:650; }`;
        document.head.appendChild(style);
    }

    // **bold**, `code` and [links](https://…) of one line. Everything stays text: no HTML is parsed.
    function renderInline(parent, line) {
        const pattern = /\*\*(.+?)\*\*|`([^`]+)`|\[([^\]]+)\]\((https:\/\/[^\s)]+)\)/g;
        let end = 0;
        for (const match of line.matchAll(pattern)) {
            if (match.index > end) parent.append(line.slice(end, match.index));
            const node = document.createElement(match[1] ? 'strong' : match[2] ? 'code' : 'a');
            node.textContent = match[1] || match[2] || match[3];
            if (match[4]) {
                node.href = match[4];
                node.addEventListener('click', event => { event.preventDefault(); openExternal(match[4]); });
            }
            parent.append(node);
            end = match.index + match[0].length;
        }
        if (end < line.length) parent.append(line.slice(end));
    }

    // The part of Markdown the release notes use: headings, lists and paragraphs.
    function renderNotes(body, tag) {
        const nodes = [];
        let list = null, paragraph = null;
        for (const raw of String(body || '').split(/\r?\n/)) {
            const line = raw.trim();
            const heading = line.match(/^#{1,6}\s+(.+)$/), item = line.match(/^[-*]\s+(.+)$/);
            if (!item) list = null;
            if (!line || heading || item) paragraph = null;
            if (!line) continue;
            if (heading) {
                // The version is already named above the notes.
                if (!nodes.length && tag && heading[1].toLowerCase().includes(tag.toLowerCase())) continue;
                const node = document.createElement('h4'); renderInline(node, heading[1]); nodes.push(node);
            } else if (item) {
                if (!list) { list = document.createElement('ul'); nodes.push(list); }
                const node = document.createElement('li'); renderInline(node, item[1]); list.append(node);
            } else {
                if (paragraph) paragraph.append(' ');
                else { paragraph = document.createElement('p'); nodes.push(paragraph); }
                renderInline(paragraph, line);
            }
        }
        return nodes;
    }

    // The notes of every version since the installed one. A single one needs no title of its own.
    function renderMissedNotes(releases, current) {
        const missed = (releases || []).filter(release => release.body && isNewerVersion(release.tag, current));
        return missed.flatMap(release => {
            const nodes = renderNotes(release.body, release.tag);
            if (missed.length < 2) return nodes;
            const title = document.createElement('h3'); title.textContent = release.tag;
            return [title, ...nodes];
        });
    }

    function renderDialog(stateText, releaseInfo, checking) {
        dialog.replaceChildren();
        const title = document.createElement('h2'); title.textContent = 'PureFin';
        const text = document.createElement('p');
        text.textContent = [
            `Version ${version() || '—'}`,
            build() ? `Build ${build()}` : ''
        ].filter(Boolean).join('\n');

        const status = document.createElement('div');
        status.className = 'kino-update-status';
        status.textContent = stateText;

        const missed = releaseInfo?.isNewer ? renderMissedNotes(releaseInfo.releases, version()) : [];
        const notes = missed.length ? document.createElement('div') : null;
        if (notes) {
            notes.className = 'kino-update-notes';
            notes.append(...missed);
        }

        const actions = document.createElement('div'); actions.className = 'kino-actions';
        if (releaseInfo?.isNewer) {
            const dl = document.createElement('button'); dl.type = 'button'; dl.textContent = t('update.download');
            dl.addEventListener('click', () => { openExternal(releaseInfo.downloadUrl); dialog.close(); });
            actions.append(dl);
        } else {
            const checkBtn = document.createElement('button'); checkBtn.type = 'button';
            checkBtn.textContent = checking ? t('update.checking') : t('update.check');
            checkBtn.disabled = !!checking;
            checkBtn.addEventListener('click', () => runDialogCheck(true));
            actions.append(checkBtn);
        }
        const close = document.createElement('button'); close.type = 'button'; close.textContent = t('common.close');
        close.addEventListener('click', () => dialog.close());
        actions.append(close);

        if (notes) dialog.append(title, text, status, notes, actions);
        else dialog.append(title, text, status, actions);
    }

    async function runDialogCheck(force) {
        renderDialog(t('update.checking'), null, true);
        try {
            const info = await fetchLatestRelease(force);
            if (info.isNewer) {
                renderDialog(t('update.newVersion', { tag: info.tag }), info, false);
            } else {
                renderDialog(t('update.upToDate'), info, false);
            }
        } catch {
            renderDialog(t('update.unavailable'), null, false);
        }
    }

    function ensureDialog() {
        createStyle();
        if (!dialog) {
            dialog = document.createElement('dialog'); dialog.id = 'kino-version-dialog';
            dialog.addEventListener('click', event => { if (event.target === dialog) dialog.close(); });
        }
        if (!dialog.isConnected && document.body) document.body.appendChild(dialog);
        return dialog;
    }

    function open() {
        const d = ensureDialog();
        if (!d.isConnected) return;
        if (!d.open) d.showModal();
        runDialogCheck(false);
    }

    global.purefinOpenVersionDialog = open;
    global.purefinUpdateNotes = { renderNotes, renderMissedNotes, sortReleases };

    // Silent check for the gear badge. Asks GitHub only when the last answer is older than CACHE_TTL_MS.
    function checkQuietly() {
        if (document.hidden) return; // Coming back to the front starts it again.
        if (pending) { pending.catch(checkQuietly); return; }
        clearTimeout(retryTimer);
        const wait = blockedUntil - performance.now();
        if (wait > 0) { retryTimer = setTimeout(checkQuietly, wait); return; }
        fetchLatestRelease(false).catch(() => {});
    }

    // The app can stay open for days, so checking once after loading is not enough.
    setTimeout(checkQuietly, 2500);
    document.addEventListener('visibilitychange', checkQuietly);
    global.addEventListener('online', checkQuietly);
})(window);
