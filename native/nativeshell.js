window.tigerestSwitchServer = async function () {
    const api = window.api || await window.apiPromise;
    if (api?.system?.openServerSettings) return api.system.openServerSettings();
    // A deliberate switch bypasses saved-server auto-connect without deleting it.
    window.location.href = window.jmpInfo.scriptPath + '/find-webclient.html?choose=1';
};

const features = [
    "filedownload",
    "displaylanguage",
    "htmlaudioautoplay",
    "htmlvideoautoplay",
    "externallinks",
    "clientsettings",
    "multiserver",
    "exitmenu",
    "remotecontrol",
    "fullscreenchange",
    "filedownload",
    "remotevideo",
    "displaymode",
    "screensaver",
    "fileinput"
].filter(feature => !window.tigerestAndroidApi || !['fullscreenchange'].includes(feature));

// Jellyfin's web client loads these window plugins; Emby loads the same features
// as AMD modules registered by embycompat.js.
const getPlugins = () => {
    const basePlugins = [
        'inputPlugin',
        ...((window.tigerestAndroidApi || (window.jmpInfo?.capabilities?.selfUpdate === false && window.jmpInfo?.capabilities?.updateCheck !== true)) ? [] : ['updatePlugin']),
        'tigerestJellyfinPlugin'
    ];

    const mpvEnabled = jmpInfo.settings?.main?.enableMPV !== false;
    if (mpvEnabled) {
        return [
            'mpvVideoPlayer',
            'mpvAudioPlayer',
            ...basePlugins
        ];
    }

    return basePlugins;
};

const plugins = getPlugins();

// Plugins are bundled, return class directly
for (const plugin of plugins) {
    window[plugin] = () => {
        return window["_" + plugin];
    };
}

window.NativeShell = {
    openUrl(url, target) {
        window.api.system.openExternalUrl(url);
    },

    downloadFile(downloadInfo) {
        if (window.tigerestAndroidApi) {
            const item = downloadInfo?.item;
            const src = item?.MediaSources?.[0];
            const pathName = (item?.FileName || src?.Path || item?.Path || '').split(/[\\/]/).pop() || '';
            const ext = (src?.Container || item?.Container || '').split(',')[0].trim();
            const fallbackName = pathName || (downloadInfo?.title ? (ext ? `${downloadInfo.title}.${ext}` : downloadInfo.title) : '');
            return window.api.system.startDownload({
                url: downloadInfo?.url || '',
                fileName: downloadInfo?.fileName || downloadInfo?.filename || fallbackName,
                title: downloadInfo?.title || item?.Name || ''
            });
        }
        // Jellyfin passes its item with the download. Resolve it the way an
        // Emby download is resolved, so both get the same name and library.
        if (downloadInfo?.item && downloadInfo.url && window.tigerestEnqueueDownload) {
            return window.tigerestEnqueueDownload(downloadInfo.url);
        }
        return window.api.system.startDownload(downloadInfo);
    },

    // Jellyfin 12 lists this in the user menu when the app supports downloadmanagement.
    openDownloadManager() {
        window.tigerestOpenOfflineLibrary?.();
    },

    openClientSettings() {
        openTigerestSettings('main');
    },

    openMpvSettings() {
        openTigerestSettings('mpv');
    },

    openOfflineLibrary() {
        window.tigerestOpenOfflineLibrary();
    },

    getPlugins() {
        return plugins;
    }
};

// mpv plays all of these; Emby sends them untouched and transcodes anything else to mp3.
const EMBY_DIRECT_AUDIO_CONTAINERS = 'mp3,flac,aac,m4a,m4b,mp4,alac,ogg,oga,opus,webma,webm,wav,aif,aiff,wma,asf,ape,wv,tta,mpc,mka,dsf,dff,ac3,eac3,dts,mp2';

function getDeviceProfile() {
    const CodecProfiles = [];

    if (jmpInfo.settings.video.force_transcode_dovi) {
        CodecProfiles.push({
            'Type': 'Video',
            'Conditions': [
                {
                    'Condition': 'NotEquals',
                    'Property': 'VideoRangeType',
                    'Value': 'DOVI'
                }
            ]
        });
    }

    if (jmpInfo.settings.video.force_transcode_hdr) {
        CodecProfiles.push({
            'Type': 'Video',
            'Conditions': [
                {
                    'Condition': 'Equals',
                    'Property': 'VideoRangeType',
                    'Value': 'SDR'
                }
            ]
        });
    }

    if (jmpInfo.settings.video.force_transcode_hi10p) {
        CodecProfiles.push({
            'Type': 'Video',
            'Conditions': [
                {
                    'Condition': 'LessThanEqual',
                    'Property': 'VideoBitDepth',
                    'Value': '8',
                }
            ]
        });
    }

    if (jmpInfo.settings.video.force_transcode_hevc) {
        CodecProfiles.push({
            'Type': 'Video',
            'Codec': 'hevc',
            'Conditions': [
                {
                    'Condition': 'Equals',
                    'Property': 'Width',
                    'Value': '0',
                }
            ],
        });
        CodecProfiles.push({
            'Type': 'Video',
            'Codec': 'h265',
            'Conditions': [
                {
                    'Condition': 'Equals',
                    'Property': 'Width',
                    'Value': '0',
                }
            ],
        });
    }

    if (jmpInfo.settings.video.force_transcode_av1) {
        CodecProfiles.push({
            'Type': 'Video',
            'Codec': 'av1',
            'Conditions': [
                {
                    'Condition': 'Equals',
                    'Property': 'Width',
                    'Value': '0',
                }
            ],
        });
    }

    if (jmpInfo.settings.video.force_transcode_4k) {
        CodecProfiles.push({
            'Type': 'Video',
            'Conditions': [
                {
                    'Condition': 'LessThanEqual',
                    'Property': 'Width',
                    'Value': '1920',
                },
                {
                    'Condition': 'LessThanEqual',
                    'Property': 'Height',
                    'Value': '1080',
                }
            ]
        });
    }

    // Emby plays every audio item (music, theme songs) through Audio/<id>/universal
    // and lists the containers it may send as they are, so it needs them named.
    // A Container-less profile direct plays everything on Jellyfin; it stays there.
    const DirectPlayProfiles = [
        window.TigerestServer?.isJellyfin?.() ? { 'Type': 'Audio' } : { 'Type': 'Audio', 'Container': EMBY_DIRECT_AUDIO_CONTAINERS },
        { 'Type': 'Photo' }
    ];

    if (!jmpInfo.settings.video.always_force_transcode) {
        DirectPlayProfiles.push({ 'Type': 'Video' });
    }

    return {
        'Name': 'PureFin',
        'MaxStaticBitrate': 1000000000,
        'MusicStreamingTranscodingBitrate': 1280000,
        'TimelineOffsetSeconds': 5,
        'TranscodingProfiles': [
            // Emby reads the Audio + Streaming entry's container for every audio
            // item; without it a series page with a theme song fails to play.
            { 'Type': 'Audio', 'Context': 'Streaming', 'Container': 'mp3', 'AudioCodec': 'mp3', 'Protocol': 'http' },
            {
                'Container': 'ts',
                'Type': 'Video',
                'Protocol': 'hls',
                'AudioCodec': 'aac,mp3,ac3,opus,vorbis',
                'VideoCodec': jmpInfo.settings.video.allow_transcode_to_hevc
                    ? (
                        jmpInfo.settings.video.prefer_transcode_to_h265
                            ? 'h265,hevc,h264,mpeg4,mpeg2video'
                            : 'h264,h265,hevc,mpeg4,mpeg2video'
                    )
                    : 'h264,mpeg4,mpeg2video',
                'MaxAudioChannels': jmpInfo.settings.audio.channels === "2.0" ? '2' : '6'
            },
            { 'Container': 'jpeg', 'Type': 'Photo' }
        ],
        DirectPlayProfiles,
        'ResponseProfiles': [],
        'ContainerProfiles': [],
        CodecProfiles,
        'SubtitleProfiles': [
            { 'Format': 'srt', 'Method': 'External' },
            { 'Format': 'srt', 'Method': 'Embed' },
            { 'Format': 'ass', 'Method': 'External' },
            { 'Format': 'ass', 'Method': 'Embed' },
            { 'Format': 'sub', 'Method': 'Embed' },
            { 'Format': 'sub', 'Method': 'External' },
            { 'Format': 'ssa', 'Method': 'Embed' },
            { 'Format': 'ssa', 'Method': 'External' },
            { 'Format': 'smi', 'Method': 'Embed' },
            { 'Format': 'smi', 'Method': 'External' },
            { 'Format': 'pgssub', 'Method': 'Embed' },
            { 'Format': 'dvdsub', 'Method': 'Embed' },
            { 'Format': 'dvbsub', 'Method': 'Embed' },
            { 'Format': 'pgs', 'Method': 'Embed' }
        ]
    };
}

async function createApi() {
    // Can't append script until document exists
    if (document.readyState === 'loading') {
        await new Promise(resolve => document.addEventListener('DOMContentLoaded', resolve, {once: true}));
    }

    if (window.tigerestIPadApi) return window.tigerestIPadApi;
    if (window.tigerestAndroidApi) return window.tigerestAndroidApi;

    const channel = await new Promise((resolve) => {
        /*global QWebChannel */
        new QWebChannel(window.qt.webChannelTransport, resolve);
    });
    return channel.objects;
}

const sectionsFromStorage = window.sessionStorage.getItem('sections');
if (sectionsFromStorage) {
    jmpInfo.sections = JSON.parse(sectionsFromStorage);
}

let rawSettings = {};
Object.assign(rawSettings, jmpInfo.settings);
const settingsFromStorage = window.sessionStorage.getItem('settings');
if (settingsFromStorage) {
    // Keep sections added since this server was last opened.
    Object.assign(rawSettings, JSON.parse(settingsFromStorage));
    Object.assign(jmpInfo.settings, rawSettings);
}

const settingsDescriptionsFromStorage = window.sessionStorage.getItem('settingsDescriptions');
if (settingsDescriptionsFromStorage) {
    jmpInfo.settingsDescriptions = JSON.parse(settingsDescriptionsFromStorage);
}

jmpInfo.settingsDescriptionsUpdate = [];
jmpInfo.settingsUpdate = [];
window.apiPromise = createApi().then(async api => {
    // Jellyfin constructs its plugins synchronously while these native reads
    // are in flight. Publish the ready bridge before refreshing saved settings.
    window.api = api;
    // Native selection can commit/roll back while this origin is unloaded.
    // Both the injected bootstrap and this origin's cache may be stale.
    if (api.settings.value) {
        for (const key of ['userWebClient', 'serverConnectionMode']) {
            const value = await api.settings.value('main', key);
            if (typeof value === 'string') rawSettings.main[key] = value;
        }
        // Hosts without the remembered-server setting keep working without it.
        if ('knownServers' in rawSettings.main) {
            try {
                const value = await api.settings.value('main', 'knownServers');
                if (typeof value === 'string') rawSettings.main.knownServers = value;
            } catch (error) { console.warn('Remembered servers are unavailable'); }
        }
        // Every origin has its own bootstrap/session snapshot, but reordering a
        // folder writes the layout map for ALL servers. Read the current map
        // (including a reset to "") before the gallery can edit it.
        if (rawSettings.home) {
            await Promise.all(Object.keys(rawSettings.home).map(async key => {
                try {
                    const value = await api.settings.value('home', key);
                    if (typeof value === typeof rawSettings.home[key] && value != null) rawSettings.home[key] = value;
                } catch (error) { /* Older hosts may not expose every home setting. */ }
            }));
        }
        // The app theme is shared between servers. This origin may still have
        // a colour from before the user changed it on a different server.
        if (rawSettings.appearance && 'accent' in rawSettings.appearance) {
            try {
                const value = await api.settings.value('appearance', 'accent');
                if (typeof value === 'string') rawSettings.appearance.accent = tigerestAccentValue(value);
            } catch (error) { /* Older hosts can still use the injected value. */ }
        }
        if (rawSettings.appearance && 'builtInTheme' in rawSettings.appearance) {
            try {
                const value = await api.settings.value('appearance', 'builtInTheme');
                if (typeof value === 'boolean') {
                    rawSettings.appearance.builtInTheme = value;
                    try { window.localStorage.setItem('purefin_builtInTheme', String(value)); } catch {}
                }
            } catch (error) { /* Older hosts can still use the injected value. */ }
        }
        if (rawSettings.appearance && 'motion' in rawSettings.appearance) {
            try {
                const value = await api.settings.value('appearance', 'motion');
                if (typeof value === 'string') rawSettings.appearance.motion = value;
            } catch (error) { /* As above. */ }
        }
        window.sessionStorage.setItem('settings', JSON.stringify(rawSettings));
    }
    return api;
});
window.initCompleted = new Promise(async (resolve) => {
    window.api = await window.apiPromise;
    const settingUpdate = (section, key) => (
        (data) => {
            rawSettings[section][key] = data;
            window.sessionStorage.setItem("settings", JSON.stringify(rawSettings));
            return window.api.settings.setValue(section, key, data);
        }
    );
    const setSetting = (section, key) => {
        Object.defineProperty(jmpInfo.settings[section], key, {
            set: settingUpdate(section, key),
            get: () => rawSettings[section][key]
        });
    };
    for (const settingGroup of Object.keys(rawSettings)) {
        jmpInfo.settings[settingGroup] = {};
        for (const setting of Object.keys(rawSettings[settingGroup])) {
            setSetting(settingGroup, setting, jmpInfo.settings[settingGroup][setting]);
        }
    }
    window.api.settings.sectionValueUpdate.connect(
        (section, data) => {
            Object.assign(rawSettings[section], data);
            if (section === 'appearance' && 'builtInTheme' in data) {
                if (window.__tigerestBootstrap?.settings?.appearance) window.__tigerestBootstrap.settings.appearance.builtInTheme = Boolean(data.builtInTheme);
                try { window.localStorage.setItem('purefin_builtInTheme', String(Boolean(data.builtInTheme))); } catch {}
            }
            for (const callback of jmpInfo.settingsUpdate) {
                try {
                    callback(section, data);
                } catch (e) {
                    console.error("Update handler failed:", e);
                }
            }

            // Settings will be outdated if page reloads, so save them to session storage
            window.sessionStorage.setItem("settings", JSON.stringify(rawSettings));
        }
    );
    window.api.settings.groupUpdate.connect(
        (section, data) => {
            jmpInfo.settingsDescriptions[section] = data.settings;
            for (const callback of jmpInfo.settingsDescriptionsUpdate) {
                try {
                    callback(section, data);
                } catch (e) {
                    console.error("Description update handler failed:", e);
                }
            }

            // Settings will be outdated if page reloads, so save them to session storage
            window.sessionStorage.setItem("settingsDescriptions", JSON.stringify(jmpInfo.settingsDescriptions));
        }
    );

    // Sync cursor visibility with jellyfin-web's mouse idle state
    const observer = new MutationObserver((mutations) => {
        for (const mutation of mutations) {
            if (mutation.attributeName === 'class') {
                const isIdle = document.body.classList.contains('mouseIdle');
                window.api.window.setCursorVisibility(!isIdle);
            }
        }
    });
    observer.observe(document.body, { attributes: true, attributeFilter: ['class'] });

    resolve();
});

window.NativeShell.AppHost = {
    init() {
        return Promise.resolve({
            deviceName: jmpInfo.deviceName,
            appName: "PureFin",
            appVersion: jmpInfo.version
        });
    },
    getDefaultLayout() {
        return jmpInfo.mode;
    },
    supports(command) {
        const feature = String(command).toLowerCase();
        // Only Jellyfin opens the offline library from its own user menu.
        if (feature === 'downloadmanagement') return !window.tigerestAndroidApi && features.includes('filedownload') && !!window.TigerestServer?.isJellyfin();
        return features.includes(feature);
    },
    getDeviceProfile,
    getSyncProfile: getDeviceProfile,
    appName() {
        return "PureFin";
    },
    appVersion() {
        return jmpInfo.version;
    },
    deviceName() {
        return jmpInfo.deviceName;
    },
    exit() {
        window.api.system.exit();
    }
};

async function showLegacySettingsModal() {
    await initCompleted;

    const tooltipCSS = `
        .tooltip {
            position: relative;
            display: inline-block;
            margin-left: 0.5rem;
            font-size: 18px;
            vertical-align: sub;
        }

        .tooltip .tooltip-text {
            visibility: hidden;
            width: max-content;
            max-width: 40em;
            background-color: black;
            color: white;
            text-align: left;
            position: absolute;
            z-index: 1;
            border-radius: 6px;
            padding: 5px;
            top: -4px;
            left: 25px;
            border: solid 1px grey;
            font-size: 12px;
        }

        .tooltip:hover .tooltip-text {
            visibility: visible;
        }`;

    var style = document.createElement('style')
    style.innerText = tooltipCSS
    document.head.appendChild(style)

    const modalContainer = document.createElement("div");
    modalContainer.className = "dialogContainer";
    modalContainer.style.backgroundColor = "rgba(0,0,0,0.5)";
    modalContainer.addEventListener("click", e => {
        if (e.target == modalContainer) {
            modalContainer.remove();
        }
    });
    document.body.appendChild(modalContainer);

    const modalContainer2 = document.createElement("div");
    modalContainer2.className = "focuscontainer dialog dialog-fixedSize dialog-small formDialog opened";
    modalContainer.appendChild(modalContainer2);

    const modalHeader = document.createElement("div");
    modalHeader.className = "formDialogHeader";
    modalContainer2.appendChild(modalHeader);

    const title = document.createElement("h3");
    title.className = "formDialogHeaderTitle";
    title.textContent = "Client Settings";
    modalHeader.appendChild(title);

    const modalContents = document.createElement("div");
    modalContents.className = "formDialogContent smoothScrollY";
    modalContents.style.paddingTop = "2em";
    modalContents.style.marginBottom = "6.2em";
    modalContainer2.appendChild(modalContents);

    const settingUpdateHandlers = {};
    for (const sectionOrder of jmpInfo.sections.sort((a, b) => a.order - b.order)) {
        const section = sectionOrder.key;
        const group = document.createElement("fieldset");
        group.className = "editItemMetadataForm editMetadataForm dialog-content-centered";
        group.style.border = 0;
        group.style.outline = 0;
        modalContents.appendChild(group);

        const createSection = async (clear) => {
            if (clear) {
                group.innerHTML = "";
            }

            const values = jmpInfo.settings[section];
            const settings = jmpInfo.settingsDescriptions[section];

            const legend = document.createElement("legend");
            const legendHeader = document.createElement("h2");
            legendHeader.textContent = section;
            legendHeader.style.textTransform = "capitalize";
            legend.appendChild(legendHeader);
            if (section == "other") {
                const legendSubHeader = document.createElement("h4");
                legendSubHeader.textContent = "Use this section to input custom MPV configuration. These will override the above settings.";
                legend.appendChild(legendSubHeader);
            }
            group.appendChild(legend);

            for (const setting of settings) {
                const label = document.createElement("label");
                label.className = "inputContainer";
                label.style.marginBottom = "1.8em";
                label.style.display = "block";

                let helpElement;
                if (setting.help) {
                    helpElement = document.createElement("div");
                    helpElement.className = "tooltip";
                    const helpIcon = document.createElement("span");
                    helpIcon.style.fontSize = "18px"
                    helpIcon.className = "material-icons help_outline";
                    helpElement.appendChild(helpIcon);
                    const tooltipElement = document.createElement("span");
                    tooltipElement.className = "tooltip-text";
                    tooltipElement.innerText = setting.help;
                    helpElement.appendChild(tooltipElement);
                }

                if (setting.options) {
                    const safeValues = {};
                    const control = document.createElement("select");
                    control.className = "emby-select-withcolor emby-select";
                    for (const option of setting.options) {
                        safeValues[String(option.value)] = option.value;
                        const opt = document.createElement("option");
                        opt.value = option.value;
                        opt.selected = option.value == values[setting.key];
                        let optionName = option.title;
                        const swTest = `${section}.${setting.key}.`;
                        const swTest2 = `${section}.`;
                        if (optionName.startsWith(swTest)) {
                            optionName = optionName.substring(swTest.length);
                        } else if (optionName.startsWith(swTest2)) {
                            optionName = optionName.substring(swTest2.length);
                        }
                        opt.appendChild(document.createTextNode(optionName));
                        control.appendChild(opt);
                    }
                    control.addEventListener("change", async (e) => {
                        jmpInfo.settings[section][setting.key] = safeValues[e.target.value];
                    });
                    const labelText = document.createElement('label');
                    labelText.className = "inputLabel";
                    labelText.textContent = (setting.displayName ? setting.displayName : setting.key) + ": ";
                    label.appendChild(labelText);
                    if (helpElement) label.appendChild(helpElement);
                    label.appendChild(control);
                } else if (setting.inputType === "textarea") {
                    const control = document.createElement("textarea");
                    control.className = "emby-select-withcolor emby-select";
                    control.style = "resize: none;"
                    control.value = values[setting.key];
                    control.rows = 5;
                    control.addEventListener("change", e => {
                        jmpInfo.settings[section][setting.key] = e.target.value;
                    });
                    const labelText = document.createElement('label');
                    labelText.className = "inputLabel";
                    labelText.textContent = (setting.displayName ? setting.displayName : setting.key) + ": ";
                    label.appendChild(labelText);
                    if (helpElement) label.appendChild(helpElement);
                    label.appendChild(control);
                } else {
                    const control = document.createElement("input");
                    control.type = "checkbox";
                    control.checked = values[setting.key];
                    control.addEventListener("change", e => {
                        jmpInfo.settings[section][setting.key] = e.target.checked;
                    });
                    label.appendChild(control);
                    label.appendChild(document.createTextNode(" " + (setting.displayName ? setting.displayName : setting.key)));
                    if (helpElement) label.appendChild(helpElement);
                }

                group.appendChild(label);
            }
        };
        settingUpdateHandlers[section] = () => createSection(true);
        createSection();
    }

    const onSectionUpdate = (section) => {
        if (section in settingUpdateHandlers) {
            settingUpdateHandlers[section]();
        }
    };
    jmpInfo.settingsDescriptionsUpdate.push(onSectionUpdate);
    jmpInfo.settingsUpdate.push(onSectionUpdate);

    if (jmpInfo.settings.main.userWebClient) {
        const group = document.createElement("fieldset");
        group.className = "editItemMetadataForm editMetadataForm dialog-content-centered";
        group.style.border = 0;
        group.style.outline = 0;
        modalContents.appendChild(group);
        const legend = document.createElement("legend");
        const legendHeader = document.createElement("h2");
        legendHeader.textContent = purefinT('settings.savedMediaServer');
        legend.appendChild(legendHeader);
        const legendSubHeader = document.createElement("h4");
        legendSubHeader.textContent = (
            purefinT('settings.goToTheAppS')
        );
        legend.appendChild(legendSubHeader);
        group.appendChild(legend);

        const resetSavedServer = document.createElement("button");
        resetSavedServer.className = "raised button-cancel block btnCancel emby-button";
        resetSavedServer.textContent = purefinT('settings.changeServer')
        resetSavedServer.style.marginLeft = "auto";
        resetSavedServer.style.marginRight = "auto";
        resetSavedServer.style.maxWidth = "50%";
        resetSavedServer.addEventListener("click", window.tigerestSwitchServer);
        group.appendChild(resetSavedServer);
    }

    const offlineGroup = document.createElement("fieldset");
    offlineGroup.className = "editItemMetadataForm editMetadataForm dialog-content-centered";
    offlineGroup.style.border = 0;
    offlineGroup.style.outline = 0;
    const offlineTitle = document.createElement("h2");
    offlineTitle.textContent = purefinT('offline.offlineMedia');
    offlineGroup.appendChild(offlineTitle);
    const offlineButton = document.createElement("button");
    offlineButton.className = "raised block emby-button";
    offlineButton.textContent = purefinT('settings.openDownloadsAndOfflineMedia');
    offlineButton.addEventListener("click", () => {
        modalContainer.remove();
        window.tigerestOpenOfflineLibrary();
    });
    offlineGroup.appendChild(offlineButton);
    modalContents.appendChild(offlineGroup);

    const closeContainer = document.createElement("div");
    closeContainer.className = "formDialogFooter";
    modalContents.appendChild(closeContainer);

    const close = document.createElement("button");
    close.className = "raised button-cancel block btnCancel formDialogFooterItem emby-button";
    close.textContent = purefinT('common.close')
    close.addEventListener("click", () => {
        modalContainer.remove();
    });
    closeContainer.appendChild(close);
}

