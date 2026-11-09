# Core integration — local v1.4.0 candidate

## Delivered behavior

Six sites share `QuotaGuard` registry, normalized core settings, capabilities, activity, popup controls and `qg-setting` / `qg-status`. Twitch/Kick use `quality-coordinator.js` and the player-scoped native adapter; Facebook/X/TikTok/YouTube keep existing response filtering. The separate streaming popup, exact-rendition preference owner and media-command quality path are removed. The media panel consumes the same core status/setting contract.

Twitch/Kick defaults: enabled, 360p ceiling, click-to-play and preload request on, offscreen pause and strict block off. Background listening stays enabled. Preset ceilings: 160/360/480/720/1080/1440; legacy numeric ceilings between presets survive migration. Audio only is selectable only when discovered. Auto/Off cancel enforcement; they leave the native player's last chosen rendition and audio preferences intact.

The coordinator selects highest known resolution within the ceiling, lowest offered video when none qualifies, then lower advertised bitrate / lower known fps for ties. Missing dimensions and audio are never classified from bandwidth. Three attempts per player/source/channel/quality revision at 500/1500/3000 ms; failed discovery has explicit Retry. Settings changes cancel pending operations. Player replacement, source/channel changes and trusted native quality changes reconcile without the popup. Actual decoded dimensions alone determine Within/Above target; native selected rendition and enforcement are separate fields.

Migration runs in the serialized settings writer before subsequent updates. Canonical settings win over `mediaTools.streamQuality`; numeric labels become ceilings, Audio stays Audio, Source becomes Auto. Audio preferences remain separate. No capture starts automatically. Existing EQ, gain, compression, sticky VOD speed, seekable-buffer loops, Go live and temporary catch-up remain available. GPU enhancement remains removed.

Preload is a hint; worker-owned buffering may ignore it. Strict rules restrict media/playlist extensions on `ttvnw.net` and observed `live-video.net` media for Twitch, and `live-video.net` for Kick, to their respective site initiators. They are not blanket CDN/network blocks. Audio-only transfer and total network savings are never inferred from UI changes. Live full-video size is unavailable; attributable MSE payload is buffered data, not network usage.

## Automated verification

- `node tests/quality-coordinator-test.cjs`: numeric/source/audio classification, lowest fallback, bitrate/fps ties, legacy migration and canonical precedence, retry timing/bound, cancellation, channel revision.
- `node tests/background-test.cjs`: serialized concurrent settings/activity, migration with audio preservation, sender validation, scoped strict rules and exact resource-size headers.
- `node tests/stream-quality-browser-test.mjs`: actual DOM menu operations, Twitch portal, extension-chip exclusion, unavailable options, audio option, owned-menu cleanup and pre-existing menu preservation.
- `node tests/media-audio-browser-test.mjs`: real Web Audio samples for gain/mute/EQ/bypass, offscreen authentication, panel controls and shared Twitch/Kick popup status. Capture start/stop in the panel uses a fixture; this does not prove live tab-capture audibility on both platforms.
- `node tests/media-controller-test.cjs`: sticky speed, selected/reused players, live edge, catch-up cancellation, Go live, expired loops.
- `node tests/popup_smoke_test.mjs`: real toolbar popup 400×507, focus/navigation/settings and actual/requested separation.
- `node tests/real_browser_test.mjs`: 24 Chromium integration scenarios, including core Twitch/Kick injection, automatic native ceiling, trusted channel intent, unrelated preview protection and strict segment blocking with chat/unrelated hosts retained. Existing Reel navigation, Off, HLS/DASH/player filtering and exact measured bytes remain covered.

These fixtures establish the exercised mechanisms, not universal live-site compatibility. Source-only streams and rendition ties are policy fixtures. Ad transitions, localized layouts and long-running behavior are not comprehensively verified.

## Live acceptance

Public, signed-out isolated browser sessions; no signed URLs, credentials or media downloads are saved. Sanitized observations are kept locally in ignored `scratch/core-live-evidence.json`; public UI captures stay in ignored scratch. Release screenshots use controlled examples and say so.

Twitch: a real xQc live stream decoded 1280×720 before a 360p request and 640×360 afterward. The native menu listed Auto, 1080p60 Source, 720p60, 480p, 360p and 160p; the native selected rendition became 360p. A public VOD then decoded 640×360 with the saved ceiling and no popup action. This is a bounded live/VOD result, not coverage of every Twitch player/ad/account state.

Kick: public xQc presented an age gate, left untouched. Public chessbrah live playback loaded in Edge and Chrome, but the tested layout exposed no usable native Settings/Quality control. QuotaGuard correctly exhausted three attempts and reported failure/Above target when actual playback exceeded the request. Kick native quality enforcement is BLOCKED in that layout; fixture success does not promote it to verified. Audio/playback controls remain independent. A public chessbrah VOD also loaded and decoded 640×360, but native-menu discovery still failed. That automatic resolution does not prove ceiling enforcement. Kick live/VOD quality remains BLOCKED in this layout.

During the bounded live traffic check, each site's baseline window observed completed playlist/segment requests. In each **12-second strict-enabled window**, there were **zero completed media requests and one aborted in-flight segment** on the observed media hosts. Playback is also paused by core strict mode; this observation alone does not isolate the network rule from player behavior. Controlled request tests independently show DNR denies matching segments and permits chat/unrelated hosts. No real-network byte saving, universal CDN coverage, long-term strict behavior or audio-only transfer is claimed.

| Capability | Evidence status |
| --- | --- |
| Six-site settings, migration, popup, status and activity | VERIFIED in automated core/browser paths |
| Native ceiling selection and menu cleanup | VERIFIED in actual Twitch live/VOD and controlled DOM cases |
| Kick native ceiling enforcement | BLOCKED: no usable native menu in the tested live/VOD layout |
| Autoplay/channel intent, Off/Auto, retries, request scoping | VERIFIED in controlled Chromium paths; broader live navigation/ads LIMITED |
| Background listening defaults and live-buffer controls | VERIFIED defaults/controller fixtures; broad live-player behavior LIMITED |
| Strict mode | VERIFIED controlled requests and bounded live no-completion window; universal coverage LIMITED |
| Audio gain/EQ/bypass and audio isolation | VERIFIED sample/worker/panel checks; actual live tab-capture audibility/termination on both platforms NOT RUN |
| Accurate decoded dimensions and measured MSE payload | VERIFIED; network bytes/full live size unavailable |
| All live ads, localized controls, prolonged background sessions | NOT RUN / LIMITED |

Verification receipt: `node tests/run-tests.cjs` PASS, exit 0 (15 scripts including 24 Chromium integration scenarios). `node scripts/capture_screenshots.mjs` PASS, exit 0 (six popup captures and actual player chip). `node scripts/generate_branding.mjs` and `node scripts/generate_cws_assets.mjs` PASS, exit 0. `python scripts/package_release.py` validates allowlisted runtime files, CRC, extraction, source bytes, images and checksums. The extracted release runtime was loaded for a separate `QG_EXTENSION_PATH=<extracted folder> node tests/real_browser_test.mjs` run: PASS, exit 0, all 24 scenarios. Packaging includes this compatibility record and explicit Kick limits in INSTALL.txt.

## Delivery status

Local candidate only; do not publish as fully verified Kick quality support. No GitHub publication, sign-in, age affirmation, driver change or GPU enhancement. Overall: PARTIALLY VERIFIED. Refreshed example screenshots, ZIP and SHA-256 checksums accompany this candidate. Temporary Windows test-profile cleanup can report EPERM; these warnings do not change passing test exit codes.
