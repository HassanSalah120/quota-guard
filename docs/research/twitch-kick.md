# Twitch and Kick support for QuotaGuard

Researched 2026-11-01. Scope: viewer-side data saving, audio and playback in the existing Chromium extension. No GPU enhancement, broadcaster tools, chat automation, player replacement or account-token extraction. This is research, not an implementation or live compatibility certification.

## Recommendation

Add both platforms in stages. Start with opt-in tab audio, player selection, mute and PiP, plus VOD speed/seek/loops. Next prove quality selection and genuine audio-only playback separately for each service. Keep native players, authentication and ads intact. Do not advertise universal quality enforcement based only on the existing HLS reducer.

| Capability | Twitch | Kick | Delivery condition |
|---|---|---|---|
| Tab gain/EQ/compression | Feasible through existing capture design | Same | Actual capture/output/fullscreen tests required |
| VOD speed, seek and loops | Feasible | Feasible | Accessible video plus valid seekable ranges |
| Live speed | Catch-up or time shifting only | Same | Cannot sustain speed above incoming live data indefinitely |
| Live rewind | Do not assume native support | Discover actual DVR ranges | Never promise unlimited rewind |
| Quality ceiling | Available quality list/manifest dependent | Same, API access less established | Source-only streams cannot be made lower quality |
| Audio-only bandwidth saving | Existing audio-only stream handling documented by Streamlink | IVS supports renditions; actual Kick exposure needs verification | Prove video segments stop downloading |
| Full size in MB for live stream | Not meaningful | Not meaningful | Show only correctly attributed measured quantities |

These feasibility judgments are engineering inferences from the platform documentation and existing code, not results of testing signed-in streams.

## Twitch: what is established