function createRifeExtensionPanel({element, player, settings, save, notify}) {
    if (typeof player.rifeExtensionStatus !== 'function') return null;
    const node = element('div', 'tgs-callout');
    node.id = 'tigerest-rife-extension';
    node.appendChild(element('strong', '', purefinT('settings.nvidiaRifeExtension')));
    const summary = element('div', 'tgs-help');
    const progress = element('div', 'tgs-help');
    const runtime = element('div', 'tgs-help');
    node.append(summary, progress, runtime);
    const presets = {
        balanced: [purefinT('settings.balanced425Approx60'), 'rife-4.25', 60],
        quality: [purefinT('settings.qualityHeavyApprox60Fps'), 'rife-4.25-heavy', 60],
        high: [purefinT('settings.highFrameRateTestLite'), 'rife-4.25-lite', 240],
        '4k': [purefinT('settings.4kInterpolationTestLiteApprox'), 'rife-4.25-lite', 120],
    };
    const preset = element('select', 'tgs-control');
    preset.setAttribute?.('aria-label', purefinT('settings.rifePreset'));
    for (const [id, title] of [['custom', purefinT('settings.customModelAndTarget')], ...Object.entries(presets).map(([id, value]) => [id, value[0]])]) {
        const option = element('option', '', title); option.value = id; preset.appendChild(option);
    }
    const refreshPreferences = () => {
        preset.value = Object.keys(presets).find(id => presets[id][1] === settings.aiRifeModel && presets[id][2] === settings.aiRifeTarget) || 'custom';
    };
    preset.addEventListener('change', () => {
        const selected = presets[preset.value];
        if (!selected) return;
        save('aiRifeModel', selected[1]); save('aiRifeTarget', selected[2]);
        refreshPreferences();
    });
    node.appendChild(element('div', 'tgs-help', purefinT('settings.presetModelAndFrameRate')));
    node.appendChild(preset);
    node.appendChild(element('div', 'tgs-help', purefinT('settings.youSetTheTargetFrame')));
    const actions = element('div', 'tgs-actions');
    const download = element('button', 'tgs-action', purefinT('settings.downloadExtension'));
    const offline = element('button', 'tgs-action', purefinT('settings.importOfflinePackage'));
    const cancel = element('button', 'tgs-action', purefinT('server.cancel'));
    const remove = element('button', 'tgs-action', purefinT('settings.removeExtension'));
    actions.append(download, offline, cancel, remove); node.appendChild(actions);
    let current = {state: 'checking', busy: true}, disposed = false, pending = false, revision = 0;
    const size = bytes => `${(Number(bytes || 0) / 1e9).toFixed(2)} GB`;
    const render = status => {
        if (disposed) return;
        current = status;
        const pack = status.packages?.[0];
        const states = {notInstalled: purefinT('settings.notInstalled'), checking: purefinT('settings.checking'), downloading: purefinT('settings.downloading'), installing: purefinT('settings.installing'), removing: purefinT('settings.removing'), ready: purefinT('settings.installed'), restartRequired: purefinT('settings.pleaseQuitTheAppCompletely'), cancelled: purefinT('settings.canceled'), error: purefinT('settings.actionFailed')};
        const packageKind = pack?.gpuArchitecture && pack.gpuArchitecture !== 'full' ? purefinT('settings.packageForThisGraphicsCard') : purefinT('settings.fullPackage');
        summary.textContent = pack
            ? purefinT('settings.recommendedExtensionPackage', { state: states[status.state] || status.state, version: pack.version, kind: packageKind, downloadSize: size(pack.downloadSize), unpackedSize: size(pack.unpackedSize) })
            : purefinT('settings.noExtensionPackage', { state: states[status.state] || status.state });
        const done = Number(status.doneBytes || 0), total = Number(status.totalBytes || 0);
        progress.textContent = status.error ? String(status.error) : status.busy && total > 0
            ? `${Math.min(100, Math.floor(done * 100 / total))}% · ${size(done)} / ${size(total)}` : '';
        const r = status.runtime || {};
        runtime.textContent = status.restartRequired ? purefinT('settings.takesEffectAfterARestart')
            : r.enginePreparing ? purefinT('settings.preparingTheEnginePlaybackIs')
            : r.runtimePreparing ? purefinT('settings.checkingTheNvidiaRuntime')
            : r.activated ? r.playback?.status || purefinT('settings.runtimeReadyModelAndFrame')
            : status.state === 'ready' ? r.error || purefinT('settings.runtimeNotReadyNormalPlayback') : '';
        const busy = pending || Boolean(status.busy);
        download.disabled = busy || !pack?.downloadAvailable;
        offline.disabled = busy || !pack;
        cancel.disabled = !status.busy;
        remove.disabled = busy || !status.installedVersion || Boolean(status.removalPending);
        download.title = pack?.downloadAvailable ? purefinT('settings.downloadedOnlyWhenClicked') : purefinT('settings.notAvailableOnlineYet');
    };
    const refresh = async () => {
        const token = ++revision;
        try { const status = await player.rifeExtensionStatus(); if (token === revision) render(status); }
        catch (error) { if (!disposed && token === revision) { progress.textContent = purefinT('settings.interpolationStatusError', { error: error.message || error }); } }
    };
    const changed = status => { ++revision; render(status); };
    const request = async action => {
        if (pending || current.busy || disposed) return;
        pending = true; render(current);
        try { if (!(await action())) notify(purefinT('settings.anotherActionIsAlreadyRunning')); }
        catch (error) { notify(purefinT('settings.extensionActionFailed', { error: error.message || error })); }
        finally { pending = false; if (!disposed) await refresh(); }
    };
    download.addEventListener('click', () => request(() => player.downloadRifeExtension(current.packages[0].id)));
    offline.addEventListener('click', () => request(() => player.importRifeExtension()));
    cancel.addEventListener('click', () => player.cancelRifeExtensionOperation());
    remove.addEventListener('click', () => request(() => player.removeRifeExtension()));
    player.rifeExtensionStatusChanged?.connect(changed);
    const timer = setInterval(refresh, 1500);
    refreshPreferences(); render(current); refresh();
    return {node, refreshPreferences, dispose() {
        disposed = true; ++revision; clearInterval(timer);
        player.rifeExtensionStatusChanged?.disconnect(changed);
    }};
}

function createRifeTargetControl({element, value, save, notify}) {
    const input = element('input', 'tgs-control');
    input.type = 'number'; input.min = '0'; input.max = '360'; input.step = '1';
    let saved = value;
    input.value = value;
    input.addEventListener('change', () => {
        const raw = String(input.value).trim(), target = Number(raw);
        if (!raw || !Number.isInteger(target) || (target !== 0 && (target < 24 || target > 360))) {
            input.value = saved;
            notify(purefinT('settings.pleaseEnterAWholeFrame'));
            return;
        }
        saved = target; save(target);
    });
    input.setSavedValue = newValue => { saved = newValue; input.value = newValue; };
    return input;
}

// Which media folders the home shows, and in what order, for the signed-in
// server and account. The layout stays on this device (home.libraryLayout).
function createHomeLibraryControl({element, apiProvider, save, notify}) {
    const Home = window.TigerestHomeData;
    if (!Home) return null;
    const node = element('div', 'tgs-setting tgs-home-libraries');
    node.dataset.setting = 'home.libraryLayout';
    node.dataset.search = purefinT('settings.homeLibrariesShowHideOrder');
    const heading = element('div', 'tgs-setting-title');
    heading.id = 'tgs-home-libraries-title';
    heading.appendChild(element('span', '', purefinT('settings.librariesOnTheHomeScreen')));
    const help = element('div', 'tgs-help fieldDescription', purefinT('settings.chooseWhichLibrariesAppearOn'));
    const list = element('ol', 'tgs-library-list');
    list.setAttribute('aria-labelledby', heading.id);
    const message = element('div', 'tgs-help');
    const actions = element('div', 'tgs-actions');
    const restore = element('button', 'tgs-action', purefinT('settings.serverOrder'));
    restore.type = 'button'; restore.hidden = true;
    actions.appendChild(restore);
    node.append(heading, help, message, list, actions);
    const abort = new AbortController();
    let rows = [], key = null, candidates = [];
    const store = (next, moved = null) => {
        rows = next;
        save(Home.writeLayout(key, rows));
        flow(moved);
    };
    // The rows are built again; each travels from its old place to the new one.
    const keyOf = node => node.dataset.library;
    const flow = moved => window.TigerestMotion ? TigerestMotion.flow(list, keyOf, render, {moved}) : render();
    const render = () => {
        list.replaceChildren(...rows.map((row, index) => {
            // The first row switches between continue/favorites. The banner
            // always opens favorites, even with the legacy continue layout ID.
            const name = ['continue', 'favorites'].includes(row.library.kind)
                ? purefinT('settings.myFavorites') : row.library.Name || purefinT('settings.library') + (index + 1);
            const item = element('li', 'tgs-library-row');
            item.dataset.library = row.library.Id || row.library.kind || index;
            const label = element('label', 'tgs-library-check');
            const box = element('input', 'tgs-switch');
            box.type = 'checkbox'; box.checked = row.visible;
            box.addEventListener('change', () => {
                if (!box.checked && rows.filter(other => other.visible).length === 1) {
                    box.checked = true;
                    notify(purefinT('settings.atLeastOneLibraryHas'));
                    return;
                }
                store(rows.map(other => other === row ? {...other, visible: box.checked} : other));
            });
            label.append(box, element('span', 'tgs-library-name', name));
            const move = (text, offset) => {
                const button = element('button', 'tgs-library-move', text);
                button.type = 'button';
                button.setAttribute('aria-label', `${text}: ${name}`);
                button.disabled = index + offset < 0 || index + offset >= rows.length;
                button.addEventListener('click', () => {
                    const next = rows.slice();
                    [next[index], next[index + offset]] = [next[index + offset], next[index]];
                    store(next, item.dataset.library);
                    // Keep the moved folder under the keyboard.
                    const target = list.children[index + offset]?.querySelectorAll('.tgs-library-move')[offset < 0 ? 0 : 1];
                    (target && !target.disabled ? target : list.children[index + offset]?.querySelector('input'))?.focus();
                });
                return button;
            };
            item.append(label, move(purefinT('settings.moveUp'), -1), move(purefinT('settings.moveDown'), 1));
            return item;
        }));
        restore.hidden = !Home.readLayout(key);
    };
    restore.addEventListener('click', () => {
        save(Home.writeLayout(key, null));
        rows = Home.arrange(candidates, null);
        flow();
    });
    const load = async () => {
        const api = apiProvider?.();
        if (!api?.getCurrentUserId?.()) {
            message.textContent = purefinT('settings.availableAfterSigningIn');
            return;
        }
        message.textContent = purefinT('settings.loadingLibraries');
        try {
            candidates = await new Home(api).candidates(abort.signal);
            if (abort.signal.aborted) return;
            key = Home.layoutKey(api);
            rows = Home.arrange(candidates, Home.readLayout(key));
            message.textContent = '';
            render();
        } catch (error) {
            if (abort.signal.aborted) return;
            message.textContent = purefinT('settings.theLibrariesCouldNotBe');
        }
    };
    load();
    return {node, dispose: () => abort.abort()};
}

// Qt injects webAppearance.js into an isolated world. Keep the palette beside
// the controls in MainWorld and share the CSS variables through the DOM.
// The accent colour (Settings -> Appearance -> Accent colour, appearance.accent). It marks focus,
// the selection and progress; the main play button stays white. Only a
// validated #RRGGBB value ever reaches the page's style, as custom properties
// set on the root element, never text from a server or a person.
const TIGEREST_ACCENT_DEFAULT = '#38D9FF';
const TIGEREST_ACCENT_PRESETS = Object.freeze([
    Object.freeze({name: 'PureFin Aqua', value: '#38D9FF'}),
    Object.freeze({name: purefinT('settings.purefinOcean'), value: '#0084FF'}),
    Object.freeze({name: purefinT('settings.mint'), value: '#5CDEC6'}),
    Object.freeze({name: purefinT('settings.emerald'), value: '#62DB8C'}),
    Object.freeze({name: purefinT('settings.lime'), value: '#B4E66A'}),
    Object.freeze({name: purefinT('settings.seaSaltBlue'), value: '#74B5FF'}),
    Object.freeze({name: purefinT('settings.wisteria'), value: '#B8A1FF'}),
    Object.freeze({name: purefinT('settings.lilac'), value: '#F094E8'}),
    Object.freeze({name: purefinT('settings.cherryPink'), value: '#FF89A6'}),
    Object.freeze({name: purefinT('settings.coral'), value: '#FF8A6B'}),
    Object.freeze({name: purefinT('settings.sunsetOrange'), value: '#FFA938'}),
    Object.freeze({name: purefinT('settings.mistWhite'), value: '#E4E9F4'}),
]);
const TIGEREST_ACCENT_CACHE = 'tigerest-accent';
let tigerestAccentChosen = '';

function tigerestAccentValue(value) {
    const text = typeof value === 'string' ? value.trim() : '';
    return /^#[0-9a-f]{6}$/i.test(text) ? text.toUpperCase() : TIGEREST_ACCENT_DEFAULT;
}

function tigerestAccentChannels(hex) {
    return [1, 3, 5].map(index => parseInt(hex.slice(index, index + 2), 16));
}

function tigerestAccentHex(channels) {
    return '#' + channels.map(channel => Math.round(Math.max(0, Math.min(255, channel))).toString(16).padStart(2, '0')).join('').toUpperCase();
}

function tigerestAccentLuminance(channels) {
    return channels.map(channel => channel / 255)
        .map(channel => channel <= .04045 ? channel / 12.92 : ((channel + .055) / 1.055) ** 2.4)
        .reduce((sum, channel, index) => sum + channel * [.2126, .7152, .0722][index], 0);
}

// The presets are all light enough. A value written by hand that is too dark
// for the dark surfaces is lifted until it can be read; it is kept as written.
function tigerestAccentTone(value) {
    let channels = tigerestAccentChannels(tigerestAccentValue(value));
    for (let step = 0; step < 64 && tigerestAccentLuminance(channels) < .36; step++)
        channels = channels.map(channel => Math.min(255, channel + 6));
    return tigerestAccentHex(channels);
}

function tigerestAccentMix(channels, toward, amount) {
    return channels.map((channel, index) => channel + (toward[index] - channel) * amount);
}

function tigerestAccentPalette(value) {
    const chosen = tigerestAccentValue(value), accent = tigerestAccentTone(chosen), channels = tigerestAccentChannels(accent);
    const hi = tigerestAccentMix(channels, [255, 255, 255], .42), deep = tigerestAccentMix(channels, [0, 0, 0], .12);
    // The second glow of the background: the theme colour drawn toward blue.
    const cool = tigerestAccentMix(channels, [72, 110, 255], .7);
    // The luminance floor above keeps dark text readable on every accent.
    const preset = TIGEREST_ACCENT_PRESETS.find(entry => entry.value === chosen);
    return {chosen, accent, name: preset ? preset.name : purefinT('settings.currentColour'), lifted: accent !== chosen,
        properties: {
            '--tgs-accent': accent,
            '--tgs-accent-rgb': channels.join(' '),
            '--tgs-accent-soft': `rgb(${channels.join(' ')} / .16)`,
            '--tgs-accent-hi': tigerestAccentHex(hi),
            '--tgs-accent-hi-rgb': hi.map(Math.round).join(' '),
            '--tgs-accent-deep': tigerestAccentHex(deep),
            '--tgs-accent-deep-rgb': deep.map(Math.round).join(' '),
            '--tgs-accent-cool-rgb': cool.map(Math.round).join(' '),
            '--tgs-accent-ink': '#14161C',
        }};
}

function applyTigerestAccent(value, {remember = true} = {}) {
    const palette = tigerestAccentPalette(value), root = document.documentElement;
    tigerestAccentChosen = palette.chosen;
    if (root) for (const [name, color] of Object.entries(palette.properties)) root.style.setProperty(name, color);
    if (remember) try { localStorage.setItem(TIGEREST_ACCENT_CACHE, palette.chosen); } catch (error) { /* private window */ }
    try { window.dispatchEvent(new CustomEvent('tigerest-accent', {detail: {accent: palette.accent, chosen: palette.chosen}})); } catch (error) { /* old engine */ }
    return palette;
}

// The client's setting decides; until it has arrived, the last colour this
// server's page drew keeps the first paint from flashing the default.
function initialTigerestAccent() {
    const saved = window.jmpInfo?.settings?.appearance?.accent;
    if (typeof saved === 'string' && saved) return saved;
    try { return localStorage.getItem(TIGEREST_ACCENT_CACHE) || TIGEREST_ACCENT_DEFAULT; } catch (error) { return TIGEREST_ACCENT_DEFAULT; }
}

window.TigerestAppearance = Object.freeze({
    defaultAccent: TIGEREST_ACCENT_DEFAULT,
    presets: TIGEREST_ACCENT_PRESETS,
    normalize: tigerestAccentValue,
    tone: tigerestAccentTone,
    palette: tigerestAccentPalette,
    applyAccent: applyTigerestAccent,
    accent: () => tigerestAccentChosen || tigerestAccentValue(initialTigerestAccent()),
});

