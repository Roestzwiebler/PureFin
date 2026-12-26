<p align="center">
  <img src="assets/purefin-logo.png" alt="PureFin Logo" width="160" />
</p>

<h1 align="center">PureFin</h1>

<p align="center">
  The full Jellyfin web interface on Android, paired with a native <code>libmpv</code> video player.
</p>

<p align="center">
  <a href="https://github.com/Roestzwiebler/PureFin/releases/latest"><strong>Download Latest APK</strong></a>
</p>

---

## Features

- **Full Jellyfin Web Interface**: Browse and use your Jellyfin server exactly as on the web, keeping your server's own Custom CSS, themes, plugins (such as Jellyfin Enhanced), search integrations, and SyncPlay intact.
- **Native `libmpv` Video Player**: Smooth direct play for virtually any video and audio format (H.264, HEVC, AV1, 10-bit, HDR, FLAC) with hardware decoding via Android MediaCodec.
- **Proper ASS/SSA Subtitle Rendering**: Full `libass` support with embedded fonts, signs, and styling rendered directly on video. No ugly boxes, no broken layouts, and no server-side subtitle burn-in.
- **Convenient Playback Controls**:
  - **Intro & Credits Skip** via Jellyfin Media Segments
  - **Picture-in-Picture** (manual toggle & automatic when leaving the app)
  - **Gesture & Orientation Support** with automatic landscape playback
  - **On-Screen Playback Stats** and flexible audio/subtitle track selection
- **Customizable Look**: Uses your server's own theme by default, with an optional built-in glass theme and 12 accent color presets for the native player and settings UI.
- **Built-in Update Check**: Looks for a new version when the app starts and marks the settings button when there is one. **Version & updates** shows what changed in every version you missed and downloads the new APK.
- **English & German**: Automatically follows Android's system or per-app language setting.
- **Private by Design**: Connects to your own Jellyfin server. No accounts, no telemetry, no tracking (only queries GitHub Releases when checking for app updates).

## Installation

1. Download the latest `PureFin-*-arm64-v8a-*.apk` from [**Releases**](https://github.com/Roestzwiebler/PureFin/releases/latest).
2. Install the APK on your Android device (**Android 12+** required).
3. Open PureFin and enter your Jellyfin server URL.

To update, open **Version & updates** in the settings menu, download the new APK and install it over the old version.

## License & Credits

PureFin is licensed under the **GNU General Public License v2.0** (see [LICENSE](LICENSE)). It is a modified version of Tigerest Theater. All changes and their dates are listed in the [commit history](https://github.com/Roestzwiebler/PureFin/commits/main).

- Based on [Tigerest/Tigerest-Theater](https://github.com/Tigerest/Tigerest-Theater) (GPL-2.0)
- Includes code from [jellyfin/jellyfin-desktop](https://github.com/jellyfin/jellyfin-desktop) (GPL-2.0)
- Powered by [mpv](https://mpv.io/), [mpv-android](https://github.com/mpv-android/mpv-android) and [FFmpeg](https://ffmpeg.org/)
- Built with [Kotlin](https://kotlinlang.org/), [AndroidX](https://github.com/androidx/androidx) and [OkHttp](https://github.com/square/okhttp) (Apache-2.0)
- Player icons from Google's [Material Icons](https://github.com/google/material-design-icons) (Apache-2.0)
- Uses libass, libplacebo, dav1d and other libraries. All license texts are in the [licenses folder](android/app/src/main/assets/licenses).
