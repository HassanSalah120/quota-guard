/**
 * QuotaGuard Platform Capability Registry (CG-101)
 *
 * Defines explicit feature capabilities across supported platforms and surfaces.
 * Prevents advertising or attempting features that a platform/surface cannot enforce.
 */
(function (root, factory) {
  'use strict';
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.QuotaGuardCapabilities = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  /**
   * Capability status values:
   * - 'supported': actively enforced and verified
   * - 'partial': works with known limits (e.g. advisory preload, video fallback)
   * - 'unsupported': cannot be enforced on this platform/surface
   * - 'unverified': surface exists but stream interception is unconfirmed
   */
  const REGISTRY = Object.freeze({
    facebook: {
      feed: Object.freeze({
        qualityCeiling: 'supported',
        autoplayBlock: 'supported',
        preloadControl: 'supported',
        offscreenPause: 'supported',
        audioOnly: 'supported',
        streamObservation: 'supported',
        measurement: 'partial'
      }),
      reels: Object.freeze({
        qualityCeiling: 'supported',
        autoplayBlock: 'partial', // Modal interaction requires specific user gesture handling
        preloadControl: 'partial',
        offscreenPause: 'supported',
        audioOnly: 'unsupported',
        streamObservation: 'supported',
        measurement: 'partial'
      }),
      watch: Object.freeze({
        qualityCeiling: 'supported',
        autoplayBlock: 'supported',
        preloadControl: 'supported',
        offscreenPause: 'supported',
        audioOnly: 'supported',
        streamObservation: 'supported',
        measurement: 'partial'
      })
    },
    x: {
      timeline: Object.freeze({
        qualityCeiling: 'supported',
        autoplayBlock: 'supported',
        preloadControl: 'supported',
        offscreenPause: 'supported',
        audioOnly: 'unsupported',
        streamObservation: 'supported',
        measurement: 'partial'
      }),
      dedicated_tweet: Object.freeze({
        qualityCeiling: 'supported',
        autoplayBlock: 'supported',
        preloadControl: 'supported',
        offscreenPause: 'supported',
        audioOnly: 'unsupported',
        streamObservation: 'supported',
        measurement: 'partial'
      }),
      hls_stream: Object.freeze({
        qualityCeiling: 'supported',
        autoplayBlock: 'partial',
        preloadControl: 'partial',
        offscreenPause: 'supported',
        audioOnly: 'unsupported',
        streamObservation: 'supported',
        measurement: 'partial'
      })
    },
    tiktok: {
      for_you: Object.freeze({
        qualityCeiling: 'supported',
        autoplayBlock: 'supported',
        preloadControl: 'supported',
        offscreenPause: 'supported',
        audioOnly: 'unsupported',
        streamObservation: 'supported',
        measurement: 'partial'
      }),
      creator_profile: Object.freeze({
        qualityCeiling: 'supported',
        autoplayBlock: 'supported',
        preloadControl: 'supported',
        offscreenPause: 'supported',
        audioOnly: 'unsupported',
        streamObservation: 'supported',
        measurement: 'partial'
      }),
      live: Object.freeze({
        qualityCeiling: 'partial',
        autoplayBlock: 'unsupported',
        preloadControl: 'unsupported',
        offscreenPause: 'unsupported',
        audioOnly: 'unsupported',
        streamObservation: 'partial',
        measurement: 'partial'
      })
    },
    youtube: {
      watch: Object.freeze({
        qualityCeiling: 'supported',
        autoplayBlock: 'unsupported', // YouTube manages its own player lifecycle
        preloadControl: 'unsupported',
        offscreenPause: 'unsupported',
        audioOnly: 'partial', // Radio Mode: 144p tiny video fallback if adaptive audio is absent
        streamObservation: 'supported',
        measurement: 'partial'
      }),
      shorts: Object.freeze({
        qualityCeiling: 'partial',
        autoplayBlock: 'unsupported',
        preloadControl: 'unsupported',
        offscreenPause: 'unsupported',
        audioOnly: 'unsupported',
        streamObservation: 'supported',
        measurement: 'partial'
      }),
      live: Object.freeze({
        qualityCeiling: 'partial',
        autoplayBlock: 'unsupported',
        preloadControl: 'unsupported',
        offscreenPause: 'unsupported',
        audioOnly: 'unsupported',
        streamObservation: 'partial',
        measurement: 'partial'
      }),
      embed: Object.freeze({
        qualityCeiling: 'supported',
        autoplayBlock: 'unsupported',
        preloadControl: 'unsupported',
        offscreenPause: 'unsupported',
        audioOnly: 'unsupported',
        streamObservation: 'supported',
        measurement: 'partial'
      })
    },
    twitch: {
      live_stream: Object.freeze({
        qualityCeiling: 'supported',
        autoplayBlock: 'supported',
        preloadControl: 'partial', // Advisory hint; worker buffering may continue
        offscreenPause: 'unsupported', // Background listening default
        audioOnly: 'supported', // Supported when native menu lists Audio Only
        streamObservation: 'supported',
        measurement: 'partial'
      }),
      vod: Object.freeze({
        qualityCeiling: 'supported',
        autoplayBlock: 'supported',
        preloadControl: 'partial',
        offscreenPause: 'supported',
        audioOnly: 'supported',
        streamObservation: 'supported',
        measurement: 'partial'
      })
    },
    kick: {
      live_stream: Object.freeze({
        qualityCeiling: 'supported', // Enforced via scoped IVS Worker HLS manifest filtering
        autoplayBlock: 'supported',
        preloadControl: 'partial',
        offscreenPause: 'unsupported',
        audioOnly: 'partial',
        streamObservation: 'supported',
        measurement: 'partial'
      }),
      vod: Object.freeze({
        qualityCeiling: 'supported',
        autoplayBlock: 'supported',
        preloadControl: 'partial',
        offscreenPause: 'supported',
        audioOnly: 'partial',
        streamObservation: 'supported',
        measurement: 'partial'
      })
    }
  });

  const DEFAULT_CAPABILITIES = Object.freeze({
    qualityCeiling: 'unverified',
    autoplayBlock: 'unverified',
    preloadControl: 'unverified',
    offscreenPause: 'unverified',
    audioOnly: 'unsupported',
    streamObservation: 'unverified',
    measurement: 'unsupported'
  });

  /**
   * Detect playback surface from URL or pathname.
   * @param {string} platform - 'facebook' | 'youtube' | 'tiktok' | 'x' | 'twitch' | 'kick'
   * @param {string|Location} [locationOrPath] - URL string, pathname, or Location object
   * @returns {string} Detected surface key
   */
  function detectSurface(platform, locationOrPath) {
    const path = typeof locationOrPath === 'string'
      ? locationOrPath
      : (locationOrPath?.pathname || (typeof location !== 'undefined' ? location.pathname : ''));

    const normalized = String(path || '').toLowerCase();

    switch (platform) {
      case 'facebook':
        if (normalized.includes('/reel/') || normalized.includes('/reels/')) return 'reels';
        if (normalized.includes('/watch/')) return 'watch';
        return 'feed';

      case 'youtube':
        if (normalized.includes('/shorts/')) return 'shorts';
        if (normalized.includes('/live/') || normalized.includes('/live')) return 'live';
        if (normalized.includes('/embed/')) return 'embed';
        return 'watch';

      case 'tiktok':
        if (normalized.includes('/live')) return 'live';
        if (/\/@[^/]+\/video\//.test(normalized)) return 'creator_profile';
        return 'for_you';

      case 'x':
        if (normalized.includes('/status/')) return 'dedicated_tweet';
        if (normalized.includes('.m3u8')) return 'hls_stream';
        return 'timeline';

      case 'twitch':
      case 'kick':
        if (normalized.includes('/videos/') || normalized.includes('/video/')) return 'vod';
        return 'live_stream';

      default:
        return 'default';
    }
  }

  /**
   * Query capabilities for a specific platform and surface.
   * @param {string} platform
   * @param {string} [surface]
   * @returns {Readonly<Record<string, string>>}
   */
  function getCapabilities(platform, surface) {
    const platObj = REGISTRY[platform];
    if (!platObj) return DEFAULT_CAPABILITIES;
    if (surface && platObj[surface]) return platObj[surface];
    // Return primary/default surface if surface is omitted or unknown
    const primarySurface = Object.keys(platObj)[0];
    return platObj[primarySurface] || DEFAULT_CAPABILITIES;
  }

  /**
   * Check if a specific feature is supported (either 'supported' or 'partial')
   * @param {string} platform
   * @param {string} surface
   * @param {string} feature
   * @returns {boolean}
   */
  function isFeatureSupported(platform, surface, feature) {
    const status = getCapabilities(platform, surface)[feature];
    return status === 'supported' || status === 'partial';
  }

  /**
   * Get exact capability status string.
   * @param {string} platform
   * @param {string} surface
   * @param {string} feature
   * @returns {'supported'|'partial'|'unsupported'|'unverified'}
   */
  function getStatus(platform, surface, feature) {
    return getCapabilities(platform, surface)[feature] || 'unverified';
  }

  /**
   * List all registered surfaces for a platform.
   * @param {string} platform
   * @returns {string[]}
   */
  function allSurfaces(platform) {
    return REGISTRY[platform] ? Object.keys(REGISTRY[platform]) : [];
  }

  return {
    REGISTRY,
    DEFAULT_CAPABILITIES,
    detectSurface,
    getCapabilities,
    isFeatureSupported,
    getStatus,
    allSurfaces
  };
});