// Settings -> Appearance -> Accent colour: a row of ready colours.
function createTigerestAccentControl({element, value, save}) {
    const appearance = window.TigerestAppearance;
    const node = element('div', 'tgs-accent');
    if (!appearance) { node.textContent = purefinT('settings.thisVersionDoesNotSupport'); return node; }
    const swatches = element('div', 'tgs-accent-swatches');
    swatches.setAttribute('role', 'radiogroup');
    swatches.setAttribute('aria-label', purefinT('settings.colourPresets'));
    const status = element('div', 'tgs-accent-status');
    status.setAttribute('aria-live', 'polite');
    const reset = element('button', 'tgs-accent-reset', purefinT('settings.reset'));
    reset.type = 'button';
    const buttons = appearance.presets.map(preset => {
        const button = element('button', 'tgs-accent-swatch');
        button.type = 'button';
        button.setAttribute('role', 'radio');
        button.setAttribute('aria-label', preset.name);
        button.title = `${preset.name} ${preset.value}`;
        button.dataset.value = preset.value;
        button.style.setProperty('--sw', preset.value);
        button.addEventListener('click', () => choose(preset.value));
        swatches.appendChild(button);
        return button;
    });
    swatches.addEventListener('keydown', event => {
        const index = buttons.indexOf(document.activeElement);
        if (index < 0 || !['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) return;
        event.preventDefault();
        const next = buttons[(index + (event.key === 'ArrowLeft' || event.key === 'ArrowUp' ? -1 : 1) + buttons.length) % buttons.length];
        next.focus();
        choose(next.dataset.value);
    });
    const show = chosen => {
        const palette = appearance.palette(chosen);
        buttons.forEach(button => {
            const on = button.dataset.value === palette.chosen;
            button.setAttribute('aria-checked', String(on));
            button.tabIndex = on || (!buttons.some(other => other.dataset.value === palette.chosen) && button === buttons[0]) ? 0 : -1;
        });
        status.textContent = `${palette.name} ${palette.chosen}`;
        reset.disabled = palette.chosen === appearance.defaultAccent;
    };
    const choose = chosen => {
        const normalized = appearance.normalize(chosen);
        appearance.applyAccent(normalized);
        save(normalized);
        show(normalized);
    };
    reset.addEventListener('click', () => choose(appearance.defaultAccent));
    const foot = element('div', 'tgs-accent-foot');
    foot.append(status, reset);
    node.append(swatches, foot);
    show(value);
    return node;
}

function getTigerestSettingsCategories() {
    const sectionMeta = {
        main: {
            title: 'App',
            glyph: 'desktop',
            icon: '&#xe30c;', // desktop_windows
            subtitle: purefinT('settings.windowStartupAndSystem')
        },
        appearance: {
            title: purefinT('settings.appearance'),
            glyph: 'palette',
            icon: '&#xe40a;', // palette
            subtitle: purefinT('settings.accentColourAndBuiltIn')
        },
        home: {
            title: purefinT('settings.home'),
            glyph: 'home',
            icon: '&#xe88a;', // home
            subtitle: purefinT('settings.homeAndDisplay')
        },
        audio: {
            title: 'Audio',
            glyph: 'audio',
            icon: '&#xe050;', // volume_up
            subtitle: purefinT('settings.outputDeviceChannelsAndPassthrough')
        },
        video: {
            title: 'Video',
            glyph: 'video',
            icon: '&#xe04b;', // videocam
            subtitle: purefinT('settings.hardwareDecodingSyncAndTranscoding')
        },
        subtitles: {
            title: purefinT('player.subtitles'),
            glyph: 'subtitles',
            icon: '&#xe01c;', // closed_caption
            subtitle: purefinT('settings.fontStylePositionAndAss')
        },
        mpv: {
            title: purefinT('settings.mpvPictureQuality'),
            glyph: 'sliders',
            icon: '&#xe024;', // high_quality
            subtitle: purefinT('settings.renderBackendScriptsAndMpv')
        },
        danmaku: {
            title: 'Danmaku',
            glyph: 'chat',
            icon: '&#xe0b7;', // chat
            subtitle: purefinT('settings.notUsed')
        },
        shortcuts: {
            title: purefinT('settings.keyboardShortcuts'),
            glyph: 'keyboard',
            icon: '&#xe312;', // keyboard
            subtitle: purefinT('settings.keyboardShortcutsDuringPlayback')
        }
    };
    if (window.tigerestAndroidApi || window.tigerestIPadApi) {
        sectionMeta.main.subtitle = purefinT('settings.serverAndWebInterface');
        sectionMeta.audio.subtitle = purefinT('settings.channelsAndVolumeLeveling');
        sectionMeta.mpv.title = 'Player';
        sectionMeta.mpv.subtitle = purefinT('settings.languagesHdrAndBuffer');
        sectionMeta.danmaku.subtitle = purefinT('settings.notUsed');
    }
    return [...jmpInfo.sections].sort((a, b) => a.order - b.order)
        .filter(entry => sectionMeta[entry.key] && jmpInfo.settingsDescriptions[entry.key])
        .map(entry => ({...entry, ...sectionMeta[entry.key]}));
}

// Danmaku service address on the desktop: Dandanplay-compatible providers in order,
// separated by commas, each optionally followed by a note after | or #. The
// danmaku script appends /api/v2/... to each address, so a path (the token a
// self-hosted provider is deployed with) is kept. Returns the tidied value or
// the reason it cannot be used.
function tigerestDanmakuApiServers(text) {
    const entries = [];
    for (const part of String(text ?? '').replaceAll(', ', ',').split(',')) {
        const entry = part.trim();
        if (!entry) continue;
        const separator = entry.search(/[|#]/);
        const address = (separator < 0 ? entry : entry.slice(0, separator)).trim();
        const note = separator < 0 ? '' : entry.slice(separator).trim();
        let url = null;
        if (/^https?:\/\/[^\s\\]+$/i.test(address)) {
            try { url = new URL(address); } catch (error) { url = null; }
        }
        if (!url || url.username || url.password || url.search || !url.hostname) {
            return {error: purefinT('settings.invalidDanmakuAddress', { address: address || entry })};
        }
        entries.push(url.origin + url.pathname.replace(/\/+$/, '') + note);
    }
    return {value: entries.join(',')};
}

// Settings categories that configure the player. Emby's drawer only knows
// the app and user groups, so these rows get a group of their own and the
// app group becomes the library group.
const TIGEREST_PLAYER_SETTINGS = ['main', 'video', 'audio', 'subtitles', 'mpv', 'danmaku', 'shortcuts'];
const TIGEREST_LIBRARY_SETTINGS_TITLE = purefinT('settings.librarySettings');
const TIGEREST_PLAYER_SETTINGS_TITLE = purefinT('settings.playerSettings');

function tigerestSettingsGroupTitle(section) {
    return TIGEREST_PLAYER_SETTINGS.includes(section) ? TIGEREST_PLAYER_SETTINGS_TITLE : TIGEREST_LIBRARY_SETTINGS_TITLE;
}

function installTigerestSettingsMenu() {
    if (installTigerestSettingsMenu.refresh) {
        installTigerestSettingsMenu.refresh();
        return;
    }
    if (!document.getElementById('tigerest-settings-menu-style')) {
        const style = document.createElement('style');
        style.id = 'tigerest-settings-menu-style';
        style.textContent = '.mainDrawer .tigerest-moved-settings-row, .dynamicRoutes .tigerest-moved-settings-row { display: none !important; }';
        document.head.appendChild(style);
    }
    // The visible player rows are copies; a click goes to the hidden native
    // row so Emby still routes, closes the drawer and keeps its history.
    const copies = new WeakMap();
    const copyRow = original => {
        let copy = copies.get(original);
        if (copy) return copy;
        copy = original.cloneNode(true);
        copy.removeAttribute('data-index');
        copy.removeAttribute('data-action');
        copy.classList.remove('navMenuOption-selected', 'tigerest-moved-settings-row');
        copy.addEventListener('click', event => {
            event.preventDefault();
            event.stopPropagation();
            original.click();
        });
        copies.set(original, copy);
        return copy;
    };
    const setText = (node, text) => {
        if (node.textContent !== text) node.textContent = text;
        if (node.getAttribute('title') !== text) node.setAttribute('title', text);
        if (node.getAttribute('aria-label') !== text) node.setAttribute('aria-label', text);
    };
    const groupPlayerRows = rows => {
        const anchor = rows.values().next().value;
        const appSection = anchor?.closest('.navDrawerCollapseSection');
        if (!appSection) return;
        const header = appSection.querySelector('.navMenuHeader');
        if (header) setText(header, TIGEREST_LIBRARY_SETTINGS_TITLE);
        let section = appSection.nextElementSibling?.classList.contains('tigerest-player-settings')
            ? appSection.nextElementSibling : null;
        if (!section) {
            section = document.createElement('div');
            section.className = 'navDrawerCollapseSection focuscontainer-x tigerest-player-settings';
            const toggle = document.createElement('button');
            toggle.type = 'button';
            toggle.className = 'navDrawerCollapseButton noautofocus emby-collapsible-button emby-button emby-button-focusscale';
            toggle.setAttribute('aria-expanded', 'true');
            const title = document.createElement('h3');
            title.className = 'navMenuHeader secondaryText emby-collapsible-title';
            setText(title, TIGEREST_PLAYER_SETTINGS_TITLE);
            const icon = document.createElement('i');
            icon.className = 'navDrawerCollapseIcon md-icon emby-collapse-expandIcon emby-collapse-expandIconExpanded';
            icon.textContent = 'expand_more';
            toggle.append(title, icon);
            const list = document.createElement('div');
            list.className = 'navDrawerItemsContainer vertical-list collapseContent navDrawerCollapseContent expanded tigerest-player-settings-items';
            // Emby's collapse styles keep .collapseContent at zero height
            // unless the element carries an explicit height, as its own
            // emby-collapse sets.
            list.style.height = 'auto';
            toggle.addEventListener('click', event => {
                event.preventDefault();
                event.stopPropagation();
                const expanded = toggle.getAttribute('aria-expanded') !== 'true';
                toggle.setAttribute('aria-expanded', String(expanded));
                icon.classList.toggle('emby-collapse-expandIconExpanded', expanded);
                list.classList.toggle('expanded', expanded);
                list.style.height = expanded ? 'auto' : '0px';
            });
            section.append(toggle, list);
            appSection.after(section);
        }
        const list = section.querySelector('.tigerest-player-settings-items');
        const wanted = TIGEREST_PLAYER_SETTINGS.filter(key => rows.has(key)).map(key => copyRow(rows.get(key)));
        // Only touch the DOM when the rows changed: this runs from a
        // MutationObserver on the drawer.
        if (wanted.length !== list.children.length || wanted.some((row, index) => list.children[index] !== row))
            list.replaceChildren(...wanted);
    };
    // Emby's settings page (the phone layout's way into settings) renders the
    // same menu without collapsible sections: a header row, then its list.
    const groupPagePlayerRows = rows => {
        const container = rows.values().next().value?.closest('.itemsContainer');
        const header = container?.previousElementSibling;
        if (!header?.classList.contains('navMenuHeader')) return;
        const heading = header.querySelector('h3');
        if (heading) setText(heading, TIGEREST_LIBRARY_SETTINGS_TITLE);
        let block = container.nextElementSibling?.classList.contains('tigerest-player-settings-page')
            ? container.nextElementSibling : null;
        if (!block) {
            block = document.createElement('div');
            block.className = 'tigerest-player-settings-page';
            const title = header.cloneNode(false);
            title.classList.remove('navMenuHeader-first');
            const text = document.createElement('h3');
            text.className = heading?.className || 'flex-shrink-zero';
            text.style.margin = '0';
            setText(text, TIGEREST_PLAYER_SETTINGS_TITLE);
            title.append(text);
            const list = document.createElement('div');
            list.className = container.className + ' tigerest-player-settings-items';
            block.append(title, list);
            container.after(block);
        }
        const list = block.querySelector('.tigerest-player-settings-items');
        const wanted = TIGEREST_PLAYER_SETTINGS.filter(key => rows.has(key)).map(key => copyRow(rows.get(key)));
        if (wanted.length !== list.children.length || wanted.some((row, index) => list.children[index] !== row))
            list.replaceChildren(...wanted);
    };
    const refresh = () => {
        const playerRows = new Map(), pageRows = new Map();
        for (const row of document.querySelectorAll('.mainDrawer .navMenuOption, .dynamicRoutes .navMenuOption')) {
            if (row.closest('.tigerest-player-settings, .tigerest-player-settings-page')) continue;
            const onPage = !row.closest('.mainDrawer');
            // Emby's custom-action list rows resolve their route via the native
            // items container, rather than an href on the rendered element.
            const container = row.closest('.itemsContainer');
            const item = container?.getItemFromElement?.(row)
                || container?.getItem?.(Number(row.dataset.index)) || container?.items?.[Number(row.dataset.index)];
            const href = item?.href || row.getAttribute('href') || '';
            const match = href.match(/\/plugins\/tigerest-native-settings\/settings\/([a-z]+)\.html(?:[?#]|$)/);
            const grouped = match && TIGEREST_PLAYER_SETTINGS.includes(match[1]) && (onPage || row.closest('.navDrawerCollapseSection'));
            row.classList.toggle('tigerest-moved-settings-row', Boolean(grouped));
            if (grouped) {
                // The visible copy carries the category; the hidden native row
                // only routes.
                delete row.dataset.settingsCategory;
                (onPage ? pageRows : playerRows).set(match[1], row);
                const copy = copyRow(row);
                copy.dataset.settingsCategory = match[1];
                copy.classList.toggle('navMenuOption-selected', row.classList.contains('navMenuOption-selected'));
            } else if (match) row.dataset.settingsCategory = match[1];
            // Virtualized native rows may be reused for an unrelated item.
            else delete row.dataset.settingsCategory;
        }
        if (playerRows.size) groupPlayerRows(playerRows);
        if (pageRows.size) groupPagePlayerRows(pageRows);
    };
    installTigerestSettingsMenu.refresh = refresh;
    // Drawer content is lazy on mobile and rebuilt when Emby changes context;
    // the settings page renders its menu when shown.
    // Observe insertions only; native focus and selected-class updates remain Emby's.
    const menus = '.mainDrawer, .dynamicRoutes';
    const observer = new MutationObserver(mutations => {
        if (mutations.some(mutation => mutation.target.closest?.(menus)
            || [...mutation.addedNodes].some(node => node.nodeType === 1
                && (node.matches(menus) || node.querySelector(menus))))) refresh();
    });
    observer.observe(document.documentElement, {childList: true, subtree: true});
    refresh();
}

// The settings window's own drawings, so that they show where Emby's icon
// font does not (the first run, Jellyfin, over the Android player).
const TIGEREST_SETTINGS_GLYPHS = Object.freeze({
    gear: '<circle cx="12" cy="12" r="3.1"/><path d="M19.4 13.5a7.6 7.6 0 0 0 0-3l1.9-1.5-2-3.4-2.2.9a7.6 7.6 0 0 0-2.6-1.5L14.2 2.7H9.8L9.5 5a7.6 7.6 0 0 0-2.6 1.5l-2.2-.9-2 3.4 1.9 1.5a7.6 7.6 0 0 0 0 3l-1.9 1.5 2 3.4 2.2-.9A7.6 7.6 0 0 0 9.5 19l.3 2.3h4.4l.3-2.3a7.6 7.6 0 0 0 2.6-1.5l2.2.9 2-3.4z"/>',
    palette: '<path d="M12 3.5a8.5 8.5 0 0 0 0 17c1 0 1.6-.7 1.6-1.5 0-.5-.2-.8-.5-1.1-.3-.3-.5-.7-.5-1.1 0-.9.7-1.5 1.6-1.5h1.9a4.4 4.4 0 0 0 4.4-4.4c0-4-3.8-7.4-8.5-7.4z"/><path stroke-width="2.4" d="M7.6 11h.01M10.4 7.6h.01M14.6 7.6h.01"/>',
    home: '<path d="M4 11l8-7 8 7v8.5a.5.5 0 0 1-.5.5H15v-6H9v6H4.5a.5.5 0 0 1-.5-.5z"/>',
    play: '<circle cx="12" cy="12" r="8.5"/><path d="M10 8.6v6.8l5.4-3.4z"/>',
    video: '<rect x="3" y="6" width="12.5" height="12" rx="2.5"/><path d="M15.5 10.500 21 7.500v9l-5.500-3"/>',
    audio: '<path d="M4 9.500v5h3.200L12 18.500v-13L7.200 9.500z"/><path d="M15.500 9a4.200 4.200 0 0 1 0 6M18 6.500a7.800 7.800 0 0 1 0 11"/>',
    subtitles: '<rect x="3" y="5.500" width="18" height="13" rx="2.500"/><path d="M7 14.500h5M15 14.500h2M7 11h2M12 11h5"/>',
    chat: '<path d="M4 6.500A1.500 1.500 0 0 1 5.500 5h13A1.500 1.500 0 0 1 20 6.500v8a1.500 1.500 0 0 1-1.500 1.500H11l-4.500 3.500V16h-1A1.500 1.500 0 0 1 4 14.500z"/><path d="M8 9.200h8M8 12.200h5"/>',
    sliders: '<path d="M4 7h9M17 7h3M4 17h3M11 17h9"/><circle cx="15" cy="7" r="2"/><circle cx="9" cy="17" r="2"/>',
    keyboard: '<rect x="2.500" y="6" width="19" height="12" rx="2.500"/><path d="M6.500 10h.01M10 10h.01M13.500 10h.01M17 10h.01M8 14h8"/>',
    person: '<circle cx="12" cy="8.200" r="3.700"/><path d="M4.500 20a7.500 6.500 0 0 1 15 0"/>',
    bell: '<path d="M6 16.500V11a6 6 0 0 1 12 0v5.500l1.500 1.500h-15z"/><path d="M10 20.500h4"/>',
    desktop: '<rect x="3" y="4.500" width="18" height="12" rx="2"/><path d="M8.500 20h7M12 16.500V20"/>',
    plugin: '<path d="M9 4.500h4v2.300a1.700 1.700 0 1 0 3.300 0h3.200v4.700h-2a1.800 1.800 0 1 0 0 3.600h2v4.400H4.500v-15z"/>',
    server: '<rect x="3.500" y="4.500" width="17" height="6" rx="1.800"/><rect x="3.500" y="13.500" width="17" height="6" rx="1.800"/><path d="M7 7.500h.01M7 16.500h.01"/>',
    search: '<circle cx="10.800" cy="10.800" r="6.300"/><path d="M15.500 15.500 20 20"/>',
    back: '<path d="M14.500 5.500 8 12l6.500 6.500"/>',
    next: '<path d="m9.500 6 6 6-6 6"/>',
    out: '<path d="M8.500 5H19v10.500M19 5 6 18"/>',
    list: '<path d="M8.500 6.500H20M8.500 12H20M8.500 17.500H20M4.500 6.500h.01M4.500 12h.01M4.500 17.500h.01"/>'
});
const tigerestSettingsGlyph = (name, size = 20) => `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${TIGEREST_SETTINGS_GLYPHS[name] || TIGEREST_SETTINGS_GLYPHS.sliders}</svg>`;

// The window's list. Playback, Account and Notifications belong to the server's account
// (embySettings.js) and are there only while someone is signed in to Emby.
const TIGEREST_SETTINGS_NAV = Object.freeze([
    [purefinT('settings.interface'), ['appearance', 'home']],
    [purefinT('offline.play'), ['playback', 'video', 'audio', 'subtitles', 'danmaku', 'mpv', 'shortcuts']],
    [purefinT('settings.accountApp'), ['account', 'notifications', 'main']]
]);
// Which settings stand together on a page. A setting that is not named here
// comes in a last card of its own, so a new one is never lost.
const TIGEREST_SETTINGS_CARDS = Object.freeze({
    main: [
        [purefinT('settings.window'), ['alwaysOnTop', 'forceFSScreen', 'allowBrowserZoom', 'enableInputRepeat']],
        [purefinT('settings.systemIntegration'), ['enableWindowsMediaIntegration', 'enableWindowsTaskbarIntegration', 'enableWindowsTrayIcon']],
        [purefinT('settings.library'), ['localSearch', 'animeWall', 'animeMetadata']],
        [purefinT('settings.updatesDiagnostics'), ['checkForUpdates', 'autoFaultReports']],
        [purefinT('settings.compatibility'), ['enableMPV', 'useOpenGL', 'autodetectCertBundle']]
    ],
    appearance: [['', ['accent']]],
    home: [[purefinT('settings.home'), ['displayOrder', 'summaryEntry', 'themeSongs']], [purefinT('settings.startup'), ['startupFullscreen']]],
    audio: [
        [purefinT('settings.output'), ['devicetype', 'device', 'channels', 'normalize', 'exclusive']],
        ['Passthrough', ['passthrough.ac3', 'passthrough.dts', 'passthrough.eac3', 'passthrough.dts-hd', 'passthrough.truehd']]
    ],
    video: [
        [purefinT('settings.aiInterpolation'), ['aiRife', 'aiRifeModel', 'aiRifeTarget']],
        [purefinT('settings.systemFrameInterpolation'), ['nativeInterpolation', 'nativeInterpolationTarget']],
        [purefinT('settings.nvidiaEnhancement'), ['vfg', 'vfgFactor', 'rtxVsr', 'rtxHdr']],
        ['Display', ['refreshrate.auto_switch', 'hdr.auto_switch', 'iccProfile']],
        [purefinT('offline.play'), ['hardwareDecoding', 'deinterlace', 'sync_mode', 'cache', 'aspect', 'default_playback_speed', 'autoPictureInPicture']],
        [purefinT('settings.serverTranscoding'), ['always_force_transcode', 'force_transcode_4k', 'force_transcode_hdr', 'force_transcode_dovi', 'force_transcode_hevc', 'force_transcode_av1', 'force_transcode_hi10p', 'prefer_transcode_to_h265', 'allow_transcode_to_hevc']]
    ],
    subtitles: [
        ['Text', ['font', 'size', 'bold', 'color', 'border_color', 'border_size', 'background_color', 'background_transparency']],
        ['Position', ['placement', 'vertical_position']],
        [purefinT('settings.assSubtitles'), ['ass_style_override', 'ass_scale_border_and_shadow']]
    ],
    danmaku: [[purefinT('settings.style'), ['fontsize', 'bold', 'outline', 'shadow', 'opacity', 'scrolltime', 'displayarea']], [purefinT('settings.danmakuService'), ['apiServer']]],
    mpv: [[purefinT('settings.playbackPlugins'), ['enableUosc', 'enableConsole', 'enableDanmaku']], ['Rendering', ['renderBackend', 'configMode', 'systemConfigDir']]]
});
// Settings whose control needs the whole width of the card.
const TIGEREST_WIDE_SETTINGS = new Set(['appearance.accent', 'audio.device', 'danmaku.apiServer', 'mpv.systemConfigDir', 'mpv.screenshotDirectory']);
// What people may call a page whose own rows do not say it.
const TIGEREST_SETTINGS_WORDS = Object.freeze({
    mpv: purefinT('settings.mpvConfConfigShaderQuality'),
    shortcuts: purefinT('settings.keyboardKeysShortcutsHotkeys'), video: purefinT('settings.rifeInterpolationVfgRtx'), main: purefinT('settings.updateSwitchServerOnboardingOffline'),
    account: purefinT('settings.avatarUserPasswordPinSign'), notifications: purefinT('settings.notificationsPushEmailTelegramWebhook')
});

const TIGEREST_SETTINGS_CSS = `
    #tigerest-settings-overlay {
        position: fixed; inset: 0; z-index: 100000; box-sizing: border-box; display: flex; color-scheme: dark;
        /* Below, the lists scroll on under the home indicator and end above it (--tgs-bottom). */
        --tgs-bottom: max(var(--tgs-safe-bottom, 0px), env(safe-area-inset-bottom, 0px));
        padding: max(var(--tgs-safe-top, 0px), env(safe-area-inset-top, 0px)) max(var(--tgs-safe-right, 0px), env(safe-area-inset-right, 0px)) 0 max(var(--tgs-safe-left, 0px), env(safe-area-inset-left, 0px));
        /* The theme colour's glow (webAppearance.js), with see-through cards on it. */
        background: var(--tgs-backdrop, none), var(--tgs-bg, #10131A); color: var(--tgs-text, #F6F8FC); text-align: left;
        font: 15px/1.5 'Segoe UI Variable','Segoe UI','HarmonyOS Sans SC','PingFang SC','Microsoft YaHei UI',system-ui,sans-serif; -webkit-font-smoothing: antialiased;
        --tgs-sub: var(--tgs-text-muted, #A6AEBD); --tgs-card: var(--tgs-glass, #191E28); --tgs-line: #ffffff12; --tgs-field: #ffffff0f; --tgs-field-line: #ffffff1f;
    }
    #tigerest-settings-overlay.is-leaving { pointer-events: none; }
    #tigerest-settings-overlay [hidden] { display: none !important; }
    :where(#tigerest-settings-overlay) button { margin: 0; font: inherit; color: inherit; cursor: pointer; -webkit-tap-highlight-color: transparent; }
    .tgs-dialog {
        box-sizing: border-box; width: 100%; height: 100%; min-width: 0; min-height: 0; overflow: hidden;
        display: grid; grid-template-columns: clamp(236px, 19vw, 300px) minmax(0, 1fr); grid-template-rows: auto minmax(0, 1fr); grid-template-areas: "head content" "nav content";
    }
    /* A phone or tablet focuses the dialog itself when it opens; a ring around the whole page says nothing. */
    .tgs-dialog:focus { outline: none; }
    .tgs-header { grid-area: head; display: grid; grid-template-columns: auto minmax(0, 1fr) auto; align-items: center; gap: 14px 10px; padding: 20px 18px 12px; border-right: 1px solid var(--tgs-line); }
    #tigerest-settings-overlay .tgs-close { display: inline-flex; align-items: center; justify-content: center; width: 38px; height: 38px; padding: 0; border: 0; border-radius: 50%; background: #ffffff14; color: #E3E7F0; transition: background .16s; }
    #tigerest-settings-overlay .tgs-close:hover { background: #ffffff26; color: #fff; }
    .tgs-title, .tgs-page-title { margin: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 21px; line-height: 1.3; font-weight: 680; letter-spacing: 0; }
    .tgs-page-title, #tigerest-settings-overlay .tgs-all { display: none; }
    .tgs-find { grid-column: 1 / -1; position: relative; display: block; }
    .tgs-find svg { position: absolute; left: 13px; top: 50%; transform: translateY(-50%); color: var(--tgs-sub); pointer-events: none; }
    .tgs-search { box-sizing: border-box; width: 100%; height: 40px; margin: 0; padding: 0 14px 0 40px; color: inherit; background: var(--tgs-field); border: 1px solid transparent; border-radius: 20px; outline: none; font: inherit; font-size: 14px; }
    .tgs-search::placeholder { color: #8E97A8; }
    .tgs-search:focus { border-color: var(--tgs-accent, #38D9FF); background: #ffffff14; }
    .tgs-nav { grid-area: nav; min-height: 0; overflow-y: auto; overscroll-behavior: contain; display: flex; flex-direction: column; padding: 2px 12px calc(16px + var(--tgs-bottom)); border-right: 1px solid var(--tgs-line); scrollbar-width: thin; scrollbar-color: #434954 transparent; }
    .tgs-nav-title { flex: none; margin: 16px 12px 6px; color: #8E97A8; font-size: 12px; line-height: 1.5; font-weight: 600; }
    .tgs-nav-title:first-child { margin-top: 6px; }
    .tgs-nav-group { flex: none; }
    #tigerest-settings-overlay .tgs-nav-item { position: relative; display: grid; grid-template-columns: 20px minmax(0, 1fr) auto; align-items: center; gap: 0 12px; box-sizing: border-box; width: 100%; min-height: 42px; padding: 8px 12px; border: 0; border-radius: 12px; background: none; text-align: left; font-size: 15px; color: #D7DCE6; }
    .tgs-nav-item svg { color: #A6AEBD; }
    #tigerest-settings-overlay .tgs-nav-item:hover { background: #ffffff0d; color: #fff; }
    #tigerest-settings-overlay .tgs-nav-item.active { background: rgb(var(--tgs-accent-rgb, 255 182 56) / .15); color: var(--tgs-accent-hi, #8CEAFF); font-weight: 620; }
    .tgs-nav-item.active svg { color: var(--tgs-accent, #38D9FF); }
    #tigerest-settings-overlay .is-searching .tgs-nav-item.active { background: none; color: #D7DCE6; font-weight: inherit; }
    .is-searching .tgs-nav-item.active svg { color: #A6AEBD; }
    .tgs-nav-item small, .tgs-nav-item .tgs-nav-go { display: none; }
    .tgs-nav-item[data-leaves] .tgs-nav-go { display: block; line-height: 0; }
    .tgs-nav-item[data-leaves] .tgs-nav-go svg { color: #7F8899; }
    .tgs-nav-art { flex: 1 1 0; min-height: 0; max-height: 190px; margin: auto 0 -16px; container-type: size; pointer-events: none; }
    .tgs-nav-art::before { content: ''; display: block; height: 100%; background: var(--tg-art-lounge) 50% 100% / contain no-repeat; }
    @container (max-height: 88px) { .tgs-nav-art::before { display: none; } }
    .tgs-content { grid-area: content; min-width: 0; min-height: 0; overflow: hidden auto; overscroll-behavior: contain; box-sizing: border-box; padding: 30px clamp(20px, 4vw, 64px) calc(72px + var(--tgs-bottom)); scrollbar-gutter: stable; scrollbar-width: thin; scrollbar-color: #434954 transparent; }
    .tgs-section { display: none; max-width: 820px; margin: 0 auto; }
    .tgs-section.active, .is-searching .tgs-section.has-matches { display: block; }
    .is-searching .tgs-section.active:not(.has-matches) { display: none; }
    .tgs-section-head { display: flex; align-items: flex-end; gap: 16px; margin: 0 0 22px; }
    .tgs-section-head > div { min-width: 0; }
    .tgs-section-head h2 { margin: 0; font-size: 27px; line-height: 1.3; font-weight: 700; letter-spacing: 0; }
    .tgs-section-head p { margin: 4px 0 0; color: var(--tgs-sub); font-size: 14px; line-height: 1.6; }
    #tigerest-settings-overlay .tgs-reset { flex: none; margin-left: auto; min-height: 36px; padding: 0 14px; border: 1px solid #ffffff24; border-radius: 18px; background: none; color: #D7DCE6; font-size: 13px; white-space: nowrap; }
    #tigerest-settings-overlay .tgs-reset:hover:not(:disabled) { border-color: var(--tgs-accent, #38D9FF); color: var(--tgs-accent-hi, #8CEAFF); }
    .tgs-reset:disabled { opacity: .5; cursor: default; }
    .tgs-card { margin: 0 0 22px; }
    .tgs-card-title { margin: 0 0 8px 6px; color: #C6CCD8; font-size: 14px; line-height: 1.5; font-weight: 620; }
    .tgs-card-note { margin: -4px 0 10px 6px; color: var(--tgs-sub); font-size: 13px; line-height: 1.6; }
    .tgs-rows { border-radius: 18px; background: var(--tgs-card); box-shadow: inset 0 0 0 1px var(--tgs-glass-border, transparent), var(--tgs-glass-edge, 0 0 #0000); }
    .tgs-rows > :not(:last-child) { border-bottom: 1px solid var(--tgs-line); }
    .tgs-setting { box-sizing: border-box; display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, min(300px, 44%)); align-items: center; gap: 2px 24px; min-height: 60px; margin: 0; padding: 13px 18px; }
    .tgs-setting > .tgs-setting-title { grid-column: 1; align-self: end; }
    .tgs-setting > .tgs-setting-title:nth-last-child(2) { align-self: center; grid-row: 1 / span 2; }
    .tgs-setting > .tgs-help { grid-column: 1; align-self: start; }
    .tgs-setting > .tgs-control, .tgs-setting > .tgs-switch-wrap, .tgs-setting > .tgs-field { grid-column: 2; grid-row: 1 / span 2; }
    .tgs-setting-title { display: flex; flex-wrap: wrap; align-items: center; gap: 2px 8px; margin: 0; padding: 0; color: inherit; font-size: 15px; font-weight: 500; line-height: 1.5; }
    .tgs-help { margin: 0; color: var(--tgs-sub); font-size: 13px; line-height: 1.6; white-space: pre-line; overflow-wrap: anywhere; }
    .tgs-restart { display: inline-block; padding: 0 7px; border-radius: 9px; background: rgb(var(--tgs-accent-rgb, 255 182 56) / .16); color: var(--tgs-accent-hi, #8CEAFF); font-size: 11px; line-height: 18px; font-weight: 500; }
    .tgs-control { box-sizing: border-box; width: 100%; min-width: 0; height: 40px; margin: 0; padding: 0 14px; color: inherit; background: var(--tgs-field); border: 1px solid var(--tgs-field-line); border-radius: 12px; outline: none; font: inherit; font-size: 14px; }
    select.tgs-control { appearance: none; -webkit-appearance: none; padding-right: 36px; text-overflow: ellipsis; cursor: pointer;
        background: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='12' height='8' fill='none' stroke='%23A6AEBD' stroke-width='1.8' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='M1.5 1.5 6 6l4.5-4.5'/%3E%3C/svg%3E") right 14px center / 12px 8px no-repeat, var(--tgs-field); }
    .tgs-control option, .tgs-control optgroup { color: #F6F8FC; background: #20252F; }
    .tgs-control:hover { border-color: #ffffff38; }
    .tgs-control:focus { border-color: var(--tgs-accent, #38D9FF); }
    .tgs-control:disabled { opacity: .5; cursor: default; }
    .tgs-control[aria-invalid="true"] { border-color: #ff8b84; }
    textarea.tgs-control { height: auto; min-height: 150px; padding: 12px 14px; resize: vertical; font-family: Consolas, Menlo, monospace; }
    .tgs-setting-wide { grid-template-columns: minmax(0, 1fr); align-content: start; }
    .tgs-setting-wide > .tgs-setting-title, .tgs-setting-wide > .tgs-setting-title:nth-last-child(2) { grid-row: auto; align-self: start; }
    .tgs-setting-wide > .tgs-help { order: 1; }
    .tgs-setting-wide > .tgs-control, .tgs-setting-wide > .tgs-field { grid-column: 1; grid-row: auto; order: 2; margin-top: 8px; }
    .tgs-setting-boolean { grid-template-columns: minmax(0, 1fr) auto; }
    .tgs-setting-boolean .tgs-setting-title { cursor: pointer; }
    .tgs-switch-wrap { display: flex; align-items: center; justify-content: flex-end; }
    .tgs-switch-state { display: none; }
    #tigerest-settings-overlay .tgs-switch { appearance: none; -webkit-appearance: none; position: relative; flex: none; box-sizing: border-box; width: 46px; height: 28px; margin: 0; border: 0; border-radius: 14px; background: #ffffff2b; cursor: pointer; transition: background .18s; }
    #tigerest-settings-overlay .tgs-switch::before { content: ''; position: absolute; left: 3px; top: 3px; width: 22px; height: 22px; border-radius: 50%; background: #E7EAF1; box-shadow: 0 1px 3px #0006; transition: transform .2s cubic-bezier(.3, 1.2, .5, 1), background .18s; }
    #tigerest-settings-overlay .tgs-switch:checked { background: var(--tgs-accent, #38D9FF); }
    #tigerest-settings-overlay .tgs-switch:checked::before { transform: translateX(18px); background: #fff; }
    #tigerest-settings-overlay .tgs-switch:disabled { opacity: .45; cursor: default; }
    .tgs-callout { margin: 0 0 22px; padding: 14px 18px; border-radius: 18px; background: #ffffff0a; color: #BFC6D3; font-size: 13px; line-height: 1.7; overflow-wrap: anywhere; }
    .tgs-callout strong { display: block; margin-bottom: 2px; color: var(--tgs-text, #F6F8FC); font-size: 15px; font-weight: 620; }
    .tgs-callout > .tgs-help:empty { display: none; }
    .tgs-callout > .tgs-control { max-width: 360px; margin: 6px 0 8px; }
    .tgs-actions { display: flex; flex-wrap: wrap; gap: 10px; margin: 0 0 22px; }
    .tgs-callout .tgs-actions, .tgs-setting .tgs-actions { margin: 10px 0 0; }
    .tgs-setting > .tgs-actions.tgs-field { justify-content: flex-end; margin: 0; }
    .tgs-actions:empty { display: none; }
    #tigerest-settings-overlay .tgs-action { min-height: 40px; padding: 8px 18px; border: 0; border-radius: 20px; background: #ffffff14; color: #F6F8FC; font-size: 14px; line-height: 1.5; }
    #tigerest-settings-overlay .tgs-action:hover:not(:disabled) { background: #ffffff24; }
    #tigerest-settings-overlay .tgs-action:disabled { opacity: .4; cursor: default; }
    #tigerest-settings-overlay .tgs-action.is-primary { background: var(--tgs-accent, #38D9FF); color: var(--tgs-accent-ink, #14161C); font-weight: 620; }
    #tigerest-settings-overlay .tgs-action.is-primary:hover:not(:disabled) { background: var(--tgs-accent-hi, #8CEAFF); }
    #tigerest-settings-overlay .tgs-action.is-danger { color: #FF9D97; }
    #tigerest-settings-overlay :is(button, .tgs-switch):focus-visible { outline: 2px solid var(--tgs-accent, #38D9FF); outline-offset: 2px; }
    .tgs-accent { display: grid; gap: 14px; justify-items: start; }
    .tgs-accent-swatches { display: grid; grid-template-columns: repeat(12, 42px); gap: 12px; padding: 5px 5px 0; }
    #tigerest-settings-overlay .tgs-accent-swatch { position: relative; box-sizing: border-box; width: 42px; height: 42px; padding: 0; border: 0; border-radius: 50%; background: var(--sw); box-shadow: inset 0 0 0 1px #0000003d; transition: transform .16s ease, box-shadow .16s ease; }
    #tigerest-settings-overlay .tgs-accent-swatch:hover { transform: scale(1.06); }
    #tigerest-settings-overlay .tgs-accent-swatch:focus-visible { outline: 2px solid #fff; outline-offset: 5px; }
    #tigerest-settings-overlay .tgs-accent-swatch[aria-checked="true"] { box-shadow: 0 0 0 3px var(--tgs-card), 0 0 0 5px var(--sw); }
    .tgs-accent-swatch[aria-checked="true"]::after { content: ''; position: absolute; left: 50%; top: 46%; width: 12px; height: 7px; border: solid #14161c; border-width: 0 0 3px 3px; transform: translate(-50%, -50%) rotate(-45deg); }
    .tgs-accent-foot { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 16px; padding-left: 5px; }
    .tgs-accent-status { color: #D7DCE6; font-size: 14px; }
    #tigerest-settings-overlay .tgs-accent-reset { min-height: 32px; padding: 0 14px; border: 1px solid #ffffff30; border-radius: 16px; background: none; font-size: 13px; }
    .tgs-accent-reset:disabled { opacity: .4; cursor: default; }
    .tgs-setting.tgs-home-libraries { display: block; padding: 16px 18px; }
    .tgs-home-libraries .tgs-help { margin-top: 2px; }
    .tgs-library-list { display: grid; gap: 8px; margin: 12px 0 0; padding: 0; list-style: none; }
    .tgs-library-row { display: flex; align-items: center; gap: 8px; min-height: 52px; padding: 0 10px 0 14px; border-radius: 14px; background: #ffffff0a; }
    .tgs-library-check { flex: 1; min-width: 0; display: flex; align-items: center; gap: 14px; min-height: 44px; cursor: pointer; }
    .tgs-library-name { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 15px; }
    #tigerest-settings-overlay .tgs-library-move { flex: none; min-width: 52px; min-height: 34px; padding: 0 12px; border: 0; border-radius: 17px; background: #ffffff12; color: #D7DCE6; font-size: 13px; }
    #tigerest-settings-overlay .tgs-library-move:hover:not(:disabled) { background: #ffffff24; }
    #tigerest-settings-overlay .tgs-library-move:disabled { opacity: .3; cursor: default; }
    .tgs-empty { max-width: 820px; margin: 0 auto; padding: 236px 0 0; text-align: center; color: var(--tgs-sub); line-height: 1.7; background: var(--tg-art-empty) 50% 24px / auto 200px no-repeat; }
    .tgs-found { max-width: 820px; margin: 0 auto 18px; color: var(--tgs-sub); font-size: 14px; }
    .is-searching .tgs-section { margin-bottom: 30px; }
    .is-searching .tgs-section-head { align-items: center; margin-bottom: 12px; }
    .is-searching .tgs-section-head h2 { font-size: 18px; }
    .is-searching .tgs-section-head p, #tigerest-settings-overlay .is-searching .tgs-reset, .is-searching .tgs-card-note { display: none; }
    #tigerest-settings-overlay .tgs-open-section { display: none; flex: none; margin-left: auto; min-height: 32px; padding: 0 12px; border: 0; border-radius: 16px; background: #ffffff12; font-size: 13px; }
    #tigerest-settings-overlay .is-searching .tgs-open-section { display: block; }
    #tigerest-settings-overlay .tgs-unmatched { display: none; }
    .tgs-status { position: absolute; left: 50%; bottom: calc(26px + var(--tgs-bottom)); z-index: 5; box-sizing: border-box; width: max-content; max-width: min(560px, calc(100% - 32px)); padding: 11px 20px; border-radius: 22px; background: #2A303C; box-shadow: 0 12px 36px #0007; color: #F6F8FC; font-size: 14px; line-height: 1.5; text-align: center; overflow-wrap: anywhere;
        visibility: hidden; opacity: 0; transform: translate(-50%, 10px); transition: opacity .18s, transform .18s, visibility 0s .18s; pointer-events: none; }
    .tgs-status.is-shown { visibility: visible; opacity: 1; transform: translate(-50%, 0); transition-delay: 0s; }
    /* The editors that live in a page of their own keep their layout and take the window's surfaces. */
    #tigerest-settings-overlay .tgs-mpvconf { margin-top: 0; }
    #tigerest-settings-overlay .tgs-mpvconf h3 { font-size: 17px; font-weight: 640; }
    #tigerest-settings-overlay .tgs-conf-help { border: 0; border-radius: 16px; background: #ffffff0a; }
    #tigerest-settings-overlay .tgs-conf-editor { border-color: #ffffff1c; border-radius: 14px; }
    #tigerest-settings-overlay .tsc-group { padding: 12px 18px; border-radius: 18px; background: var(--tgs-card); }
    #tigerest-settings-overlay .tsc-group > .tsc-row:last-child { border-bottom: 0; }
    #tigerest-settings-overlay .tsc-row { grid-template-columns: minmax(0, 1fr) auto; min-height: 0; padding: 9px 0; }
    #tigerest-settings-overlay .tsc-root :is(.tsc-key, .tsc-add, .tsc-button, input[type=text]) { border-radius: 9px; }
    @media (min-width: 761px) and (max-width: 1080px) { .tgs-accent-swatches { grid-template-columns: repeat(6, 42px); } }
    /* A phone: the list first, then one page at a time. */
    @media (max-width: 760px) {
        .tgs-dialog { grid-template-columns: minmax(0, 1fr); grid-template-rows: auto minmax(0, 1fr); grid-template-areas: "head" "main"; }
        .tgs-header { gap: 12px 10px; padding: 12px 16px 10px; border-right: 0; }
        #tigerest-settings-overlay .tgs-close { width: 40px; height: 40px; }
        .tgs-title { font-size: 20px; }
        .tgs-nav, .tgs-content { grid-area: main; }
        .tgs-dialog[data-view="page"] :is(.tgs-nav, .tgs-title, .tgs-find) { display: none; }
        .tgs-dialog[data-view="list"]:not(.is-searching) .tgs-content, .tgs-dialog.is-searching .tgs-nav { display: none; }
        .tgs-dialog[data-view="page"] .tgs-page-title { display: block; font-size: 20px; }
        #tigerest-settings-overlay .tgs-dialog[data-view="page"] .tgs-all { display: inline-flex; align-items: center; justify-content: center; width: 40px; height: 40px; padding: 0; border: 0; border-radius: 50%; background: none; color: #C6CCD8; }
        .tgs-search { height: 44px; border-radius: 22px; font-size: 16px; }
        .tgs-nav { display: block; border-right: 0; padding: 4px 16px calc(32px + var(--tgs-bottom)); }
        .tgs-nav-title { margin: 20px 4px 8px; font-size: 13px; }
        .tgs-nav-group { border-radius: 18px; background: var(--tgs-card); overflow: hidden; }
        #tigerest-settings-overlay .tgs-nav-item { grid-template-columns: 24px minmax(0, 1fr) auto; min-height: 62px; padding: 10px 14px; border-radius: 0; font-size: 16px; color: var(--tgs-text, #F6F8FC); }
        .tgs-nav-item:not(:last-child)::after { content: ''; position: absolute; left: 50px; right: 0; bottom: 0; border-bottom: 1px solid var(--tgs-line); }
        #tigerest-settings-overlay .tgs-nav-item.active { background: none; color: inherit; font-weight: inherit; }
        .tgs-nav-item svg { color: var(--tgs-accent, #38D9FF); }
        .tgs-nav-item small { display: block; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--tgs-sub); font-size: 13px; line-height: 1.5; font-weight: 400; }
        .tgs-nav-item .tgs-nav-go { display: block; line-height: 0; }
        .tgs-nav-item .tgs-nav-go svg { color: #6E7787; }
        .tgs-nav-art { display: none; }
        .tgs-content { padding: 6px 16px calc(48px + var(--tgs-bottom)); scrollbar-gutter: auto; }
        .tgs-dialog[data-view="page"] .tgs-section-head h2 { display: none; }
        .tgs-section-head { align-items: center; margin-bottom: 16px; }
        .tgs-section-head p { margin: 0; }
        .tgs-setting { padding: 13px 16px; }
        .tgs-setting:not(.tgs-setting-boolean) { grid-template-columns: minmax(0, 1fr); }
        .tgs-setting:not(.tgs-setting-boolean) > .tgs-setting-title { grid-row: auto; align-self: start; }
        .tgs-setting:not(.tgs-setting-boolean) > .tgs-help { order: 1; }
        .tgs-setting:not(.tgs-setting-boolean) > :is(.tgs-control, .tgs-field) { grid-column: 1; grid-row: auto; order: 2; margin-top: 8px; }
        .tgs-setting > .tgs-actions.tgs-field { justify-content: flex-start; }
        .tgs-control { height: 44px; font-size: 16px; }
        .tgs-accent-swatches { box-sizing: border-box; width: 100%; grid-template-columns: repeat(6, minmax(0, 46px)); justify-content: space-between; }
        #tigerest-settings-overlay .tgs-accent-swatch { width: 100%; height: auto; aspect-ratio: 1; }
        .tgs-library-row { padding: 0 8px 0 12px; }
        #tigerest-settings-overlay .tsc-row { grid-template-columns: minmax(0, 1fr); }
        #tigerest-settings-overlay .tsc-keys { justify-content: flex-start; }
    }
    @media (pointer: coarse) { #tigerest-settings-overlay :is(.tgs-nav-item) { min-height: 46px; } #tigerest-settings-overlay .tgs-library-move { min-height: 44px; } #tigerest-settings-overlay :is(.tgs-reset, .tgs-accent-reset) { min-height: 40px; } }
    @media (prefers-reduced-motion: reduce) { #tigerest-settings-overlay :is(.tgs-switch, .tgs-switch::before, .tgs-status, .tgs-accent-swatch, .tgs-close) { transition: none; } }
    html[data-tigerest-motion="off"] #tigerest-settings-overlay :is(.tgs-switch, .tgs-status, .tgs-accent-swatch, .tgs-close), html[data-tigerest-motion="off"] #tigerest-settings-overlay .tgs-switch::before { transition: none; }
`;

const tigerestSettingsElement = (tag, className, text) => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
};
let tigerestSettingsIds = 0;
// The parts a settings page is made of: a card, a row in it, and the controls.
// embySettings.js builds the account's pages from the same parts.
const tigerestSettingsParts = Object.freeze({
    element: tigerestSettingsElement,
    glyph: tigerestSettingsGlyph,
    card(title, note) {
        const node = tigerestSettingsElement('div', 'tgs-card'), rows = tigerestSettingsElement('div', 'tgs-rows');
        if (title) node.appendChild(tigerestSettingsElement('h3', 'tgs-card-title', title));
        if (note) node.appendChild(tigerestSettingsElement('p', 'tgs-card-note', note));
        node.appendChild(rows);
        return {node, rows};
    },
    row({setting, title, help, control, words = '', restart = false, wide = false, id}) {
        const row = tigerestSettingsElement('div', 'tgs-setting');
        row.dataset.setting = setting;
        row.dataset.search = `${words} ${title} ${help || ''}`.toLowerCase();
        const label = tigerestSettingsElement('label', 'tgs-setting-title');
        label.appendChild(tigerestSettingsElement('span', '', title));
        if (restart) label.appendChild(tigerestSettingsElement('span', 'tgs-restart', purefinT('settings.restartRequired')));
        const input = control.matches('input,select,textarea') ? control : control.querySelector('input,select,textarea');
        if (input) {
            input.id ||= id || `tgs-input-${++tigerestSettingsIds}`;
            label.htmlFor = input.id;
            if (control.matches('.tgs-switch-wrap')) row.classList.add('tgs-setting-boolean');
        }
        if (wide || control.matches('textarea')) row.classList.add('tgs-setting-wide');
        if (!control.matches('.tgs-control,.tgs-switch-wrap')) control.classList.add('tgs-field');
        row.append(label, control);
        if (help) {
            const text = tigerestSettingsElement('div', 'tgs-help', help);
            text.id = `tgs-help-${++tigerestSettingsIds}`;
            input?.setAttribute('aria-describedby', text.id);
            row.appendChild(text);
        }
        return row;
    },
    toggle(checked, change) {
        const node = tigerestSettingsElement('div', 'tgs-switch-wrap'), state = tigerestSettingsElement('span', 'tgs-switch-state', checked ? purefinT('settings.on') : purefinT('common.close'));
        const input = tigerestSettingsElement('input', 'tgs-switch');
        input.type = 'checkbox'; input.checked = checked;
        input.addEventListener('change', () => { state.textContent = input.checked ? purefinT('settings.on') : purefinT('common.close'); change(input.checked, input); });
        node.append(state, input);
        return node;
    },
    // options: [{value, title}]
    choice(options, current, change) {
        const select = tigerestSettingsElement('select', 'tgs-control');
        const unset = current === undefined || current === null;
        const chosen = options.findIndex(option => unset || current === '' ? option.value === '' : option.value == current);
        options.forEach((option, index) => {
            const item = tigerestSettingsElement('option', '', option.title);
            item.value = String(index);
            item.selected = index === chosen;
            select.appendChild(item);
        });
        // A value from elsewhere (a font picked in professional mode) is shown as it is.
        if (!unset && chosen < 0) {
            const item = tigerestSettingsElement('option', '', purefinT('settings.currentValue', { value: current }));
            item.value = ''; item.selected = true; item.disabled = true;
            select.appendChild(item);
        }
        select.addEventListener('change', () => { if (select.value !== '') change(options[Number(select.value)].value, select); });
        return select;
    }
});

// The settings window. It covers the whole page, Emby's header and drawer
// included. onReturn(close) leaves through the router when a page of Emby's
// lies under the window; without it the window just closes.
async function mountTigerestSettings(host = null, initialSection = null, onReturn = null, signal = null, options = {}) {
    await initCompleted;
    // One that is only fading away makes room.
    const standing = document.getElementById('tigerest-settings-overlay');
    if (signal?.aborted || standing && !window.TigerestMotion?.finish(standing)) return;

    const {element, card: makeCard, row: makeRow, toggle, choice} = tigerestSettingsParts;
    const returnFocus = document.activeElement;
    const priorBodyOverflow = document.body.style.overflow;
    const api = options.apiProvider?.() || null;
    const accountPages = window.TigerestEmbySettings?.supports?.(api) ? window.TigerestEmbySettings : null;
    // An administrator may open another person's pages: then only the
    // account's options are here, and this device's stay out of it.
    const person = accountPages && options.userId && options.userId !== api.getCurrentUserId?.() ? options.userId : null;
    const categories = new Map(person ? [] : getTigerestSettingsCategories().map(entry => [entry.key, {...entry, client: true}]));
    for (const entry of accountPages?.categories() || []) {
        const client = categories.get(entry.key);
        categories.set(entry.key, {...entry, ...client, subtitle: client ? entry.together : entry.subtitle, account: true});
    }
    const restartSettings = new Set([
        'home.startupFullscreen',
        'main.enableMPV',
        'mpv.renderBackend',
        'mpv.enableUosc',
        'mpv.enableConsole',
        'mpv.enableDanmaku',
        'danmaku.bold',
        'danmaku.fontsize',
        'danmaku.outline',
        'danmaku.shadow',
        'danmaku.scrolltime',
        'danmaku.opacity',
        'danmaku.displayarea'
    ]);
    // On the desktop the mpv.conf editor owns these: the quality preset, the
    // profile parameters and the playback options are lines of that file.
    // Android and iPad keep the plain settings, which they apply themselves.
    const desktopMpvEditor = !window.tigerestAndroidApi && !window.tigerestIPadApi &&
        typeof window.tigerestCreateMpvConfEditor === 'function' && typeof window.api?.player?.mpvConfState === 'function';
    const editorMpvSettings = new Set([
        'configMode',
        'systemConfigDir',
        'advancedProfileOverrides',
        'shaderPreset',
        'scale',
        'cscale',
        'dscale',
        'interpolation',
        'tscale',
        'deband',
        'debandIterations',
        'debandThreshold',
        'debandRange',
        'debandGrain',
        'sigmoidUpscaling',
        'correctDownscaling',
        'scaleAntiring',
        'cscaleAntiring',
        'targetColorspaceHint',
        'iccProfileAuto',
        'toneMapping',
        'gamutMappingMode',
        'hdrComputePeak',
        'ditherDepth',
        'blendSubtitles',
        'audioLanguage',
        'subtitleLanguage',
        'cachePause',
        'demuxerMaxBackBytes',
        'screenshotFormat',
        'screenshotDirectory'
    ]);

    const css = document.createElement('style');
    css.id = 'tigerest-settings-style';
    css.textContent = TIGEREST_SETTINGS_CSS;

    const overlay = element('div');
    overlay.id = 'tigerest-settings-overlay';
    const dialog = element('div', 'tgs-dialog');
    dialog.setAttribute('role', 'dialog');
    dialog.setAttribute('aria-modal', 'true');
    dialog.setAttribute('aria-labelledby', 'tgs-settings-title');
    overlay.appendChild(dialog);

    const header = element('div', 'tgs-header');
    const closeButton = element('button', 'tgs-close');
    closeButton.type = 'button';
    closeButton.title = purefinT('settings.back');
    closeButton.setAttribute('aria-label', purefinT('settings.back'));
    closeButton.innerHTML = tigerestSettingsGlyph('back', 20);
    const headingTitle = element('h1', 'tgs-title', purefinT('common.settings'));
    headingTitle.id = 'tgs-settings-title';
    const pageTitle = element('h1', 'tgs-page-title');
    const allButton = element('button', 'tgs-all');
    allButton.type = 'button';
    allButton.title = purefinT('settings.allSettings');
    allButton.setAttribute('aria-label', purefinT('settings.allSettings'));
    allButton.innerHTML = tigerestSettingsGlyph('list', 22);
    const find = element('label', 'tgs-find');
    find.innerHTML = tigerestSettingsGlyph('search', 17);
    const search = element('input', 'tgs-search');
    search.type = 'search';
    search.placeholder = purefinT('settings.searchSettings');
    search.setAttribute('aria-label', purefinT('settings.searchSettings'));
    find.appendChild(search);
    header.append(closeButton, headingTitle, pageTitle, allButton, find);

    const nav = element('nav', 'tgs-nav');
    nav.setAttribute('aria-label', purefinT('settings.categories'));
    const navArt = element('div', 'tgs-nav-art');
    navArt.setAttribute('aria-hidden', 'true');
    nav.appendChild(navArt);
    const content = element('main', 'tgs-content');
    const status = element('div', 'tgs-status');
    status.setAttribute('role', 'status');
    dialog.append(header, nav, content);
    overlay.appendChild(status);

    const phone = window.matchMedia('(max-width: 760px)');
    const navButtons = new Map(), groups = new Map();
    const navGroup = (title, entries, build) => {
        if (!entries.length) return;
        const group = element('div', 'tgs-nav-group');
        for (const entry of entries) group.appendChild(build(entry));
        navArt.before(element('h2', 'tgs-nav-title', title), group);
    };
    const navItem = (entry, leaves = false) => {
        const button = element('button', 'tgs-nav-item');
        button.type = 'button';
        button.innerHTML = tigerestSettingsGlyph(entry.glyph, 20);
        const text = element('span'), go = element('span', 'tgs-nav-go');
        text.append(element('span', 'tgs-nav-text', entry.title), element('small', '', entry.subtitle));
        go.innerHTML = tigerestSettingsGlyph(leaves ? 'out' : 'next', leaves ? 15 : 17);
        if (leaves) button.dataset.leaves = '';
        button.append(text, go);
        return button;
    };
    const orderedSections = [];
    const placed = new Set(TIGEREST_SETTINGS_NAV.flatMap(([, keys]) => keys));
    TIGEREST_SETTINGS_NAV.forEach(([title, keys], index) => {
        // A section this window has not heard of goes into the last group.
        const unplaced = index === TIGEREST_SETTINGS_NAV.length - 1 ? [...categories.keys()].filter(key => !placed.has(key)) : [];
        const entries = [...keys, ...unplaced].map(key => categories.get(key)).filter(Boolean);
        orderedSections.push(...entries);
        navGroup(title, entries, entry => {
            const button = navItem(entry);
            button.dataset.section = entry.key;
            button.addEventListener('click', () => { clearSearch(); activate(entry.key); });
            navButtons.set(entry.key, button);
            return button;
        });
    });

    const known = key => orderedSections.some(entry => entry.key === key);
    const remembered = (() => { try { return sessionStorage.getItem('tigerestSettingsTab'); } catch (error) { return null; } })();
    let activeSection = [initialSection, remembered].find(known) || orderedSections[0]?.key || 'main';
    // A phone opens on the list unless a page was asked for by name.
    let listSeen = !known(initialSection);
    dialog.dataset.view = listSeen ? 'list' : 'page';

    let disposed = false, cleaned = false, statusTimer = 0;
    const notify = (message, lasting = 2400) => {
        status.textContent = message;
        status.classList.add('is-shown');
        clearTimeout(statusTimer);
        statusTimer = setTimeout(() => status.classList.remove('is-shown'), lasting);
    };
    const showSaved = message => notify(message);
    // Messages from the player about the user's mpv.conf (RIFE pausing or
    // restoring conflicting lines) and rejected input stay visible longer
    // than a plain save.
    const showMpvConfMessage = message => notify(message, 8000);
    // The page's own confirmation. A native confirm() blocks the page until
    // its dialog closes, and the Qt dialog can open where the user cannot
    // see it, which leaves the settings page frozen.
    let cancelConfirmation = null;
    const confirmInPage = (title, message, okLabel) => new Promise(resolve => {
        cancelConfirmation?.();
        const before = document.activeElement;
        const modal = element('div', 'tgs-confirm-modal');
        modal.style.cssText = 'position:fixed;inset:0;z-index:100002;display:flex;align-items:center;justify-content:center;background:#05070cb8';
        const box = element('div');
        box.setAttribute('role', 'alertdialog');
        box.setAttribute('aria-modal', 'true');
        box.setAttribute('aria-label', title);
        box.style.cssText = 'box-sizing:border-box;width:min(440px,calc(100vw - 40px));padding:24px;color:#F6F8FC;background:#20252F;border-radius:22px;box-shadow:0 24px 70px #000a;font:14px/1.7 system-ui,"Microsoft YaHei UI",sans-serif;text-align:left';
        box.appendChild(element('div', '', title)).style.cssText = 'font-size:18px;line-height:1.5;font-weight:640';
        if (message) box.appendChild(element('div', '', message)).style.cssText = 'margin-top:8px;color:#B7BECB;white-space:pre-line';
        const actions = element('div');
        actions.style.cssText = 'display:flex;justify-content:flex-end;gap:10px;margin-top:22px';
        const finish = value => {
            cancelConfirmation = null;
            if (window.TigerestMotion) TigerestMotion.close(modal, undefined, {box});
            else modal.remove();
            document.removeEventListener('keydown', onKey, true);
            // With nothing focused the next Escape would close the settings and take Emby one page back as well.
            if (before?.isConnected && (document.activeElement === document.body || modal.contains(document.activeElement))) before.focus({preventScroll: true});
            resolve(value);
        };
        cancelConfirmation = () => finish(false);
        const onKey = event => {
            if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); finish(false); }
        };
        const button = (label, value, colours) => {
            const node = element('button', '', label);
            node.type = 'button';
            node.style.cssText = 'min-height:40px;margin:0;padding:8px 20px;border:0;border-radius:20px;font:inherit;cursor:pointer;' + colours;
            node.addEventListener('click', () => finish(value));
            actions.appendChild(node);
            return node;
        };
        button(purefinT('server.cancel'), false, 'color:#F6F8FC;background:#ffffff17');
        const ok = button(okLabel, true, 'color:var(--tgs-accent-ink, #14161C);background:var(--tgs-accent, #38D9FF);font-weight:620');
        box.appendChild(actions);
        modal.appendChild(box);
        document.addEventListener('keydown', onKey, true);
        document.body.appendChild(modal);
        ok.focus();
        window.TigerestMotion?.open(modal, {box});
    });

    const settingControls = new Map();
    let account = null;
    const accountAbort = new AbortController();
    let mpvDiagnostics = {};
    let mpvConfEditor = null, rifeExtensionPanel = null, shortcutEditor = null;
    const saveSetting = (section, key, value) => {
        jmpInfo.settings[section][key] = value;
        if (section === 'appearance' && key === 'accent') window.TigerestAppearance?.applyAccent(value);
        if (section === 'appearance' && key === 'builtInTheme') {
            const enabled = Boolean(value);
            if (window.__tigerestBootstrap?.settings?.appearance) window.__tigerestBootstrap.settings.appearance.builtInTheme = enabled;
            try { window.localStorage.setItem('purefin_builtInTheme', String(enabled)); } catch {}
            setTimeout(() => window.location.reload(), 120);
        }
        if (section === 'appearance' && key === 'motion') window.TigerestMotion?.refresh();
        if (section === 'video' && key === 'aiRife') updateRifeStatus();
        if (section === 'video' && (key === 'aiRifeModel' || key === 'aiRifeTarget')) {
            const control = settingControls.get(key);
            if (control?.input) control.input.setSavedValue(value);
            else if (control) control.select.value = String(control.options.findIndex(option => option.value == value));
            rifeExtensionPanel?.refreshPreferences();
        }
        showSaved(restartSettings.has(`${section}.${key}`) ? purefinT('settings.savedTakesEffectAfterA')
            : section === 'video' && (key.startsWith('aiRife') || key.startsWith('vfg') || key.startsWith('nativeInterpolation'))
                || section === 'danmaku' && key === 'apiServer' ? purefinT('settings.savedTakesEffectWithThe') : purefinT('settings.savedAndApplied'));
    };

    let rifeCallout = null;
    const updateRifeStatus = () => {
        if (!rifeCallout || !mpvDiagnostics.rife) return;
        const enabled = Boolean(jmpInfo.settings.video.aiRife);
        const rife = mpvDiagnostics.rife;
        if (enabled && !rife.runtimeAvailable) {
            rifeCallout.textContent = typeof window.api.player.rifeExtensionStatus === 'function'
                ? purefinT('settings.aiInterpolationOnPleaseInstall')
                : purefinT('settings.aiInterpolationOnButThe');
        } else if (enabled && rife.state === 0) {
            rifeCallout.textContent = purefinT('settings.aiInterpolationOnTakesEffect');
        } else if (!enabled && (rife.state === 1 || rife.state === 2)) {
            rifeCallout.textContent = purefinT('settings.aiInterpolationOffTakesEffect');
        } else {
            rifeCallout.textContent = enabled ? rife.status : purefinT('settings.aiInterpolationOff');
        }
    };

    const show = section => {
        for (const [key, button] of navButtons) {
            button.classList.toggle('active', key === section);
            if (key === section) button.setAttribute('aria-current', 'page');
            else button.removeAttribute('aria-current');
        }
        for (const [key, group] of groups) group.node.classList.toggle('active', key === section);
        pageTitle.textContent = categories.get(section)?.title || purefinT('common.settings');
        account?.pages?.shown(section);
    };
    const showView = view => {
        const turned = phone.matches && dialog.dataset.view !== view;
        if (view === 'list') listSeen = true;
        dialog.dataset.view = view;
        if (turned) window.TigerestMotion?.enter(view === 'list' ? nav : content,
            {x: view === 'list' ? '-32%' : '32%', time: 300, easing: 'cubic-bezier(.32,.72,0,1)'});
        return turned;
    };
    // The cards of a page come in one after the other, from the side the page has in the list.
    const arrive = (section, rise) => {
        const group = groups.get(section);
        if (group) window.TigerestMotion?.arrive([...group.node.children].flatMap(part => [group.before, group.after].includes(part) ? [...part.children] : part),
            {step: 22, max: 8, rise, duration: 200});
    };
    const activate = async section => {
        if (!known(section)) return;
        if (activeSection === 'mpv' && section !== 'mpv' && mpvConfEditor?.pendingErrors()
            && await mpvConfEditor.confirmLeave() === 'stay') return;
        if (disposed) return;
        const place = key => orderedSections.findIndex(entry => entry.key === key), rise = Math.sign(place(section) - place(activeSection)) * 14;
        activeSection = section;
        try { sessionStorage.setItem('tigerestSettingsTab', section); } catch (error) { /* private window */ }
        show(section);
        const turned = showView('page');
        content.scrollTop = 0;
        if (rise && !turned) arrive(section, rise);
    };

    const makeControl = (section, setting, currentValue) => {
        const key = setting.key;
        if (section === 'appearance' && key === 'accent')
            return createTigerestAccentControl({element, value: currentValue, save: value => saveSetting(section, key, value)});
        if (section === 'video' && key === 'aiRifeTarget') {
            const input = createRifeTargetControl({element, value:currentValue,
                save:value => saveSetting(section, key, value), notify:showSaved});
            settingControls.set(key, {input});
            return input;
        }
        if (setting.options) {
            const titled = setting.options.map(option => ({value: option.value,
                title: option.title.replace(`${section}.${key}.`, '').replace(`${section}.`, '')}));
            const select = choice(titled, currentValue, value => saveSetting(section, key, value));
            if (section === 'video') settingControls.set(key, {select, options: setting.options});
            return select;
        }

        if (setting.inputType === 'textarea') {
            const textarea = element('textarea', 'tgs-control');
            textarea.value = currentValue == null ? '' : currentValue;
            textarea.spellcheck = false;
            textarea.addEventListener('change', () => saveSetting(section, key, textarea.value));
            return textarea;
        }

        if (typeof currentValue === 'boolean') return toggle(currentValue, value => saveSetting(section, key, value));

        const input = element('input', 'tgs-control');
        input.type = setting.inputType === 'number' || typeof currentValue === 'number' ? 'number' : 'text';
        input.value = currentValue == null ? '' : currentValue;
        // The phone and iPad hosts check the Danmaku service address themselves.
        const danmakuApiServer = section === 'danmaku' && key === 'apiServer'
            && !window.tigerestAndroidApi && !window.tigerestIPadApi;
        if (danmakuApiServer) {
            input.spellcheck = false;
            input.placeholder = purefinT('settings.leaveEmpty');
        }
        input.addEventListener('change', () => {
            if (danmakuApiServer) {
                const checked = tigerestDanmakuApiServers(input.value);
                if (checked.error) {
                    input.setAttribute('aria-invalid', 'true');
                    showMpvConfMessage(checked.error);
                    return;
                }
                input.removeAttribute('aria-invalid');
                input.value = checked.value;
                saveSetting(section, key, checked.value);
                return;
            }
            saveSetting(section, key, input.type === 'number' ? Number(input.value) : input.value);
        });
        return input;
    };

    // The player's present state, for the MPV page.
    const mpvSummary = () => {
        const activeRoot = jmpInfo.mpvConfigDir || purefinT('settings.notDetermined');
        const shaderFiles = Array.isArray(mpvDiagnostics.shaderFiles) ? mpvDiagnostics.shaderFiles : [];
        const shaderNames = shaderFiles
            .slice(0, 4)
            .map(path => String(path).replaceAll('\\', '/').split('/').pop())
            .join(', ');
        const profileName = mpvDiagnostics.configuredProfile || purefinT('settings.notSetMpvDefault');
        const shaderSummary = shaderFiles.length
            ? `${shaderFiles.length}: ${shaderNames}${shaderFiles.length > 4 ? '…' : ''}`
            : purefinT('settings.none');
        const rendererName = mpvDiagnostics.renderBackend === 'gpu-next-native'
            ? purefinT('settings.gpuNextEmbedded')
            : purefinT('settings.libmpvRenderApiCompatibility');
        const activeVo = mpvDiagnostics.currentVo || mpvDiagnostics.configuredVo || purefinT('settings.waitingForPlayback');
        const actualScale = [
            purefinT('diagnostics.luma', { value: mpvDiagnostics.scale || purefinT('common.unknown') }),
            purefinT('diagnostics.chroma', { value: mpvDiagnostics.cscale || purefinT('common.unknown') }),
            purefinT('diagnostics.downscale', { value: mpvDiagnostics.dscale || purefinT('common.unknown') })
        ].join(' / ');
        const sourceSize = mpvDiagnostics.sourceWidth && mpvDiagnostics.sourceHeight
            ? `${mpvDiagnostics.sourceWidth}×${mpvDiagnostics.sourceHeight}`
            : purefinT('settings.waitingForPlayback');
        const outputSize = mpvDiagnostics.outputWidth && mpvDiagnostics.outputHeight
            ? `${mpvDiagnostics.outputWidth}×${mpvDiagnostics.outputHeight}`
            : purefinT('settings.waitingForPlayback');
        const passSummary = mpvDiagnostics.voPassesAvailable
            ? purefinT('diagnostics.passesAvailable', { fresh: mpvDiagnostics.freshPassCount || 0, redraw: mpvDiagnostics.redrawPassCount || 0 })
            : purefinT('settings.waitingForTheFirstFrame');
        return purefinT('diagnostics.playerSummary', { activeRoot, rendererName, activeVo, profileName, sourceSize, outputSize, actualScale, shaderSummary, passSummary });
    };
    const readDiagnostics = async () => {
        try {
            mpvDiagnostics = await window.api.player.mpvDiagnostics() || {};
        } catch (error) {
            console.warn('Unable to read MPV diagnostics', error);
        }
    };

    const clientActions = () => {
        const actions = element('div', 'tgs-actions');
        const add = (label, action) => {
            const button = element('button', 'tgs-action', label);
            button.type = 'button';
            button.addEventListener('click', action);
            actions.appendChild(button);
        };
        if (window.TigerestUpdate) add(purefinT('update.check'), () => window.TigerestUpdate.check().catch(() => {}));
        add(purefinT('settings.changeServer'), () => window.tigerestSwitchServer());
        // Starts on the home page; from the first-run page, once a server's home page opens.
        if (window.TigerestTour) add(purefinT('settings.showTheIntroductionAgain'), async () => { if (await leave()) window.TigerestTour.replay(); });
        if (!window.tigerestAndroidApi) add(purefinT('settings.openDownloadsAndOfflineMedia'), async () => { if (await leave()) window.tigerestOpenOfflineLibrary(); });
        if (window.tigerestIPadApi) add(purefinT('settings.manageProfiles'), async () => { if (await leave()) window.api.system.openProfiles(); });
        return actions;
    };
    const resetSection = async (entry, button) => {
        const section = entry.key;
        if (section === 'shortcuts') {
            // The bindings are one hidden setting, which the generic reset keeps.
            if (await confirmInPage(purefinT('settings.resetAllShortcutsToDefaults'), '', purefinT('settings.reset'))) shortcutEditor?.resetAll();
            return;
        }
        const note = section === 'mpv' && desktopMpvEditor
            ? purefinT('settings.resetsOnlyTheSwitchesOn')
            : entry.account ? purefinT('settings.resetsOnlyLocalAppSettings') : '';
        if (!(await confirmInPage(purefinT('settings.confirmResetSection', { title: entry.title }), note, purefinT('settings.reset'))) || cleaned) return;
        button.disabled = true;
        try {
            await window.api.settings.resetToDefault(section);
            if (section === 'video' || section === 'mpv') await readDiagnostics();
        } catch (error) {
            if (cleaned) return;
            button.disabled = false;
            showSaved(purefinT('settings.failedToRestoreDefaultsPlease'));
            return;
        }
        if (cleaned) return;
        // QWebChannel has updated the settings snapshot: build the page again from it.
        const previous = groups.get(section);
        previous.dispose();
        const next = buildSection(entry);
        groups.set(section, next);
        previous.node.replaceWith(next.node);
        show(activeSection);
        fillAccount(section);
        next.node.querySelector('.tgs-reset')?.focus({preventScroll: true});
        showSaved(purefinT('settings.defaultsRestored'));
    };

    const buildSection = entry => {
        const section = entry.key, disposers = [];
        const group = element('section', 'tgs-section');
        group.dataset.section = section;
        group.dataset.search = `${entry.title} ${entry.subtitle} ${TIGEREST_SETTINGS_WORDS[section] || ''}`.toLowerCase();
        group.id = `tgs-section-${section}`;
        group.setAttribute('aria-labelledby', `tgs-section-title-${section}`);
        const groupHead = element('div', 'tgs-section-head');
        const groupTitle = element('div');
        const title = element('h2', '', entry.title);
        title.id = `tgs-section-title-${section}`;
        groupTitle.append(title, element('p', '', entry.subtitle));
        const open = element('button', 'tgs-open-section', purefinT('settings.openThisPage'));
        open.type = 'button';
        open.addEventListener('click', () => { clearSearch(); activate(section); });
        groupHead.append(groupTitle, open);
        group.appendChild(groupHead);
        // Where the account's options of this page go: the choice of a track
        // before the sound's output, the rest after the client's own.
        const before = element('div', 'tgs-account-first'), after = element('div', 'tgs-account-last');
        if (entry.client) {
            const reset = element('button', 'tgs-reset', purefinT('settings.resetThisPage'));
            reset.type = 'button';
            reset.addEventListener('click', () => resetSection(entry, reset));
            groupHead.appendChild(reset);
            if (section === 'main') group.appendChild(clientActions());
            if (section === 'mpv' && window.tigerestIPadApi) {
                const advanced = element('button', 'tgs-action', purefinT('settings.shadersAndDiagnostics'));
                advanced.type = 'button';
                advanced.addEventListener('click', () => window.api.system.openQualitySettings());
                const actions = element('div', 'tgs-actions');
                actions.appendChild(advanced);
                group.appendChild(actions);
            }
            if (section === 'video' && mpvDiagnostics.rife) {
                rifeCallout = element('div', 'tgs-callout');
                updateRifeStatus();
                group.appendChild(rifeCallout);
            }
            if (section === 'video') {
                const panel = rifeExtensionPanel = createRifeExtensionPanel({element, player: window.api.player,
                    settings: jmpInfo.settings.video, save: (key, value) => saveSetting('video', key, value), notify: showSaved});
                if (panel) { group.appendChild(panel.node); disposers.push(() => panel.dispose()); }
            }
            if (section === 'mpv' && !window.tigerestAndroidApi && !window.tigerestIPadApi)
                group.appendChild(element('div', 'tgs-callout', mpvSummary()));
        }
        group.appendChild(before);

        if (entry.client) {
            const values = jmpInfo.settings[section];
            const descriptions = new Map(jmpInfo.settingsDescriptions[section].map(setting => [setting.key, setting]));
            const offered = setting => setting && !(section === 'mpv' && desktopMpvEditor && editorMpvSettings.has(setting.key))
                // Frame generation needs its plugin, script and NVIDIA's runtime next to the
                // program; a build without them does not offer it.
                && !(section === 'video' && setting.key.startsWith('vfg') && !mpvDiagnostics.vfg?.configured);
            const cards = [...(TIGEREST_SETTINGS_CARDS[section] || [])];
            const named = new Set(cards.flatMap(([, keys]) => keys));
            cards.push([cards.length ? purefinT('settings.more') : '', [...descriptions.keys()].filter(key => !named.has(key))]);
            for (const [name, keys] of cards) {
                const settings = keys.map(key => descriptions.get(key)).filter(offered);
                if (!settings.length) continue;
                const {node, rows} = makeCard(name);
                for (const setting of settings) {
                    const path = `${section}.${setting.key}`;
                    const row = makeRow({setting: path, title: setting.displayName || setting.key, help: setting.help,
                        control: makeControl(section, setting, values[setting.key]), words: `${entry.title} ${name} ${setting.key}`,
                        restart: restartSettings.has(path), wide: TIGEREST_WIDE_SETTINGS.has(path), id: `tgs-input-${section}-${setting.key}`});
                    // The player's own reason: no VapourSynth runtime, or not an RTX 40/50 card.
                    if (path === 'video.vfg' && (mpvDiagnostics.vfg.gpuSupported === false || !mpvDiagnostics.vfg.runtime))
                        row.appendChild(element('div', 'tgs-help', purefinT('settings.vfgUnavailable', { reason: mpvDiagnostics.vfg.reason })));
                    rows.appendChild(row);
                }
                group.appendChild(node);
            }
            if (section === 'mpv' && desktopMpvEditor) {
                const editor = mpvConfEditor = window.tigerestCreateMpvConfEditor({element, player: window.api.player, settings: jmpInfo.settings.mpv,
                    saveSetting: (sectionName, key, value) => { jmpInfo.settings[sectionName][key] = value; },
                    notify: showSaved});
                group.appendChild(editor.node);
                disposers.push(() => editor.dispose());
            }
            if (section === 'shortcuts') {
                const editor = shortcutEditor = window.TigerestShortcuts?.createEditor({player: window.api.player,
                    save: json => saveSetting('shortcuts', 'bindings', json), notify: showSaved,
                    rowClass: 'tgs-setting', searchPrefix: entry.title}) || null;
                group.appendChild(editor ? editor.node
                    : element('div', 'tgs-callout', purefinT('settings.thisVersionDoesNotSupport2')));
                if (editor) disposers.push(() => editor.dispose());
            }
            if (section === 'home') {
                const libraries = createHomeLibraryControl({element, apiProvider: options.apiProvider,
                    save: text => saveSetting('home', 'libraryLayout', text), notify: showSaved});
                if (libraries) {
                    const {node, rows} = makeCard('');
                    rows.appendChild(libraries.node);
                    group.appendChild(node);
                    disposers.push(libraries.dispose);
                }
            }
        }
        group.appendChild(after);
        return {node: group, before, after, dispose: () => { for (const dispose of disposers.splice(0)) dispose(); }};
    };

    // The account's options. They come from the server, so the client's own
    // settings do not wait for them.
    const fillAccount = section => {
        const group = groups.get(section), entry = categories.get(section);
        if (group && entry?.account && account) {
            const before = [], after = [];
            if (account.pages) for (const card of account.pages.cards(section)) (card.first ? before : after).push(card.node);
            else if (account.failed) {
                const note = element('div', 'tgs-callout', purefinT('settings.couldNotLoadServerAccount'));
                const actions = element('div', 'tgs-actions'), retry = element('button', 'tgs-action', purefinT('settings.reload'));
                retry.type = 'button';
                retry.addEventListener('click', loadAccount);
                actions.appendChild(retry);
                note.appendChild(actions);
                after.push(note);
            } else if (!entry.client) after.push(element('div', 'tgs-callout', purefinT('settings.loadingServerAccountSettings')));
            group.before.replaceChildren(...before);
            group.after.replaceChildren(...after);
        }
        applySearch();
    };
    const loadAccount = async () => {
        const attempt = account = {pages: null, failed: false};
        for (const section of groups.keys()) fillAccount(section);
        try {
            const pages = await accountPages.open({api, userId: person, parts: tigerestSettingsParts, notify, confirm: confirmInPage,
                signal: accountAbort.signal, router: options.router, connections: options.connections,
                refill: section => { if (!cleaned) fillAccount(section); }});
            if (cleaned || account !== attempt) { pages.dispose(); return; }
            attempt.pages = pages;
            pages.shown(activeSection);
            if (pages.person) headingTitle.textContent = purefinT('settings.personSettings', { person: pages.person });
            navGroup('Server', pages.links, link => {
                const button = navItem(link, true);
                button.addEventListener('click', async () => {
                    if (mpvConfEditor?.pendingErrors() && await mpvConfEditor.confirmLeave() === 'stay') return;
                    link.open();
                });
                return button;
            });
        } catch (error) {
            if (cleaned || account !== attempt) return;
            console.warn('PureFin: unable to read the account settings', error);
            attempt.failed = true;
        }
        for (const section of groups.keys()) fillAccount(section);
    };

    const empty = element('div', 'tgs-empty', purefinT('settings.noMatchingSettingsFoundTry'));
    empty.hidden = true;
    const found = element('div', 'tgs-found');
    found.hidden = true;
    found.setAttribute('role', 'status');
    content.append(found, empty);
    const applySearch = () => {
        const words = search.value.trim().toLowerCase().split(/\s+/).filter(Boolean), searching = words.length > 0;
        dialog.classList.toggle('is-searching', searching);
        let count = 0, any = false;
        for (const {node, before, after} of groups.values()) {
            let matches = 0;
            for (const row of node.querySelectorAll('.tgs-setting')) {
                const visible = !searching || words.every(word => (row.dataset.search || '').includes(word));
                row.classList.toggle('tgs-unmatched', !visible);
                if (visible) ++matches;
            }
            // A card, a group of shortcuts or a note without a match steps aside.
            for (const part of [...node.children, ...before.children, ...after.children, ...node.querySelectorAll('.tsc-group')]) {
                if (part === before || part === after || part.matches('.tgs-section-head')) continue;
                part.classList.toggle('tgs-unmatched', searching && !part.querySelector('.tgs-setting:not(.tgs-unmatched)'));
            }
            const listed = searching && (matches > 0 || words.every(word => node.dataset.search.includes(word)));
            node.classList.toggle('has-matches', listed);
            any ||= listed;
            count += matches;
        }
        empty.hidden = !searching || any;
        found.hidden = !any;
        found.textContent = count ? purefinT('settings.searchCount', { count }) : purefinT('settings.onThesePages');
    };
    const clearSearch = () => { if (search.value) { search.value = ''; applySearch(); } };
    search.addEventListener('input', () => { applySearch(); content.scrollTop = 0; });

    const cleanup = () => {
        if (cleaned) return;
        cleaned = true;
        cancelConfirmation?.();
        clearTimeout(statusTimer);
        accountAbort.abort();
        account?.pages?.dispose();
        // Leaving through the Emby navigation cannot be held back; keep the
        // draft and offer it once the page is gone.
        if (mpvConfEditor?.pendingErrors()) setTimeout(() => window.tigerestOfferMpvConfDraft?.(window.api.player), 0);
        for (const group of groups.values()) group.dispose();
        window.api.player?.mpvConfMessage?.disconnect?.(showMpvConfMessage);
        document.removeEventListener('keydown', onKeyDown);
        document.body.style.overflow = priorBodyOverflow;
        const gone = () => { overlay.remove(); css.remove(); };
        if (window.TigerestMotion) TigerestMotion.close(overlay, gone, {box: dialog, whole: true});
        else gone();
    };
    const close = () => {
        if (disposed) return;
        disposed = true;
        if (clientSettingsBack === handleBack) clientSettingsBack = null;
        signal?.removeEventListener('abort', close);
        cleanup();
        if (returnFocus?.isConnected) returnFocus.focus({preventScroll: true});
        if (!signal?.aborted) options.onClose?.();
    };
    const leave = async () => {
        if (mpvConfEditor?.pendingErrors() && await mpvConfEditor.confirmLeave() === 'stay') return false;
        if (onReturn) onReturn(close);
        else close();
        return true;
    };
    // A phone goes from a page back to the list it was chosen from.
    const handleBack = () => {
        if (cancelConfirmation) cancelConfirmation();
        else if (phone.matches && dialog.classList.contains('is-searching')) clearSearch();
        else if (phone.matches && listSeen && dialog.dataset.view === 'page') showView('list');
        else leave();
    };
    const onKeyDown = event => {
        const inside = overlay.contains(event.target);
        // Emby's own keys (back, the arrows of its television layout) stay out of the window.
        if (inside) event.stopPropagation();
        // Another dialog above the window has its own keys.
        else if (event.target.closest?.('dialog,[role="dialog"],[role="alertdialog"]')
            || [...document.querySelectorAll('dialog[open]')].some(node => !overlay.contains(node))) return;
        if (event.defaultPrevented) return;
        if (event.key === 'Escape') {
            event.preventDefault();
            // Pressed while nothing in the window had the focus, it is no Back of the page below either.
            if (!inside) event.stopImmediatePropagation();
            if (search.value) { clearSearch(); search.focus({preventScroll: true}); }
            else handleBack();
        }
        if (event.key.length === 1 && event.key !== ' ' && !event.ctrlKey && !event.metaKey && !event.altKey
            && (event.target === dialog || !inside) && find.getClientRects().length) search.focus({preventScroll: true});
        if (event.key === 'Tab') {
            const focusable = [...dialog.querySelectorAll('button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled])')]
                .filter(node => node.tabIndex >= 0 && node.getClientRects().length);
            const first = focusable[0], last = focusable[focusable.length - 1];
            // The dialog itself has the focus when it opens on a phone or tablet.
            if (event.shiftKey && (document.activeElement === first || document.activeElement === dialog || !inside)) { event.preventDefault(); last?.focus(); }
            else if (!event.shiftKey && (document.activeElement === last || !inside)) { event.preventDefault(); first?.focus(); }
        }
    };
    // Not the search field: on phones and tablets that raises the on-screen
    // keyboard over the lower half of the settings. Typing goes there anyway.
    dialog.tabIndex = -1;
    const focus = () => dialog.focus({preventScroll: true});
    closeButton.addEventListener('click', handleBack);
    allButton.addEventListener('click', () => showView('list'));
    overlay.addEventListener('keydown', onKeyDown);
    document.addEventListener('keydown', onKeyDown);
    signal?.addEventListener('abort', close, {once: true});

    // The window stands before its pages are ready, so nothing of the page
    // underneath shows through while the player answers.
    document.head.appendChild(css);
    (host || document.body).appendChild(overlay);
    document.body.style.overflow = 'hidden';
    if (options.nativeBack) clientSettingsBack = handleBack;
    show(activeSection);
    focus();
    window.TigerestMotion?.open(overlay, {box: dialog, whole: true});

    await readDiagnostics();
    if (disposed) return;
    try {
        for (const entry of orderedSections) {
            const group = buildSection(entry);
            groups.set(entry.key, group);
            empty.before(group.node);
        }
    } catch (error) { close(); throw error; }
    window.api.player?.mpvConfMessage?.connect?.(showMpvConfMessage);
    show(activeSection);
    applySearch();
    arrive(activeSection, 14);
    if (accountPages) loadAccount();
    return {
        dispose: close, activate, focus, node: overlay,
        get section() { return phone.matches && dialog.dataset.view === 'list' ? null : activeSection; }
    };
}

// Jellyfin's web client has no Emby settings route, so its settings open
// without one. The Jellyfin plugin keeps its connection manager in
// window.tigerestSessionConnections, and the window asks it for the signed-in
// account each time it loads: a sign-out or server switch never leaves an old
// account in the settings.
function currentSessionApiClient() {
    return window.tigerestSessionConnections?.currentApiClient?.() || null;
}

// The one settings window over Emby's pages. Emby's settings route is opened
// under it, so history, links and back keep working. The window is there
// before the route is, and stays until the page that follows has come: Emby's
// own header and drawer are never seen in between.
let settingsWindow = null;
window.tigerestSettingsWindow = {
    // A route is on its way. Should it never come, the window does not stay.
    prepare(request) {
        if (settingsWindow) return;
        const current = this.open(request);
        current.ready.catch(() => {});
        setTimeout(() => { if (!current.owner && settingsWindow === current) current.abort.abort(); }, 4000);
    },
    // owner: the route's view, once it is there; onReturn leaves that route.
    open({section = null, owner = null, onReturn = null, options = {}} = {}) {
        let current = settingsWindow;
        if (current) {
            current.stay?.();
            if (section && current.panel && section !== current.panel.section) current.panel.activate(section);
        } else {
            const abort = new AbortController();
            current = settingsWindow = {owner: null, onReturn: null, panel: null, abort, stay: null, arrived: null};
            const gone = () => { current.stay?.(); if (settingsWindow === current) settingsWindow = null; };
            abort.signal.addEventListener('abort', gone, {once: true});
            // Back pressed before the route has come waits for it, or the
            // route would open the window once more.
            const arrived = new Promise(resolve => { current.arrived = resolve; setTimeout(resolve, 3000); });
            const leave = async close => {
                await arrived;
                const left = current.owner;
                if (!current.onReturn) { close(); return; }
                // The route takes the window with it as it goes; should it stay, the window still closes.
                setTimeout(() => { if (current.owner === left) close(); }, 2500);
                try { await current.onReturn(); }
                catch (error) { console.warn('PureFin: unable to leave the settings', error); close(); }
            };
            current.ready = mountTigerestSettings(null, section, leave, abort.signal, {...options, nativeBack: true, onClose: gone}).then(panel => {
                current.panel = panel || null;
                if (!panel) gone();
                return panel;
            }, error => { gone(); throw error; });
        }
        if (owner) {
            current.owner = owner;
            current.onReturn = onReturn;
            current.arrived();
            // The route's page may have taken the focus as it came.
            if (current.panel && !current.panel.node.contains(document.activeElement)) current.panel.focus();
        }
        return current;
    },
    // The settings route is being left: the window goes once the next page
    // shows. Returns the page that was open.
    release(owner) {
        const current = settingsWindow;
        if (!current || current.owner !== owner) return null;
        current.owner = null;
        const overlay = document.getElementById('tigerest-settings-overlay');
        overlay?.classList.add('is-leaving');
        const gone = () => {
            clearTimeout(timer);
            document.removeEventListener('viewshow', gone);
            current.abort.abort();
        };
        const timer = setTimeout(gone, 900);
        document.addEventListener('viewshow', gone);
        // Opened again before it had gone.
        current.stay = () => {
            clearTimeout(timer);
            document.removeEventListener('viewshow', gone);
            current.stay = null;
            overlay?.classList.remove('is-leaving');
        };
        return current.panel?.section;
    }
};

async function openTigerestSettings(section = 'mpv') {
    if (window.Emby?.importModule) {
        try {
            const value = module => module?.default || module;
            const router = value(await Emby.importModule('./modules/approuter.js'));
            const routes = router.getRoutes();
            const route = routes.find(entry => section && entry.tigerestSettingsSection === section)
                || routes.find(entry => entry.controller === 'tigerest/settings-view.js');
            if (route) {
                const connections = value(await Emby.importModule('./modules/emby-apiclient/connectionmanager.js').catch(() => null));
                const here = Boolean(settingsWindow?.owner);
                const opened = window.tigerestSettingsWindow.open({section,
                    options: {router, connections, apiProvider: () => connections?.currentApiClient?.()}});
                // Already on a settings route: the window turned to the page, and history stays as it is.
                if (!here) Promise.resolve(router.show(section && !route.tigerestSettingsSection
                    ? route.path + '?section=' + encodeURIComponent(section) : route.path))
                    .catch(() => console.warn('Unable to open the Emby settings route'));
                return await opened.ready;
            }
        } catch (error) { console.warn('Unable to open the Emby settings route'); }
    }
    // Jellyfin and the first-run/server selection pages have no Emby router.
    // The Jellyfin home stays mounted below the window. Reconcile it once
    // on close, including after a reset, before a drag can save stale rows.
    const gallery = window.TigerestHomeMotion?.gallery;
    const generation = gallery?.generation;
    return mountTigerestSettings(null, section, null, null, {apiProvider: currentSessionApiClient, nativeBack: true, onClose: () => {
        if (gallery && gallery === window.TigerestHomeMotion?.gallery) gallery.refreshPreferences?.(generation);
    }});
}
// The Android player owns one settings session. Taking the window away from
// its side is not a request to show the video again.
let playerSettingsAbort = null;
window.tigerestClosePlayerSettings = () => {
    const session = playerSettingsAbort;
    playerSettingsAbort = null;
    session?.abort();
};
window.tigerestOpenPlayerSettings = section => {
    const player = window.tigerestAndroidApi?.player;
    if (!player?.setVideoOnlyMode) return false;
    if (playerSettingsAbort) return true;
    const session = new AbortController();
    playerSettingsAbort = session;
    const onClose = () => {
        if (playerSettingsAbort !== session) return;
        window.tigerestClosePlayerSettings();
        player.setVideoOnlyMode(true);
    };
    mountTigerestSettings(null, section, null, session.signal, {onClose}).then(panel => {
        if (!panel) onClose();
    }, error => {
        console.warn('Unable to open player settings', error);
        onClose();
    });
    return true;
};
window.tigerestMountSettings = mountTigerestSettings;
window.tigerestSettingsGroupTitle = tigerestSettingsGroupTitle;
window.tigerestSettingsCategories = getTigerestSettingsCategories;
window.tigerestInstallSettingsMenu = installTigerestSettingsMenu;
window.tigerestOpenMpvSettings = openTigerestSettings;
// Settings in a bar of the client's own: the page that was open last.
window.tigerestOpenSettings = () => openTigerestSettings(null);

// Paint early while the native settings are in flight. Refresh again when
// the bridge is ready, or when the user resets the section.
if (document.documentElement) applyTigerestAccent(initialTigerestAccent(), {remember: false});
window.initCompleted.then(() => {
    applyTigerestAccent(window.jmpInfo?.settings?.appearance?.accent ?? initialTigerestAccent());
    window.TigerestMotion?.refresh();
    window.jmpInfo?.settingsUpdate?.push?.((section, data) => {
        if (section === 'appearance' && data && 'accent' in data) applyTigerestAccent(data.accent);
        if (section === 'appearance') window.TigerestMotion?.refresh();
    });
}).catch(error => console.warn('Unable to apply the accent colour', error));

// Emby shelves support touch/trackpad horizontal scrolling, but Chromium
// starts an image drag when a desktop mouse drags an episode card. Convert a
// deliberate horizontal pointer gesture into scrollLeft movement while still
// allowing an ordinary click to select and play an episode.
// A mouse drags a horizontal shelf along. A finger or a pen scrolls it by itself, and its
// scroll ends in pointercancel with no click to follow: counted as a drag, that left the next
// tap anywhere on the page swallowed.
function installHorizontalShelfDragging() {
    let dragState = null;
    // The click that ends a drag is not a click on the card under it. It comes right after the
    // button is let go; one that never came (let go outside the window) must not cost a later click.
    let suppressClickUntil = 0;

    const findHorizontalScroller = start => {
        let node = start instanceof Element ? start : start?.parentElement;
        while (node && node !== document.body) {
            const style = getComputedStyle(node);
            const looksLikeShelf = /scroll|shelf|itemscontainer/i.test(node.className || '');
            // A clipped title or zoomed cover also has scrollWidth > clientWidth.
            // Only claim a real scroller or an explicitly marked legacy shelf.
            const scrollable = style.overflowX === 'auto' || style.overflowX === 'scroll';
            if (node.scrollWidth > node.clientWidth + 8 && (scrollable || looksLikeShelf)) {
                return node;
            }
            node = node.parentElement;
        }
        return null;
    };

    document.addEventListener('pointerdown', event => {
        if (event.button !== 0 || event.isPrimary === false) return;
        if (event.pointerType && event.pointerType !== 'mouse') return;
        const scroller = findHorizontalScroller(event.target);
        if (!scroller) return;
        dragState = {
            scroller,
            pointerId: event.pointerId,
            startX: event.clientX,
            startY: event.clientY,
            scrollLeft: scroller.scrollLeft,
            dragging: false
        };
    }, true);

    document.addEventListener('pointermove', event => {
        if (!dragState || dragState.pointerId !== event.pointerId) return;
        const dx = event.clientX - dragState.startX;
        const dy = event.clientY - dragState.startY;
        if (!dragState.dragging) {
            if (Math.abs(dx) < 7 || Math.abs(dx) <= Math.abs(dy)) return;
            dragState.dragging = true;
            dragState.scroller.classList.add('tigerest-shelf-dragging');
        }
        dragState.scroller.scrollLeft = dragState.scrollLeft - dx;
        event.preventDefault();
        event.stopPropagation();
    }, true);

    const finishDrag = event => {
        if (!dragState || dragState.pointerId !== event.pointerId) return;
        suppressClickUntil = dragState.dragging && event.type === 'pointerup' ? performance.now() + 400 : 0;
        dragState.scroller.classList.remove('tigerest-shelf-dragging');
        dragState = null;
    };
    document.addEventListener('pointerup', finishDrag, true);
    document.addEventListener('pointercancel', finishDrag, true);
    document.addEventListener('dragstart', event => {
        if (dragState && findHorizontalScroller(event.target) === dragState.scroller) {
            event.preventDefault();
        }
    }, true);
    document.addEventListener('click', event => {
        const suppressed = performance.now() < suppressClickUntil;
        suppressClickUntil = 0;
        if (!suppressed) return;
        event.preventDefault();
        event.stopPropagation();
    }, true);

    const style = document.createElement('style');
    style.textContent = '.tigerest-shelf-dragging{cursor:grabbing!important;scroll-behavior:auto!important}.tigerest-shelf-dragging *{cursor:grabbing!important;user-select:none!important}';
    const mountStyle = () => {
        if (document.head && !style.isConnected) document.head.appendChild(style);
        else if (!document.head) setTimeout(mountStyle, 30);
    };
    mountStyle();
}

function installHeaderControlsStyle() {
    if (document.getElementById('tigerest-header-controls-style')) return;
    const style = document.createElement('style'); style.id = 'tigerest-header-controls-style';
    // PureFin: keep Jellyfin's header intact, only making room for the app gear button.
    style.textContent = '#tigerest-mpv-settings-button { display: inline-flex !important; align-items: center; justify-content: center; width: 44px !important; min-width: 44px !important; height: 44px !important; padding: 0 !important; margin: 0 !important; border-radius: 50%; }';
    document.head.appendChild(style);
}

// The connected server's name for client entries: the server's own name, the
// remembered record, or the address the user entered.
function currentServerLabel() {
    const main = window.jmpInfo?.settings?.main || {}, current = main.userWebClient || '';
    const named = window.TigerestServer?.identity?.name;
    if (named) return named;
    const model = window.TigerestServerHistory;
    if (model && current) {
        const key = model.recordKey(main.serverConnectionMode || 'custom', current);
        const record = model.parse(main.knownServers || '').find(server => server.key === key);
        if (record?.name) return record.name;
    }
    try { return new URL(current || window.location.href).host; } catch { return purefinT('settings.currentServer'); }
}

// Emby hears Escape as Back. While one of the client's own dialogs is open the key is for that dialog,
// which closes by itself; the page below would go as well.
document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && document.querySelector('dialog[open]')) event.stopImmediatePropagation();
});
let clientMenu = null, clientMenuAnchor = null, clientSettingsBack = null;
function closeClientMenu(restoreFocus = true) {
    if (!clientMenu) return false;
    const anchor = clientMenuAnchor;
    if (window.TigerestMotion) TigerestMotion.close(clientMenu, undefined, {quick: true});
    else clientMenu.remove();
    clientMenu = clientMenuAnchor = null;
    document.removeEventListener('pointerdown', onClientMenuPointer, true);
    document.removeEventListener('keydown', onClientMenuKey, true);
    window.removeEventListener('resize', onClientMenuResize);
    anchor?.setAttribute('aria-expanded', 'false');
    if (restoreFocus && anchor?.isConnected) anchor.focus({preventScroll: true});
    return true;
}
// The banner editor can sit above the organizer. Native Back must consume
// only the top dialog before the shell considers navigating away from home.
window.tigerestClientMenuBack = () => {
    if (window.TigerestTour?.back?.() === true) return true;
    if (clientSettingsBack) { clientSettingsBack(); return true; }
    const dialogs = document.querySelectorAll('dialog.tg-home-dialog[open], #kino-version-dialog[open], #tigerest-header-menu[open]');
    const top = dialogs[dialogs.length - 1];
    if (!top) {
        const list = [...document.querySelectorAll('.tg-bar-menu:not([hidden])')].find(menu => menu.getClientRects().length);
        list?.dispatchEvent(new KeyboardEvent('keydown', {key: 'Escape', bubbles: true, cancelable: true}));
        return list ? true : closeClientMenu();
    }
    if (top.requestClose) top.requestClose();
    else if (top.dispatchEvent(new Event('cancel', {cancelable: true}))) top.close();
    return true;
};
function onClientMenuPointer(event) {
    if (!clientMenu?.contains(event.target) && !clientMenuAnchor?.contains(event.target)) closeClientMenu(false);
}
function onClientMenuResize() { closeClientMenu(false); }
function onClientMenuKey(event) {
    const items = [...(clientMenu?.querySelectorAll('[role="menuitem"]') || [])];
    const index = items.indexOf(document.activeElement);
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); closeClientMenu(); }
    else if (event.key === 'Tab') closeClientMenu(false);
    else if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key) && items.length) {
        event.preventDefault();
        const next = event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1
            : (index + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
        items[next].focus();
    }
}
function installClientMenuStyle() {
    if (document.getElementById('tigerest-client-menu-style')) return;
    const style = document.createElement('style'); style.id = 'tigerest-client-menu-style';
    style.textContent = `
        #tigerest-client-menu { position: fixed; z-index: 2147483000; box-sizing: border-box; width: max-content; min-width: 220px; max-width: calc(100vw - 16px);
            padding: 6px; border: 1px solid rgb(var(--tgs-accent-rgb, 255 182 56) / .32); border-radius: 12px; background: rgba(22,21,19,.97); color: #ece7dd;
            box-shadow: 0 16px 40px rgba(0,0,0,.45); font: 14px/1.4 system-ui,"Microsoft YaHei",sans-serif; text-align: left; }
        #tigerest-client-menu .tigerest-client-menu-server { padding: 8px 10px 10px; border-bottom: 1px solid rgba(255,255,255,.08); margin-bottom: 4px; }
        #tigerest-client-menu .tigerest-client-menu-label { display: block; color: #a39b8d; font-size: 12px; }
        #tigerest-client-menu .tigerest-client-menu-name { display: block; max-width: 280px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-weight: 650; color: var(--tgs-accent-hi, #8CEAFF); }
        #tigerest-client-menu [role="menuitem"] { display: flex; justify-content: space-between; gap: 18px; box-sizing: border-box; width: 100%; min-height: 40px; padding: 9px 10px;
            border: 0; border-radius: 8px; background: none; color: inherit; font: inherit; text-align: left; cursor: pointer; }
        #tigerest-client-menu [role="menuitem"]:hover, #tigerest-client-menu [role="menuitem"]:focus-visible { background: rgb(var(--tgs-accent-rgb, 255 182 56) / .14); outline: none; }
        #tigerest-client-menu [role="menuitem"]:focus-visible { box-shadow: inset 0 0 0 2px var(--tgs-accent, #38D9FF); }
        #tigerest-client-menu kbd { color: #a39b8d; font: 12px/1.6 system-ui,sans-serif; }
        #tigerest-client-menu .purefin-menu-badge { margin-left: auto; padding: 1px 7px; border-radius: 999px; background: var(--tgs-accent, #38D9FF); color: #050D1D; font-size: 11px; font-weight: 700; line-height: 1.5; }
        #tigerest-mpv-settings-button { position: relative; }
        #tigerest-mpv-settings-button.purefin-has-update::after { content: ''; position: absolute; top: 8px; right: 8px; width: 8px; height: 8px; border-radius: 50%; background: var(--tgs-accent, #38D9FF); box-shadow: 0 0 0 2px #0b111c; }
        @media (pointer: coarse) { #tigerest-client-menu [role="menuitem"] { min-height: 44px; } }
    `;
    document.head.appendChild(style);
}
function openClientMenu(anchor) {
    closeClientMenu(false);
    installClientMenuStyle();
    const menu = document.createElement('div');
    menu.id = 'tigerest-client-menu'; menu.setAttribute('role', 'menu'); menu.setAttribute('aria-label', purefinT('settings.appMenu'));
    const server = document.createElement('div'); server.className = 'tigerest-client-menu-server';
    const label = document.createElement('span'); label.className = 'tigerest-client-menu-label'; label.textContent = purefinT('settings.currentServer');
    const name = document.createElement('span'); name.className = 'tigerest-client-menu-name'; name.textContent = currentServerLabel();
    server.append(label, name); menu.append(server);
    const android = window.tigerestAndroidApi || window.api?.system?.isAndroid;
    const item = (text, run, shortcut, badge) => {
        const entry = document.createElement('button');
        entry.type = 'button'; entry.setAttribute('role', 'menuitem'); entry.tabIndex = -1;
        entry.append(document.createTextNode(text));
        if (badge) { const b = document.createElement('span'); b.className = 'purefin-menu-badge'; b.textContent = badge; entry.append(b); }
        if (shortcut) { const key = document.createElement('kbd'); key.textContent = shortcut; entry.append(key); }
        entry.addEventListener('click', event => { event.preventDefault(); event.stopPropagation(); closeClientMenu(false); run(); });
        menu.append(entry);
    };
    item(purefinT('settings.changeOrManageServers'), () => window.tigerestSwitchServer());
    // The Mac's shortcuts use Command, as its other applications do.
    const command = window.api?.system?.isMacos === true ? '⌘' : 'Ctrl+';
    item(purefinT('common.settings'), () => window.tigerestOpenSettings(), android ? '' : command + ',');
    if (window.purefinOpenVersionDialog) {
        const upd = window.purefinLatestRelease?.isNewer ? purefinT('settings.new') : '';
        item(purefinT('settings.versionUpdates'), () => window.purefinOpenVersionDialog(), '', upd);
    }
    if (!android && window.tigerestOpenOfflineLibrary) item(purefinT('settings.downloadsAndOfflineMedia'), () => window.tigerestOpenOfflineLibrary());
    if (window.tigerestLocalPlayerAvailable?.()) item(purefinT('menu.openLocalVideo'), () => window.tigerestOpenLocalFiles(), command + 'O');
    document.body.appendChild(menu);
    // Below the button, inside the viewport; a button moved into a compact
    // overflow menu has no box, so use the top-right corner then.
    const rect = anchor.getBoundingClientRect(), box = menu.getBoundingClientRect();
    const visible = rect.width > 0 && rect.height > 0;
    const top = visible ? rect.bottom + 6 : Math.max(8, parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--tgs-safe-top')) || 0) + 56;
    const left = visible ? Math.min(rect.right, window.innerWidth - 8) - box.width : window.innerWidth - 8 - box.width;
    menu.style.top = Math.max(8, Math.min(top, window.innerHeight - box.height - 8)) + 'px';
    menu.style.left = Math.max(8, left) + 'px';
    clientMenu = menu; clientMenuAnchor = anchor;
    anchor.setAttribute('aria-expanded', 'true');
    document.addEventListener('pointerdown', onClientMenuPointer, true);
    document.addEventListener('keydown', onClientMenuKey, true);
    window.addEventListener('resize', onClientMenuResize);
    menu.querySelector('[role="menuitem"]').focus({preventScroll: true});
    window.TigerestMotion?.menu(menu, visible ? anchor : null);
}

// The user button of the visible header; client header buttons mount beside
// it. Jellyfin's Modern layout keeps a hidden legacy header beside its app
// bar, which may render later; its user menu marks the visible toolbar.
function headerUserAnchor() {
    const modern = window.TigerestServer?.kind !== 'emby' ? document.querySelector('[aria-controls="app-user-menu"]') : null;
    if (modern?.parentElement) { modern.parentElement.classList.add('tigerest-header-actions'); return modern; }
    return window.TigerestServer?.headerUserButton() || document.querySelector('.headerUserButton');
}

function installMpvSettingsEntry() {
    // The native shell is injected at DocumentCreation, before <head> and
    // <html> necessarily exist. Defer mounting instead of aborting the rest
    // of the shell on an early null append/observe target.
    if (!document.head || !document.documentElement) {
        setTimeout(installMpvSettingsEntry, 50);
        return;
    }

    installHeaderControlsStyle();

    // One client menu holds the current server, server switching, player
    // settings and offline media. Its id predates the menu; the update entry
    // and the Android toolbar layout anchor to it.
    const bound = new WeakSet();
    const bind = button => {
        if (bound.has(button)) return;
        bound.add(button);
        button.addEventListener('click', event => {
            event.preventDefault();
            event.stopPropagation();
            if (clientMenu?.isConnected) closeClientMenu();
            else openClientMenu(button);
        });
    };
    // PureFin: single gear menu in the header; only bind explicit [data-tigerest-settings] buttons elsewhere.
    const mountSettings = () => {
        document.getElementById('tigerest-settings-button')?.remove();
        for (const button of document.querySelectorAll('[data-tigerest-settings]')) {
            if (bound.has(button)) continue;
            bound.add(button);
            button.innerHTML = tigerestSettingsGlyph('gear', 20);
            button.title = purefinT('common.settings');
            button.setAttribute('aria-label', purefinT('common.settings'));
            button.addEventListener('click', event => {
                event.preventDefault();
                event.stopPropagation();
                window.tigerestOpenSettings();
            });
            button.hidden = false;
        }
    };
    const mount = () => {
        mountClient();
        mountSettings();
    };
    const mountClient = () => {
        const existing = document.getElementById('tigerest-mpv-settings-button');
        if (existing) bind(existing);
        if (existing && window.TigerestServer?.kind === 'emby') return;
        const userButton = headerUserAnchor();
        if (existing) {
            if (userButton?.parentElement && existing.parentElement !== userButton.parentElement) {
                closeClientMenu(false);
                userButton.parentElement.insertBefore(existing, userButton);
            }
            return;
        }
        closeClientMenu(false);
        if (!userButton?.parentElement) return;

        const button = document.createElement('button');
        button.id = 'tigerest-mpv-settings-button';
        button.type = 'button';
        button.className = 'headerButton headerSectionItem paper-icon-button-light emby-button-focusscale';
        button.innerHTML = tigerestSettingsGlyph('gear', 20);
        button.title = purefinT('settings.purefinMenu');
        button.setAttribute('aria-label', purefinT('settings.purefinMenu'));
        button.setAttribute('aria-haspopup', 'menu');
        button.setAttribute('aria-expanded', 'false');
        if (window.purefinLatestRelease?.isNewer) button.classList.add('purefin-has-update');
        bind(button);
        userButton.parentElement.insertBefore(button, userButton);
    };

    mount();
    const observer = new MutationObserver(mount);
    observer.observe(document.documentElement, {childList: true, subtree: true});

    document.addEventListener('keydown', event => {
        // ⌘, / Ctrl+, opens the settings like the gear, at the page open last. With the
        // window up it stays on its page (the Mac menu item sends the same keys).
        if ((event.ctrlKey || event.metaKey) && event.key === ',') {
            event.preventDefault();
            if (!document.querySelector('#tigerest-settings-overlay:not(.tg-leaving)')) window.tigerestOpenSettings();
        } else if ((window.api?.system?.isMacos === true ? event.metaKey && !event.ctrlKey : event.ctrlKey) &&
                   !event.altKey && !event.shiftKey && event.key.toLowerCase() === 'o' &&
                   window.tigerestLocalPlayerAvailable?.()) {
            event.preventDefault();
            window.tigerestOpenLocalFiles();
        }
    }, true);
}

function installWindowModeEntry() {
    if (window.jmpInfo?.capabilities?.desktopWindowControls === false || window.tigerestAndroidApi || window.api?.system?.isAndroid) return;
    if (!document.head || !document.documentElement) {
        setTimeout(installWindowModeEntry, 50);
        return;
    }
    installHeaderControlsStyle();

    const WINDOW_ICON = '<svg class="tigerest-window-icon" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path></path></svg>';
    let fullscreen = false, known = false, pending = false, readVersion = 0;
    const buttons = () => document.querySelectorAll('#tigerest-window-mode-button,[data-tigerest-window-mode]');
    const updateButtons = () => {
        for (const button of buttons()) {
            const label = fullscreen ? purefinT('settings.window') : purefinT('settings.fullScreen');
            const title = fullscreen ? purefinT('settings.exitFullScreenF11') : purefinT('settings.fullScreenF11');
            const text = button.querySelector('.tigerest-window-label');
            if (text && text.textContent !== label) text.textContent = label;
            button.title = title;
            button.setAttribute('aria-label', title);
            button.setAttribute('aria-pressed', String(fullscreen));
            button.setAttribute('aria-busy', String(pending));
            button.disabled = pending;
            const path = button.querySelector('path');
            const shape = fullscreen ? 'M9 3v6H3m12-6v6h6M3 15h6v6m6 0v-6h6' : 'M9 3H3v6m12-6h6v6M3 15v6h6m6 0h6v-6';
            if (path && path.getAttribute('d') !== shape) path.setAttribute('d', shape);
        }
        updateMinimizers();
    };
    // Left of each button of full screen, and only there: in a window its own bar minimizes. A Mac's full screen cannot be.
    const minimizers = new WeakMap();
    const updateMinimizers = () => {
        const wanted = fullscreen && typeof window.api?.window?.minimize === 'function' && window.api.system?.isMacos !== true;
        const shown = new Set();
        if (wanted) for (const beside of buttons()) {
            let button = minimizers.get(beside);
            if (!button) {
                button = document.createElement('button');
                button.type = 'button'; button.className = beside.className + ' tigerest-window-minimize';
                button.title = purefinT('settings.minimize'); button.setAttribute('aria-label', button.title);
                button.innerHTML = WINDOW_ICON.replace('<path>', '<path d="M5 12h14">');
                button.addEventListener('click', event => {
                    event.preventDefault(); event.stopPropagation();
                    window.api?.window?.minimize?.();
                });
                minimizers.set(beside, button);
            }
            shown.add(button);
            if (button.parentElement !== beside.parentElement) beside.before(button);
        }
        for (const button of document.querySelectorAll('.tigerest-window-minimize')) if (!shown.has(button)) button.remove();
    };
    const refreshState = async () => {
        if (!window.api?.window?.isFullScreen) return false;
        const version = ++readVersion;
        try {
            const value = await window.api.window.isFullScreen();
            if (version !== readVersion) return known;
            fullscreen = !!value; known = true; updateButtons();
            return true;
        } catch (error) {
            console.warn('Unable to read window fullscreen state', error);
            return false;
        }
    };
    const toggle = async event => {
        event.preventDefault(); event.stopPropagation();
        if (pending || !window.api?.window?.setFullScreen) return;
        pending = true; updateButtons();
        try {
            if (!known && !await refreshState()) return;
            await window.api.window.setFullScreen(!fullscreen);
            await refreshState();
        } catch (error) {
            console.warn('Unable to change window fullscreen state', error);
            await refreshState();
        } finally {
            pending = false; updateButtons();
        }
    };
    const bound = new WeakSet();
    const mount = () => {
        // Same host as the client menu; follows it when Jellyfin's app bar
        // replaces the hidden legacy header.
        const existing = document.getElementById('tigerest-window-mode-button');
        const userButton = existing && window.TigerestServer?.kind === 'emby' ? null : headerUserAnchor();
        const host = userButton?.parentElement;
        if (host && existing?.parentElement !== host) {
            let button = existing;
            if (!button) {
                button = document.createElement('button');
                button.id = 'tigerest-window-mode-button'; button.type = 'button';
                button.className = 'headerButton headerSectionItem paper-icon-button-light emby-button-focusscale';
            }
            const next = ['tigerest-settings-button', 'tigerest-mpv-settings-button'].map(id => document.getElementById(id)).find(node => node?.parentElement === host);
            host.insertBefore(button, next || userButton);
        }
        for (const button of buttons()) {
            if (bound.has(button)) continue;
            bound.add(button);
            button.innerHTML = WINDOW_ICON + '<span class="tigerest-window-label"></span>';
            button.addEventListener('click', toggle);
            button.hidden = false;
        }
        updateButtons();
    };
    mount();
    const observer = new MutationObserver(mount);
    observer.observe(document.documentElement, {childList: true, subtree: true});
    window.initCompleted.then(() => {
        window.api?.window?.fullScreenSwitched?.connect(value => {
            if (typeof value === 'boolean') {
                ++readVersion; fullscreen = value; known = true; updateButtons();
            } else refreshState();
        });
        refreshState();
    }).catch(error => console.warn('Unable to initialize window controls', error));
}

installMpvSettingsEntry();
installWindowModeEntry();
if (!window.tigerestAndroidApi && !window.tigerestIPadApi) {
    window.initCompleted.then(() => window.tigerestShowMpvConfNotices?.(window.jmpInfo?.mpvConfNotices))
        .catch(error => console.warn('Unable to show mpv.conf notices', error));
}
// PureFin: on Android, the web page scrolls via touch just like in a browser.
if (!window.tigerestAndroidApi) installHorizontalShelfDragging();

// A loaded server page names its remembered-server record. The native
// selection commits that record once this page has loaded, so wait past the
// load and read the setting again before annotating it.
async function annotateRememberedServer() {
    const model = window.TigerestServerHistory, server = window.TigerestServer;
    if (!model || !server?.base || !/^https?:$/.test(window.location.protocol)) return;
    const kind = await server.ready;
    await window.initCompleted;
    const main = window.jmpInfo.settings.main;
    if (!('knownServers' in main) || !server.identity) return;
    if (document.readyState !== 'complete') await new Promise(resolve => window.addEventListener('load', resolve, {once: true}));
    await new Promise(resolve => setTimeout(resolve, 1500));
    const current = main.userWebClient, mode = main.serverConnectionMode || 'custom';
    if (!current || model.canonicalAddress(server.base + '/') !== model.canonicalAddress(current)) return;
    let text = main.knownServers || '';
    try {
        const fresh = await window.api.settings.value('main', 'knownServers');
        if (typeof fresh === 'string') text = fresh;
    } catch (error) { return; }
    const next = model.annotate(text, {mode, address: current, name: server.identity.name, kind, serverId: server.identity.serverId});
    if (next !== text) main.knownServers = next;
}
annotateRememberedServer().catch(() => {});

function installServerSwitchEntry() {
    if (!document.body) { document.addEventListener('DOMContentLoaded', installServerSwitchEntry, {once: true}); return; }
    if (/find-webclient\.html/i.test(window.location.pathname)) return;
    const style = document.createElement('style');
    style.textContent = '.tigerest-switch-entry{display:block!important;position:relative!important;width:auto!important;max-width:100%;margin:8px auto 18px!important;padding:10px 18px!important;border:1px solid var(--tgs-accent-deep, #E0A031)!important;border-radius:8px;background:#211e19!important;color:var(--tgs-accent, #38D9FF)!important;font:500 15px/1.4 system-ui!important;cursor:pointer;z-index:1}';
    style.textContent += '.tg-home .tigerest-home-server{box-sizing:border-box;display:inline-flex;align-items:center;flex:0 1 auto;min-width:0;max-width:11em;min-height:36px;padding:0 10px;border:1px solid rgb(var(--tgs-accent-deep-rgb, 224 160 49) / 0.44);border-radius:10px;background:#211e19;color:var(--tgs-accent, #38D9FF);font:600 12px/1.4 system-ui,sans-serif;white-space:nowrap;cursor:pointer}.tg-home .tigerest-home-server span{overflow:hidden;text-overflow:ellipsis}.tg-home .tigerest-home-server svg{display:none;flex:0 0 auto}@media(pointer:coarse){.tg-home .tigerest-home-server{min-height:44px}}';
    // Compact steps chosen by fitHomeHeading() from the heading's own width.
    style.textContent += '.tg-home-nav-heading[data-tigerest-compact~=window] .tg-home-window-mode{min-width:36px;padding:0 9px}.tg-home-nav-heading[data-tigerest-compact~=window] .tg-home-window-mode .tigerest-window-label{display:none}'
        + '.tg-home-nav-heading[data-tigerest-compact~=server] .tigerest-home-server{min-width:36px;padding:0 9px;justify-content:center}.tg-home-nav-heading[data-tigerest-compact~=server] .tigerest-home-server span{display:none}.tg-home-nav-heading[data-tigerest-compact~=server] .tigerest-home-server svg{display:block}'
        + '.tg-home-nav-heading[data-tigerest-compact~=wrap]{flex-wrap:wrap;row-gap:6px}.tg-home-nav-heading[data-tigerest-compact~=wrap] .tg-home-eyebrow{flex:1 0 100%}.tg-home-nav-heading[data-tigerest-compact~=wrap] .tigerest-home-server{margin-left:auto}'
        + '@media(pointer:coarse){.tg-home-nav-heading[data-tigerest-compact] :is(.tg-home-window-mode,.tigerest-home-server){min-width:44px}}';
    document.head.appendChild(style);
    // Logged-out pages keep a lightweight in-page entry instead of a toolbar.
    const selector = '.standalonePage,#loginPage,#selectServerPage,#connectPage,#addServerPage,#selectUserPage';
    const bound = new WeakSet();
    const bind = button => {
        if (bound.has(button)) return;
        bound.add(button);
        button.addEventListener('click', window.tigerestSwitchServer);
    };
    // The home names the connected server; it opens the same chooser.
    const homeSelector = '.tg-home-nav-heading';
    // The library column can be narrow: labels give way to icons, and as a
    // last step the controls move below the title, which is never squeezed.
    // Measured only when the heading or its controls change size.
    const fitHomeHeading = heading => {
        if (!heading.isConnected || !heading.clientWidth) return;
        const eyebrow = heading.querySelector('.tg-home-eyebrow'), label = heading.querySelector('.tigerest-home-server span');
        const fits = () => heading.scrollWidth <= heading.clientWidth + 1 && (!eyebrow || eyebrow.scrollWidth <= eyebrow.clientWidth + 1)
            && (!label?.getClientRects().length || label.scrollWidth <= label.clientWidth + 1);
        for (const compact of ['', 'window', 'server', 'window server', 'window server wrap']) {
            heading.dataset.tigerestCompact = compact;
            if (fits()) break;
        }
        if (!heading.dataset.tigerestCompact) delete heading.dataset.tigerestCompact;
    };
    const headingSizes = typeof ResizeObserver === 'function' ? new ResizeObserver(entries => {
        const headings = new Set(entries.map(entry => entry.target.closest(homeSelector)));
        for (const heading of headings) if (heading) fitHomeHeading(heading);
    }) : null;
    const homeLabel = button => {
        const name = currentServerLabel();
        button.querySelector('span').textContent = name;
        button.title = purefinT('menu.currentServerSwitch', { name });
        button.setAttribute('aria-label', button.title);
        const heading = button.closest(homeSelector);
        if (heading) fitHomeHeading(heading);
    };
    const mount = root => {
        const headings = [...root.querySelectorAll(homeSelector)];
        if (root.matches?.(homeSelector)) headings.unshift(root);
        for (const heading of headings) {
            const windowMode = heading.querySelector('[data-tigerest-window-mode]');
            const existing = heading.querySelector('.tigerest-home-server');
            if (existing) {
                bind(existing); homeLabel(existing);
                for (const node of [heading, existing, windowMode]) if (node) headingSizes?.observe(node);
                continue;
            }
            const button = document.createElement('button');
            button.type = 'button'; button.className = 'tigerest-home-server';
            button.innerHTML = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="7" rx="2"/><rect x="3" y="13" width="18" height="7" rx="2"/><path d="M7 7.5h.01M7 16.5h.01"/></svg><span></span>';
            bind(button);
            // The button to minimize belongs beside the one of full screen.
            const small = windowMode?.previousElementSibling;
            heading.insertBefore(button, small?.classList.contains('tigerest-window-minimize') ? small : windowMode);
            homeLabel(button);
            for (const node of [heading, button, windowMode]) if (node) headingSizes?.observe(node);
        }
        // PureFin: do not inject extra buttons into login pages.
        const pages = [];
        for (const page of pages) {
            const existing = page.querySelector('.tigerest-switch-entry');
            if (existing) { bind(existing); continue; }
            const button = document.createElement('button');
            button.type = 'button'; button.className = 'tigerest-switch-entry'; button.textContent = purefinT('settings.changeServer');
            bind(button);
            page.insertBefore(button, page.firstChild);
        }
    };
    mount(document);
    window.TigerestServer?.ready?.then(() => document.querySelectorAll('.tigerest-home-server').forEach(homeLabel));
    // Only inserted subtrees are searched, and media/motion layers are skipped.
    new MutationObserver(records => {
        const roots = new Set();
        for (const record of records) {
            // A page that rebuilds its own content loses the in-page entry.
            const page = record.addedNodes.length ? record.target.closest?.(selector) : null;
            if (page) roots.add(page);
            for (const node of record.addedNodes) {
                if (node.nodeType === 1 && !node.closest('.tigerest-motion-layer,.tigerest-motion-cache,.tigerest-motion-flight,.tigerest-motion-poster')) roots.add(node);
            }
        }
        for (const root of roots) if (root.isConnected) mount(root);
    }).observe(document.body, {childList: true, subtree: true});
    // The servers' own server-list entries open the client's list instead:
    // Jellyfin's login "change server" and legacy drawer (.btnSelectServer),
    // its Modern user-menu item (storage icon), and select-server links.
    // Their login, expiry and sign-out pages are left alone.
    document.addEventListener('click', event => {
        const menuItem = event.target.closest?.('.MuiMenu-list [role="menuitem"]');
        const entry = event.target.closest?.('.btnSelectServer, a[href*="selectserver" i], [data-id="selectserver"]')
            || (menuItem?.querySelector('svg[data-testid="StorageIcon"]') ? menuItem : null);
        if (!entry || !/^https?:$/.test(window.location.protocol)) return;
        event.preventDefault();
        event.stopImmediatePropagation();
        window.tigerestSwitchServer();
    }, true);
}
installServerSwitchEntry();

let lastFullscreenState = window.jmpInfo.settings.main.fullscreen;

window.jmpInfo.settingsUpdate.push(function(section) {
    if (section === 'main') {
        const currentFullscreenState = window.jmpInfo.settings.main.fullscreen;
        if (currentFullscreenState !== lastFullscreenState) {
            lastFullscreenState = currentFullscreenState;

            if (window.api && window.api.player) {
                window.api.player.notifyFullscreenChange(currentFullscreenState);
                console.log('Player fullscreen notified');
            }

            if (window.Events && window.playbackManager && window.playbackManager._currentPlayer) {
                window.Events.trigger(window.playbackManager._currentPlayer, 'fullscreenchange');
            }
        }
    }
});
