// PureFin: no hardcoded developer servers; only the user's own address.
const descriptions = {
    custom: purefinT('server.connectToYourOwnJellyfin'),
};
const el = id => document.getElementById(id);
let isConnecting = false;
let connectionGeneration = 0;
let mode = '';
const explicitChoice = /(?:^|[?&])choose=1(?:&|$)/.test(window.location.search || '');
let editingAddress = false;
let committingSelection = false;
// Clients that play local files (Windows and the Mac) open on a screen asking
// how the client will be used; the others go straight to the servers.
let usageAvailable = false;
// Remembered servers (native/serverHistory.js): the card being connected, the
// card whose address is being edited, and per-card connection errors.
let listConnecting = null;
let replacingKey = null;
const cardErrors = new Map();

// One screen shows at a time; none before the native API tells which is first.
const screens = {usage: 'usage-choice', local: 'local-choice', servers: 'server-choice', form: 'connect-form'};
function showScreen(name) {
    const names = Object.keys(screens), before = names.findIndex(screen => !el(screens[screen]).hidden);
    for (const [screen, id] of Object.entries(screens)) el(id).hidden = screen !== name;
    // The links under the page belong to the server screens; the local screen
    // has its own buttons.
    el('client-actions').hidden = !['servers', 'form'].includes(name);
    // The clients inject native/liveMotion.js; a later screen comes from the right, an earlier one from the left.
    const step = names.indexOf(name) - before;
    if (step) window.TigerestMotion?.enter(el(screens[name]), before < 0 ? {y: 14, time: 240} : {x: Math.sign(step) * 28, time: 240});
}

function cancelServerSwitch() {
    if (committingSelection) return;
    cancelConnection();
    if (explicitChoice && window.history.length > 1) window.history.back();
    else showChoices();
}
// Used by Android's hardware/gesture Back before WebView history handling.
window.tigerestServerSelectionBack = () => {
    if (committingSelection) return true;
    if (listConnecting) { cancelConnection(); return true; }
    if (!el('connect-form').hidden) { showChoices(); return true; }
    if (explicitChoice && window.history.length > 1) { cancelServerSwitch(); return true; }
    return false;
};
window.tigerestServerSelectionFailed = () => {
    committingSelection = false;
    showChoices();
    el('choice-description').textContent = purefinT('server.theServerPageCouldNot');
    return true;
};

async function editServerAddress() {
    const edit = window.tigerestAndroidApi?.system?.editServerAddress;
    if (!edit || editingAddress || isConnecting) return;
    editingAddress = true;
    try {
        const value = await edit(el('address').value);
        if (typeof value === 'string' && !el('connect-form').hidden) {
            el('address').value = value;
            el('connect-button').disabled = !value.trim();
        }
    } catch {
        el('connection-error').textContent = purefinT('server.couldNotOpenTheAddress');
        el('connection-error').hidden = false;
    } finally { editingAddress = false; }
}