The official interactive **embed** API exposes available/current qualities, quality selection, volume, mute, and playback statistics. Selection must use a quality identifier returned by the player; source can be identified as `chunked`. Its seek method does not work for live streams, and the interactive API is not available for clip embeds. This API does not establish a supported way to control the main twitch.tv application. Importantly, its statistics field named `playbackRate` means bitrate in Kbps, not playback speed. [Twitch embed documentation](https://dev.twitch.tv/docs/embed/video-and-clips/)

Twitch creates multiple quality variants through transcoding and Enhanced Broadcasting, but a viewer extension must discover what that stream actually offers rather than assuming every resolution exists. Modern quality/codec combinations also vary. [Twitch multiple encodes](https://help.twitch.tv/s/article/multiple-encodes), [Streamlink higher-quality stream notes](https://streamlink.github.io/cli/plugins/twitch.html#higher-quality-streams)

Streamlink's implementation shows an HLS playback flow using Usher, GraphQL streaming-access tokens and explicit audio-only handling. This is valuable evidence that those paths exist, not an official playback API contract or browser-extension implementation. Source inspected at commit `a685512a746a99a429b2678e2718c1ee85ba9f6c`. [Pinned Twitch plugin](https://github.com/streamlink/streamlink/blob/a685512a746a99a429b2678e2718c1ee85ba9f6c/src/streamlink/plugins/twitch.py)

Its documentation records client-integrity requirements, stream transitions during ads, low-latency-specific buffering and broadcaster-dependent low-latency availability. Rebuilding the player or independently acquiring playback tokens adds significant failure paths. Prefer the existing site's authorized player session. [Streamlink Twitch documentation](https://streamlink.github.io/cli/plugins/twitch.html)

## Kick: what is established and uncertain

Kick's own current help article explicitly lists Audio only alongside 720p60/480p/360p/160p/Auto for some channels, and explains that 1080p availability can depend on engagement. This is platform-specific evidence for audio-only availability, stronger than an extension advertisement; it still does not establish universal availability or an extension-selectable API. [Kick quality availability](https://help.kick.com/en/articles/15638073-why-1080p-may-not-be-available-on-your-channel)

Kick has an official developer portal; a public developer API is not by itself proof of a supported viewer playback/quality-control API. The current Streamlink Kick plugin provides stronger implementation evidence for channel/VOD extraction than random extension marketing claims. See the separate Kick source notes for endpoints, caveats and references. [Official developer portal](https://dev.kick.com/), [Kick plugin source](https://github.com/streamlink/streamlink/blob/a685512a746a99a429b2678e2718c1ee85ba9f6c/src/streamlink/plugins/kick.py)

Amazon IVS supports audio-only renditions. Some channel types include them automatically; others require a playback URL parameter. Web player support requires a sufficiently recent SDK. This establishes platform capability, **not** that every Kick stream exposes a selectable audio rendition to an extension. The actual manifest/player needs inspection. [AWS IVS audio-only playback](https://docs.aws.amazon.com/ivs/latest/LowLatencyUserGuide/player.html#audio-only-playback)

Retaining an IVS-based native player matters: AWS documents optimized adaptive bitrate and latency handling, and explicitly distinguishes its player from third-party playback. Do not add an alternate HLS player casually. [AWS IVS player documentation](https://docs.aws.amazon.com/ivs/latest/LowLatencyUserGuide/player.html)

## Audio: useful features and honest boundaries

Chrome supports explicit tab capture and playback through a Web Audio graph. That fits QuotaGuard's existing offscreen design; processing tab audio does **not** stop the original stream's video download. Muting a video, hiding it, and true audio-only streaming are three different operations. Capture changes routing, so maintaining one output and restoring it after stop/failure are essential. [Chrome tabCapture documentation](https://developer.chrome.com/docs/extensions/reference/api/tabCapture)

Volume boost multiplies already-mixed tab audio. If the native player is muted or at zero, gain cannot recover the missing signal. Native volume, OS volume, capture gain and limiter/compressor settings can all influence perceived loudness. Test with native volume known, but do not silently force native volume to 100%.

FrankerFaceZ's shared player source implements compressor, gain and playback-rate integrations, including player/video replacement handling. It is a useful source reference, but its main-site internals must not be treated as a stable Twitch API. Check the license of any copied source, rather than assuming repository visibility permits arbitrary reuse. [Shared player source](https://github.com/FrankerFaceZ/FrankerFaceZ/blob/master/src/sites/shared/player.jsx)

## Community checks: signals, not proof

- Users report Twitch resetting quality on navigation. This motivates tests for channel transitions and actual decoded resolution; it does not prove any promoted extension reliably fixes it. [Community report](https://www.reddit.com/r/Twitch/comments/1ruosmf/twitch_keeps_resetting_my_stream_quality_anyone/)
- FFZ issue reports describe missing compressor controls and browser-specific stutter. Reports disagree on the cause, and Firefox behavior cannot simply be assigned to Chromium. Test coexistence with FFZ/7TV and player replacements. [Missing controls](https://github.com/FrankerFaceZ/FrankerFaceZ/issues/1692), [Stutter discussion](https://github.com/FrankerFaceZ/FrankerFaceZ/issues/1744)
- Kick users request audio-only/reduced-data playback. An author's extension announcement claims HLS audio extraction, but its savings and compatibility claims were not independently established here. [Audio-only discussion](https://www.reddit.com/r/Kick/comments/1u8f4ns/i_made_a_free_tool_to_listen_to_kick_streams_in/)

## Current repository gaps found by inspection

1. Site normalization, supported-site validation, manifest matches/hosts, popup tabs, panel messages and worker validation currently cover only Facebook/X/TikTok/YouTube. Merely adding a tab label is insufficient.
2. `stream-hook.js` patches page fetch/XHR, not independent Worker globals. Worker-owned playback can bypass it. Prove the service's request path before promising HLS filtering. No arbitrary worker wrapping in a first release.
3. `hls-quality.js` infers resolution from bandwidth when dimensions are absent. Audio-only variants can be misclassified as 240p. It does not support `audio` mode, and currently picks one resolution/bitrate rather than retaining every compatible variant below a ceiling. For streaming services, identify video/audio renditions and preserve codec/audio-group associations before filtering.
4. The latest sticky-speed implementation repeatedly enforces the chosen speed. On live playback that can fight latency recovery. Keep the user's sticky speed behavior for VODs; explicitly separate live-edge/catch-up behavior and report when a requested live rate cannot be sustained.
5. Current seeking requires finite duration; that intentionally disables live DVR even where `seekable` ranges exist. Supporting DVR requires expiring-range-aware seek/loop handling and an explicit Go live action.
6. Default offscreen pause/preload suppression can disrupt background listening or live recovery. Opt in per site; never pause audio-only listening just because its player is offscreen.
7. A segment's server-reported length is not the complete live stream size. Worker-owned buffers may be unattributable. Do not turn manifest bitrate into an exact usage meter or assume buffered bytes equal network transfer.
8. Four hard-coded popup tabs/layout and site-specific notices must scale to six sites. Media-tool/audio settings should continue separately from data-saving settings.

Candidate permission families to validate during implementation: Twitch application/player domains, `ttvnw.net` media, and any actually observed Twitch CDN hosts; Kick application/player domains and observed IVS `live-video.net` hosts. Start with application hosts for audio/playback. Add CDN permissions only when needed for measured requests/quality control. Do not grant all AWS/cloudfront domains simply because one source references a CDN.

## Acceptance evidence before support claims

- Real capture output at 0/50/100/200%, EQ/compressor/bypass, native mute/volume, stop/restart, navigation and tab closure. Confirm exactly one output and no unrequested capture restart.
- Live, VOD, clips, offline channels, signed-out access and user-authorized signed-in access; channel navigation, ad transitions and player replacement. No collection of cookies, OAuth tokens or signed playback URLs in reports.
- Source-only and multi-quality streams; 30/60 fps variants; separate audio groups; muxed audio/video; codec alternatives; workers; real decoded resolution versus requested cap.
- True audio-only: compare network segment types after existing buffers drain. Video remains downloaded => label the mode unverified, not data saved.
- Live speed at/behind edge, catching up, stream restarts, moving DVR windows, Go live and expired loop points. VOD sticky speed remains until changed; typing in chat must not trigger shortcuts.
- Distinguish metadata/bitrate, bytes appended, bytes transferred and full VOD resource size. Show unavailable when attribution fails.
- Browser fullscreen/PiP and common extension coexistence. Use native player control where proven; fail visibly without repeated menu clicking/reload loops.

## What was not done

No live Twitch/Kick stream was played or benchmarked, no account was accessed, no tokens were read, no extension support was implemented, and nothing was published. Findings combine official docs, inspected public source, community reports and local code inspection. Public code and APIs can change independently.
