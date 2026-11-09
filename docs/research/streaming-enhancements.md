# Streaming usability improvements

Checked 2026-11-01. Sources inform feature selection; no third-party implementation was copied.

## Evidence

- [TwitchLatencyGuard](https://github.com/TeeJay69/TwitchLatencyGuard) demonstrates demand for live-edge and buffering controls.
- [KCIK](https://github.com/chadium/kcik) offers Kick playback-speed and volume interaction features.
- [TwitchPerChannelAudio](https://github.com/deastr/TwitchPerChannelAudio) demonstrates demand for consistent audio settings. QuotaGuard retains its current per-site profiles rather than expanding this change into channel-specific identity/storage management.
- [Kick users report being jumped back to live](https://www.reddit.com/r/KickStreaming/comments/1ocm04b/any_way_to_watch_a_stream_with_a_30_seconds_delay/). This is anecdotal, not proof of current behavior on every channel. It supports keeping QuotaGuard catch-up explicitly user-started and avoiding automatic seeks.
- [FFZ compressor stutter reports](https://github.com/FrankerFaceZ/FrankerFaceZ/issues/1744) reinforce testing audio routing and browser-specific limits; they do not prove the same issue exists in QuotaGuard.

## Implemented choice

1. Gentle catch-up at 1.1×, user-started only. Stop on pause, video/source change, manual seek/loop, manual speed selection, cancellation or reaching within two seconds of the currently exposed live edge. Restore normal speed and release native rate management; no background auto-seeking.
2. Real player diagnostics: decoded dimensions, buffered-ahead duration, seekable span, dropped/total frames where reported. Live distance means seekable-end minus current media time, not broadcaster latency, ping or network usage.
3. Precise numeric tab gain and a 100% button, plus selected-player mute/zero-volume notices. Preserve the explicit capture requirement and bypass state; never silently unmute or maximize the website's native volume.

## Limits

These are enhancements around the native player, not replacements for platform latency/quality APIs. Live controls require an exposed seekable window and recognized live media. Tests use controlled DOM fixtures and actual browser audio samples, not authenticated production broadcasts. No quality-unlocking, token extraction, ad bypass, chat automation, or GPU processing was added.
