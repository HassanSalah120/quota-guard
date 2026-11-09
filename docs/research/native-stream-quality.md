# Native Twitch/Kick adapter

Superseded the earlier exact-rendition toolbox UI in local v1.4.0. Both sites now use canonical core settings, ceiling selection, the shared popup, status and indicator. See [core integration](core-integration.md) for current behavior and verification limits.

The adapter reads only player-scoped native quality menus, including Twitch's exact visible portalled settings menu. It excludes QuotaGuard's own controls and never clicks account settings, navigation or Close. It closes menus it opened and leaves pre-existing user menus alone. Selection is separate from decoded-resolution verification. Unsupported layouts fail visibly after bounded attempts; there is no alternate player, stream refetch, bandwidth-derived resolution or GPU enhancement.

The original signed-out Twitch portal reproducer demonstrated 1280×720 → 640×360. Current complete-core live/VOD checks are documented in the integration record. Kick fixtures are not evidence that a real Kick menu works.
