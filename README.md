# QuotaGuard

![QuotaGuard — less data, more control](assets/branding/quotaguard-banner.png)

A Chromium Manifest V3 extension for quality ceilings, autoplay controls, tab audio and playback on Facebook, X, TikTok, YouTube, Twitch and Kick.

**[Download QuotaGuard v1.4.0 Extension ZIP](https://github.com/HassanSalah120/quota-guard/releases/download/v1.4.0/quota-guard-v1.4.0.zip)** · [Latest release notes](https://github.com/HassanSalah120/quota-guard/releases/latest) · [SHA-256 checksums](https://github.com/HassanSalah120/quota-guard/releases/download/v1.4.0/SHA256SUMS-v1.4.0.txt)

> **Installing from GitHub Releases?** Download **`quota-guard-v1.4.0.zip`** (not GitHub's `Source code (zip)`). Extract it, open `chrome://extensions` or `edge://extensions`, turn on **Developer mode**, click **Load unpacked**, and select the extracted folder containing `manifest.json`.

## Current interface

<p>
  <img src="assets/screenshots/popup-dashboard.png" width="340" alt="Facebook popup showing 360p playback and a 360p quality limit">
  <img src="assets/screenshots/popup-above-cap.png" width="340" alt="Facebook popup showing 720p playback above a 240p quality limit, with no guessed media size">
</p>

Actual interface with controlled example playback states. The requested ceiling and decoded quality are shown separately. These examples are not measurements from authenticated platform feeds.

<p>
  <img src="assets/screenshots/popup-radio-mode.png" width="340" alt="YouTube popup showing audio only requested">
  <img src="assets/screenshots/popup-tiktok.png" width="340" alt="TikTok popup showing the supported 540p quality setting">
</p>

<p>
  <img src="assets/screenshots/popup-twitch.png" width="340" alt="Twitch shared core popup example at a 360p ceiling">
  <img src="assets/screenshots/popup-kick.png" width="340" alt="Kick shared core popup example above its ceiling">
</p>

These streaming images are UI examples. On Kick, worker-scoped HLS `.m3u8` interception enforces quality ceilings even when the native menu is unlabeled; see [the core integration notes](docs/research/core-integration.md).

Audio only remains labeled as a request. TikTok uses its actual 540p/720p options.

![Current player chip](assets/screenshots/on-video-pill.png)

The chip appears on hover or keyboard focus. This controlled test recording shows real bytes appended to its MediaSource buffers; the small KB value is specific to the test recording. [All screenshots, icons, and promotional images](assets/README.md).

## What it does

### Audio & playback tools (integrated in the popup)

Streaming usability additions: **Fix delay · 3×** snaps catching up at 3× back to 1× near the live edge, **Smart auto-sync** automatically accelerates behind live (1.25×–3×) with buffer-starve guards, and **Catch up gently** uses 1.1× without auto-seeking. Player diagnostics show actual decoded size, buffer ahead, seekable span and dropped frames when available. Distance to the available edge is not end-to-end broadcast latency. Audio includes exact numeric volume, a 100% button, and warnings when the selected native video is muted or at zero volume. [Research and feature rationale](docs/research/streaming-enhancements.md).

Twitch and Kick now use the **same core popup and data-saving policy** as Facebook/X: enable, persistent maximum resolution, actual decoded playback, click-to-play, preload request, optional offscreen pause, strict blocking, quality chip, Alt+Q and per-site activity. Streaming defaults are enabled / 360p / click-to-play / preload request, with offscreen pause and strict blocking off. Background listening remains enabled. Quality ceilings are 160p, 360p, 480p, 720p, 1080p and 1440p, plus Auto. Audio only is enabled in the selector only after the native player lists it.

The native adapter discovers actual renditions and selects the highest within the ceiling, preferring lower advertised bitrate, then lower known frame rate for equal resolutions. If none meets the ceiling, it requests the lowest offered video and shows **Above target** when decoded dimensions exceed the limit. Audio is never treated as low-resolution video. Native operations are bounded to three attempts at 0.5, 1.5 and 3 seconds per player/source/channel/quality revision, with explicit Retry after failure. Own menus close; pre-existing user menus stay open. Off/Auto stop enforcement without changing audio preferences. Auto does not undo the native player's last selected rendition; use its own Auto choice if desired.

Core preferences live in `settings`. Existing `mediaTools.streamQuality` values migrate once when canonical quality is missing: numeric labels become ceilings, Audio remains Audio, Source becomes Auto. EQ/gain/compression remain separate. Numeric status is verified from decoded dimensions, not menu clicks. Live broadcasts never show a full-video size; attributable buffered payload is separate from network usage. Preload reduction is a browser/player request and cannot guarantee control of worker-owned buffering.

Scoped strict-block rules target media/playlist extensions on Twitch's `ttvnw.net` / observed `live-video.net` media and Kick's `live-video.net`, with site initiator restrictions. Controlled Chromium checks verify blocked segments while chat and unrelated hosts remain available. Real-platform request coverage remains limited; additional CDNs or worker behavior may differ. See [implementation and verification](docs/research/core-integration.md) for executed checks and current live-player limits.

The popup switches seamlessly between **Saver** and **Media** modes directly inside the 400px extension popup without opening a browser sidebar (`sidepanel.html` remains available cleanly as a standalone view).

- Tab audio: explicit enable/stop, 0–200% volume, five-band EQ, Flat/Speech/Night profiles, compression, and bypass for comparison. Values save per website; audio stays unchanged until enabled. The final dynamics stage limits loud peaks but is not a mastering-grade true-peak limiter.
- Playback: automatic/manual video selection, 0.25×–4× speed, reset to 1×, ±10-second seek, mute, Picture-in-Picture, A–B loops, **Fix delay · 3×**, **Smart auto-sync**, and **Catch up gently · 1.1×**. Your chosen speed carries over to subsequent videos in the current page, including reused players, until you change it or reset to 1×. Reloading the page clears that speed choice. Non-seekable media disable seeking and loops. Twitch/Kick live media allow seeking and loops within the available buffer. PiP prompts a click inside the player page when required.
- GPU enhancement is removed from the runtime and panel. Retired effect preferences are ignored. Quality caps, autoplay controls, and measured media sizes continue independently.

Chromium 116+ is required. `tabCapture` captures explicitly enabled tab audio; `offscreen` keeps local Web Audio processing running while the popup is closed. No microphone, recording, or upload is used. Stop capture to restore normal output. Native fullscreen behavior can vary during capture.

Audio and panel checks use controlled signals and tab-status fixtures. They do not establish compatibility with every live player or subjective sound quality.

### Data-saving controls

- Filters supported HLS, DASH, YouTube player, and TikTok bitrate responses before the player selects a stream.
- Offers per-site quality ceilings, audio-only requests on Facebook/YouTube, and an emergency video-request block.
- Controls autoplay, preloading, and offscreen playback on Facebook, X, TikTok, Twitch and Kick. YouTube keeps control of its own playback lifecycle; these three switches are disabled there.
- Shows actual decoded resolution separately from the requested ceiling. A player above target is reported honestly, even if a manifest was filtered successfully.
- Provides a compact quality chip near the bottom-right of the player on hover or keyboard focus. The charcoal popup opens at 400px wide and separates actual quality from the requested ceiling. Click it or press Alt+Q to cycle the available settings for that site.
- Counts video sources observed playing within their ceiling and sources whose autoplay was stopped. Each element/source is counted once per page, even across playback loops and page mutations. Counts are saved locally and shared safely across tabs.

## Media size: measured values only

When a video is above target, the indicator can show:

- **`1.50 MB total`**: the full media resource size reported by its server through `Content-Length` (a full response) or the total in `Content-Range` (a partial response). This is the resource size, not downloaded bytes. A partial response’s length is never mistaken for the total.
- **`1.50 MB buffered`**: cumulative bytes supplied successfully to this video’s MediaSource audio/video buffers. Includes data supplied again after a seek or reuse; excludes transport overhead. This is neither the full video size nor an internet-usage meter.
- **Unavailable**: neither measurement can be attributed to this video. The popup says **Not reported** and the chip omits the size. Worker-owned MediaSource instances, some player implementations, missing headers, and unsupported media hosts can prevent measurement.

The tooltip and popup explain the measurement. MB means 1,000,000 bytes. There are no bitrate-based guesses, speculative savings totals, background downloads to discover size, or extra fetches of video data.

The extension reads headers using [Chrome webRequest](https://developer.chrome.com/docs/extensions/reference/api/webRequest) and observes the player’s existing [MediaSource append operations](https://www.w3.org/TR/media-source-2/#dom-sourcebuffer-appendbuffer).

## Facebook Reel navigation

The extension never opens or clicks Facebook player menus, Close buttons, or quality choices. Quality is applied through stream responses. A trusted click on a same-origin Reel link can authorize the newly mounted modal video once; unrelated feed autoplay remains blocked.

## Quality limits and audio only

Facebook, X, and YouTube offer 240p/360p/480p ceilings where supported. TikTok offers actual 540p/720p values. Available formats depend on the individual video; a lower quality cannot be created if the server does not provide one. Existing buffered playback may require a reload after a change.

Audio only requests remove video formats from supported intercepted responses. The UI reports the request separately from playback verification. It does not claim that video bytes are zero, or that every player accepts an audio-only manifest.

YouTube’s native player controls and its initial player object remain intact. Platform behavior can change independently of this extension.

## Install or update locally

1. Download **`quota-guard-v1.4.0.zip`** from the [v1.4.0 GitHub Release](https://github.com/HassanSalah120/quota-guard/releases/download/v1.4.0/quota-guard-v1.4.0.zip) (or build locally with `python scripts/package_release.py`) and extract it into a permanent folder. **Do not** load GitHub's `Source code (zip)` archive as the unpacked folder directly.
2. Open `chrome://extensions` or `edge://extensions`.
3. Enable Developer mode and select **Load unpacked**, then choose the extracted folder containing `manifest.json`.
4. To update an existing unpacked installation, extract the new files into its existing folder, select **Reload** on its extension card, then refresh open supported websites. Keep the same installation to retain its local preferences.

Use the `quota-guard-v1.4.0.zip` release asset for installation.

The extension requests access to the supported websites and their listed media CDNs, rather than every website. `webRequest` reads media response size headers; `declarativeNetRequest` applies the requested headers and video blocking rules. Settings/activity stay in local extension storage; source size observations are kept in page memory. There is no analytics endpoint or remote code.

Existing site preferences are retained. Old TikTok values are migrated to the quality labels they represented. Previous speculative MB savings and inflated counters are not imported into the new activity display; the old storage entries are left untouched.

## Verify

No build step, dependencies, or package installation is required. Use Node.js 22+ and Microsoft Edge on Windows for the browser harnesses, or set `QG_BROWSER_PATH` to a Chromium browser that supports loading unpacked extensions via command line.

```powershell
node tests/run-tests.cjs
```

This runs all 19 test scripts covering quality filtering, H.264 codec preference, audio output, media controls, smart live sync, the popup and panel, and 24 Chromium browser integration checks. The browser checks use isolated temporary profiles and controlled website responses. The media-size checks use a real playable recording, decoded resolution, real MediaSource appends, and a native video response with a known byte length. They do not establish compatibility with current authenticated platform feeds.

### v1.4 Stability & Correctness Remediations

- **Startup settings race eliminated**: Stream hooks and autoplay guards fail-open (`'auto'`) until settings are asynchronously loaded and confirmed active by `content.js` via `data-qg-enabled="yes"`. Early playback is not modified if the extension is disabled.
- **YouTube progressive fallback preservation**: If progressive formats are present and all exceed the ceiling, QuotaGuard preserves the lowest available progressive format (`fallbackLowest = true`) rather than stripping all formats and breaking the player.
- **Audio-Only honesty**: When native audio-only streams are unavailable, the extension retains the lowest video format (144p) and reports this accurately as a video fallback (`audioFallback = true`), preventing false claims of native audio-only playback.
- **Scoped Facebook response rewriting**: Injected `JSON.parse` interception parses Facebook GraphQL responses as structured JSON and scopes SD URL redirection strictly within matching video objects, preventing cross-video URL pollution and preserving HD URLs if no SD URL is present. Unrelated payloads and sites are bypassed immediately.
- **Strict blocking semantics**: Media request blocking is clearly labeled as `"Block all media (Video & Audio)"` to honestly reflect that media requests block both video and stream audio chunks.
- **Automated CI**: GitHub Actions workflow (`.github/workflows/ci.yml`) runs syntax verification, core unit and controller tests, Chromium browser integration tests, and release packaging checks across Node 20/22 on Ubuntu and Windows.

Optional: set `QG_SCREENSHOT_DIR` to capture popup and player screenshots during browser tests.

## Reproduce release assets

```powershell
node scripts/generate_branding.mjs
node scripts/capture_screenshots.mjs
node scripts/generate_cws_assets.mjs
python scripts/package_release.py
```

The packaging script uses Python 3.9+ and an explicit runtime file allowlist. It verifies ZIP integrity, extracted file bytes, manifest version, image dimensions, and icon consistency, then writes both ZIPs and SHA-256 checksums to `dist/`. Development files, browser profiles, and signing keys are excluded. The extracted folder path is printed for testing with `QG_EXTENSION_PATH` in the popup and browser harnesses.

License: [MIT](LICENSE).