function normalizeServer(input) {
    let value = (input || '').trim();
    if (!value) throw new Error(purefinT('server.pleaseEnterTheAddressOf'));
    if (!/^[a-z][a-z\d+.-]*:\/\//i.test(value)) value = 'http://' + value;
    let url;
    try { url = new URL(value); } catch { throw new Error(purefinT('server.invalidAddressPleaseEnterThe')); }
    if (!['http:', 'https:'].includes(url.protocol) || !url.hostname || url.username || url.password) {
        throw new Error(purefinT('server.pleaseUseAnHttpOr'));
    }
    return url.href;
}

function isTigerestDefaultServer(server) {
    return false;
}

function setConnecting(active) {
    isConnecting = active;
    el('address').disabled = active;
    el('spinner').hidden = !active;
    el('connect-button').disabled = active || !el('address').value.trim();
    el('connect-button').textContent = active ? purefinT('server.connecting') : purefinT('server.connect');
    el('connect-form').setAttribute('aria-busy', String(active));
}

function showManualConnection(address = '', error = '') {
    showScreen('form');
    el('title').textContent = purefinT('server.connectToAJellyfinServer');
    el('address').value = address;
    el('connection-error').textContent = error;
    el('connection-error').hidden = !error;
    el('connection-status').textContent = '';
    setConnecting(false);
    if (!window.tigerestAndroidApi?.system?.editServerAddress) el('address').focus();
}

function cancelConnection() {
    ++connectionGeneration;
    window.jmpCheckServerConnectivity.abort?.();
    window.api?.system.cancelServerConnectivity();
    setConnecting(false);
    if (listConnecting) { listConnecting = null; renderSavedServers(); }
}

function showChoices() {
    if (committingSelection) return;
    cancelConnection();
    replacingKey = null;
    showScreen('servers');
    el('choice-description').textContent = purefinT('server.chooseDescription');
    renderSavedServers();
}

// The first screen. Leaving the servers drops a connection still pending,
// like any other choice.
function showUsage() {
    if (committingSelection) return;
    cancelConnection();
    replacingKey = null;
    showScreen('usage');
}

function savedMode(address) {
    return address ? (isTigerestDefaultServer(address) ? 'tigerest' : 'custom') : '';
}

// The server in use before this choice (the startup target).
function currentServer() {
    const main = window.jmpInfo.settings.main, address = main.userWebClient || '';
    return {address, mode: main.serverConnectionMode || savedMode(address)};
}

function savedServers() {
    const main = window.jmpInfo.settings.main, current = currentServer();
    return window.TigerestServerHistory?.list(main.knownServers || '', {current: current.address, mode: current.mode}) || [];
}

function node(tag, className, text) {
    const element = document.createElement(tag);
    if (className) element.className = className;
    if (text) element.textContent = text;
    return element;
}

function displayAddress(address) {
    try {
        const url = new URL(address);
        return (url.protocol === 'https:' ? 'https://' : '') + url.host + url.pathname.replace(/\/$/, '');
    } catch { return address; }
}

// Self-hosted servers this profile has opened. Names come from the servers
// and are rendered as text only.
function renderSavedServers() {
    const servers = savedServers();
    const items = servers.filter(server => server.mode === 'custom').map(server => {
        const busy = listConnecting === server.key, error = cardErrors.get(server.key) || '';
        const label = server.name || displayAddress(server.address);
        const item = node('li', 'saved-server' + (server.current ? ' is-current' : ''));
        item.dataset.key = server.key;
        const open = node('button', 'saved-server-open');
        open.type = 'button';
        open.disabled = isConnecting || committingSelection;
        const kind = server.kind === 'jellyfin' ? 'Jellyfin' : server.kind === 'emby' ? 'Emby' : '';
        open.append(node('span', 'saved-server-name', label),
            node('span', 'saved-server-meta', [kind, server.name && displayAddress(server.address)].filter(Boolean).join(' · ') || purefinT('server.theServerTypeIsDetected')));
        if (server.current) open.append(node('span', 'saved-server-tag', purefinT('server.current')));
        open.setAttribute('aria-label', (server.current ? purefinT('server.connectToCurrent', { label }) : purefinT('server.connectTo', { label })));
        open.addEventListener('click', () => connectSaved(server));
        const status = node('p', 'saved-server-status' + (error ? ' is-error' : ''), busy ? purefinT('server.connecting') : error);
        status.setAttribute('role', error ? 'alert' : 'status');
        status.hidden = !busy && !error;
        const actions = node('div', 'saved-server-actions'), confirm = node('div', 'saved-server-confirm');
        confirm.hidden = true;
        const action = (text, handler, extra = '') => {
            const button = node('button', 'saved-server-action' + extra, text);
            button.type = 'button';
            button.disabled = isConnecting || committingSelection;
            button.addEventListener('click', handler);
            return button;
        };
        if (busy) {
            const cancel = action(purefinT('server.cancel'), () => cancelConnection());
            cancel.disabled = false;
            actions.append(cancel);
        } else {
            if (error) actions.append(action(purefinT('server.tryAgain'), () => connectSaved(server)));
            actions.append(action(purefinT('server.editAddress'), () => editSaved(server)));
        }
        // The current server is the startup target and cannot be removed.
        if (!server.current && !busy) {
            const remove = action(purefinT('server.remove'), () => { actions.hidden = true; confirm.hidden = false; keep.focus(); }, ' is-danger');
            const keep = action(purefinT('server.keep'), () => { confirm.hidden = true; actions.hidden = false; remove.focus(); });
            confirm.append(node('p', '', purefinT('server.confirmRemoveMessage', { label })),
                action(purefinT('server.confirmRemoval'), () => forgetSaved(server.key), ' is-danger'), keep);
            actions.append(remove);
        }
        item.append(open, status, actions, confirm);
        return item;
    });
    const list = el('saved-server-list'), first = !list.childElementCount;
    const fill = () => { list.replaceChildren(...items); el('saved-servers').hidden = !items.length; };
    // A removed server leaves a gap; the others close it.
    if (first || !window.TigerestMotion) fill();
    else window.TigerestMotion.flow(list, item => item.dataset.key, fill);
    if (first) window.TigerestMotion?.arrive(list.children);
}

function connectSaved(server) {
    if (isConnecting || committingSelection) return;
    mode = 'custom';
    replacingKey = null;
    cardErrors.delete(server.key);
    return connectServers([server.address], {card: server.key, mode: 'custom', replacing: null});
}

function editSaved(server) {
    if (isConnecting || committingSelection) return;
    mode = 'custom';
    cardErrors.delete(server.key);
    showManualConnection(server.address);
    replacingKey = server.key;
}

function forgetSaved(key) {
    const main = window.jmpInfo.settings.main;
    cardErrors.delete(key);
    main.knownServers = window.TigerestServerHistory.forget(main.knownServers || '', key);
    renderSavedServers();
    const next = el('saved-server-list').querySelector?.('.saved-server-open');
    (next || el('choose-custom')).focus();
}

// Each attempt keeps the mode and replaced record it started with; any later
// choice, Back or cancel bumps the generation so this attempt's answer is ignored.
async function connectServers(servers, {card = null, mode: attemptMode = mode, replacing = replacingKey} = {}) {
    if (isConnecting) return;
    const generation = ++connectionGeneration;
    setConnecting(true);
    if (card) { listConnecting = card; renderSavedServers(); }
    el('connection-error').hidden = true;
    let error = '';
    for (const input of [...new Set(servers)]) {
        if (generation !== connectionGeneration) return;
        try {
            const server = normalizeServer(input);
            el('address').value = server;
            el('connection-status').textContent = purefinT('server.connectingTo', { server });
            const resolvedUrl = await window.jmpCheckServerConnectivity(server);
            if (generation !== connectionGeneration) return;
            if (window.api.system.finishServerSelection) {
                // Native code owns the settings/navigation transaction and its
                // rollback. A cancel must not split those two operations. The
                // remembered list is committed only once the server page loads.
                committingSelection = true;
                const main = window.jmpInfo.settings.main;
                const remembered = window.TigerestServerHistory && 'knownServers' in main
                    ? window.TigerestServerHistory.remember(main.knownServers || '', {mode: attemptMode, address: server, replacing, current: currentServer()}) : '';
                const accepted = await window.api.system.finishServerSelection(server, attemptMode, resolvedUrl, remembered);
                if (accepted === false) throw new Error(purefinT('server.couldNotChangeTheServer'));
                return;
            }
            // Keep the address and external port chosen by this user.
            window.jmpInfo.settings.main.userWebClient = server;
            window.jmpInfo.settings.main.serverConnectionMode = attemptMode;
            window.location = resolvedUrl;
            return;
        } catch (failure) {
            committingSelection = false;
            if (generation !== connectionGeneration) return;
            error = failure.message || purefinT('server.cannotReachTheServer');
        }
    }
    const message = purefinT('server.connectionErrorDetail', { error });
    if (card) {
        // A saved server that is offline keeps its card and the rest of the list.
        cardErrors.set(card, message);
        setConnecting(false);
        listConnecting = null;
        renderSavedServers();
        return;
    }
    showManualConnection(el('address').value, message);
}

async function chooseMode(selected) {
    if (committingSelection) return;
    // A new choice supersedes any connection still pending, e.g. a saved card.
    cancelConnection();
    mode = selected;
    replacingKey = null;
    const saved = window.jmpInfo.settings.main.userWebClient || '';
    showManualConnection(mode === 'custom' && !isTigerestDefaultServer(saved) ? saved : '');
}

for (const selected of ['custom']) {
    const button = el(`choose-${selected}`);
    button.addEventListener('click', () => chooseMode(selected));
    for (const event of ['mouseenter', 'focus']) {
        button.addEventListener(event, () => { el('choice-description').textContent = descriptions[selected]; });
    }
}
el('connect-form').addEventListener('submit', event => {
    event.preventDefault();
    if (!isConnecting) return connectServers([el('address').value]);
});
el('address').addEventListener('input', () => {
    if (!isConnecting) el('connect-button').disabled = !el('address').value.trim();
});
el('back-button').addEventListener('click', showChoices);
// A screen the user opens takes the focus on its heading, so the keyboard
// continues from that screen instead of from the control that just went away.
el('choose-local').addEventListener('click', () => { showScreen('local'); el('local-title').focus(); });
el('choose-server').addEventListener('click', () => { showChoices(); el('choice-title').focus(); });
for (const id of ['local-back-button', 'server-back-button']) {
    el(id).addEventListener('click', () => { showUsage(); el('usage-title').focus(); });
}
el('cancel-switch-button').addEventListener('click', cancelServerSwitch);
el('address').addEventListener('click', editServerAddress);
el('address').addEventListener('keydown', event => {
    if (window.tigerestAndroidApi?.system?.editServerAddress && ['Enter', ' '].includes(event.key)) {
        event.preventDefault(); editServerAddress();
    }
});
for (const id of ['offline-button', 'open-offline-media']) el(id).addEventListener('click', () => window.tigerestOpenOfflineLibrary());
for (const id of ['local-files-button', 'open-local-files']) el(id).addEventListener('click', () => window.tigerestOpenLocalFiles?.());
el('settings-button').addEventListener('click', () => window.tigerestOpenMpvSettings?.('main'));
document.addEventListener('keydown', event => {
    if (committingSelection && event.key === 'Escape') { event.preventDefault(); return; }
    if (event.key === 'Escape' && listConnecting) {
        event.preventDefault();
        cancelConnection();
    } else if (event.key === 'Escape' && isConnecting) {
        event.preventDefault();
        cancelConnection();
        showManualConnection(el('address').value);
    }
});

(async () => {
    // A server switch and the mobile clients always start on the servers. The
    // desktop's first screen depends on the native API: only the logo shows
    // until it answers.
    const mobile = !!window.tigerestAndroidApi || !!window.tigerestIPadApi;
    showScreen(explicitChoice || mobile ? 'servers' : '');
    el('choose-custom').disabled = true;
    await window.apiPromise;
    el('choose-custom').disabled = false;
    usageAvailable = !!window.tigerestLocalPlayerAvailable?.();
    el('server-back-button').hidden = !usageAvailable;
    el('cancel-switch-button').hidden = !explicitChoice || window.history.length < 2;
    el('local-files-button').hidden = !usageAvailable;
    // The Mac's file panel has no address bar: a share is connected in Finder first.
    const mac = window.api.system.isMacos === true;
    el('share-help-windows').hidden = mac;
    el('share-help-mac').hidden = !mac;
    // Before a server page there is no other way into the desktop settings.
    el('settings-button').hidden = !window.tigerestOpenMpvSettings || mobile;
    if (window.tigerestAndroidApi?.system?.editServerAddress) {
        el('address').readOnly = true;
        el('address').setAttribute('aria-haspopup', 'dialog');
    }
    const main = window.jmpInfo.settings.main;
    const saved = main.userWebClient || '';
    mode = main.serverConnectionMode || savedMode(saved);
    renderSavedServers();
    if (await window.api.system.takeServerSelectionError?.()) {
        return window.tigerestServerSelectionFailed();
    }
    if (explicitChoice) return showChoices();
    // Opened with a video file, the client is a local player: no server
    // connects until the user chooses one.
    if (await window.api.system.startedWithLocalFiles?.()) {
        if (usageAvailable) {
            el('local-notice').hidden = false;
            return showScreen('local');
        }
        showChoices();
        el('choice-description').textContent = purefinT('server.theAppIsRunningAs');
        return;
    }
    if (mode === 'tigerest') mode = '';
    if (mode !== 'custom') return usageAvailable ? showUsage() : showChoices();
    main.serverConnectionMode = mode;
    showManualConnection(saved);
    if (saved) await connectServers([saved]);
})();
