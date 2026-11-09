/**
 * QuotaGuard Playback Verification State Machine (CG-102)
 *
 * Implements a strict, three-layer playback model:
 * 1. Policy: What the user requested (off, auto, capped, audio, strictBlock)
 * 2. Intervention: What QuotaGuard attempted/modified (manifest_filtered, player_requested, fallback, unsupported)
 * 3. Observation: What the video element is actually decoding (within_ceiling, above_ceiling, video_fallback)
 *
 * Prevents collapsing separate states into ambiguous or false "Verified" claims.
 */
(function (root, factory) {
  'use strict';
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.QuotaGuardPlaybackState = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const POLICY = Object.freeze({
    OFF: 'off',
    AUTO: 'auto',
    CAPPED: 'capped',
    AUDIO_REQUESTED: 'audio_requested',
    STRICT_BLOCKED: 'strict_blocked'
  });

  const INTERVENTION = Object.freeze({
    NOT_ATTEMPTED: 'not_attempted',
    MANIFEST_FILTERED: 'manifest_filtered',
    PLAYER_PREFERENCE_REQUESTED: 'player_preference_requested',
    FALLBACK_LOWEST: 'fallback_lowest',
    UNSUPPORTED_FORMAT: 'unsupported_format',
    FAILED: 'failed'
  });

  const OBSERVATION = Object.freeze({
    NO_VIDEO: 'no_video',
    RESOLUTION_PENDING: 'resolution_pending',
    WITHIN_CEILING: 'within_ceiling',
    ABOVE_CEILING: 'above_ceiling',
    VIDEO_FALLBACK: 'video_fallback',
    OBSERVATION_UNAVAILABLE: 'observation_unavailable'
  });

  /**
   * Derive the active policy layer from settings and state.
   */
  function derivePolicy(settings) {
    if (!settings || !settings.enabled) return POLICY.OFF;
    if (settings.strictBlock) return POLICY.STRICT_BLOCKED;
    const q = String(settings.quality || '360').toLowerCase();
    if (q === 'audio') return POLICY.AUDIO_REQUESTED;
    if (q === 'auto') return POLICY.AUTO;
    return POLICY.CAPPED;
  }

  /**
   * Derive the observation layer from video element measurements.
   */
  function deriveObservation(video, policy, targetCeiling) {
    if (!video || !video.isConnected) return OBSERVATION.NO_VIDEO;
    const width = Number(video.videoWidth || 0);
    const height = Number(video.videoHeight || 0);
    const resolution = Math.min(width, height);

    if (resolution === 0) {
      return video.paused ? OBSERVATION.NO_VIDEO : OBSERVATION.RESOLUTION_PENDING;
    }

    if (policy === POLICY.AUDIO_REQUESTED) {
      // If audio was requested but we observe video dimensions, it's a video fallback
      return OBSERVATION.VIDEO_FALLBACK;
    }

    if (policy === POLICY.AUTO || policy === POLICY.OFF) {
      return OBSERVATION.WITHIN_CEILING;
    }

    const ceiling = Number(targetCeiling);
    if (!Number.isFinite(ceiling) || ceiling <= 0) {
      return OBSERVATION.OBSERVATION_UNAVAILABLE;
    }

    return resolution <= ceiling ? OBSERVATION.WITHIN_CEILING : OBSERVATION.ABOVE_CEILING;
  }

  /**
   * Pure resolution function: Combines Policy, Intervention, and Observation layers.
   *
   * @param {Object} context
   * @param {string} context.site - e.g. 'facebook', 'youtube', 'x', 'tiktok'
   * @param {string} [context.surface] - e.g. 'feed', 'reels', 'watch', 'shorts'
   * @param {Object} context.settings - { enabled, quality, strictBlock, ... }
   * @param {string} [context.intervention] - INTERVENTION.* value
   * @param {Object} [context.videoDimensions] - { width, height }
   * @param {boolean} [context.hasVideo] - Whether a video element is present
   * @param {boolean} [context.isPaused] - Whether the video is paused
   * @param {Object} [context.mediaSize] - { kind: 'total'|'buffered', bytes: number }
   * @param {Object} [context.enforcement] - Optional native player enforcement info
   * @returns {Object} Normalized immutable state
   */
  function resolveState(context) {
    const settings = context.settings || {};
    const policy = derivePolicy(settings);
    const targetQuality = String(settings.quality || '360');

    // Intervention
    let intervention = context.intervention || INTERVENTION.NOT_ATTEMPTED;
    if (policy === POLICY.OFF || policy === POLICY.STRICT_BLOCKED) {
      intervention = INTERVENTION.NOT_ATTEMPTED;
    }

    // Observation
    let observation = OBSERVATION.NO_VIDEO;
    let actualResolution = null;

    if (context.hasVideo) {
      const w = Number(context.videoDimensions?.width || 0);
      const h = Number(context.videoDimensions?.height || 0);
      actualResolution = Math.min(w, h) || null;

      if (actualResolution === null || actualResolution === 0) {
        observation = context.isPaused ? OBSERVATION.NO_VIDEO : OBSERVATION.RESOLUTION_PENDING;
      } else if (policy === POLICY.AUDIO_REQUESTED) {
        observation = OBSERVATION.VIDEO_FALLBACK;
      } else if (policy === POLICY.AUTO || policy === POLICY.OFF) {
        observation = OBSERVATION.WITHIN_CEILING;
      } else {
        const ceiling = Number(targetQuality);
        observation = (Number.isFinite(ceiling) && actualResolution <= ceiling)
          ? OBSERVATION.WITHIN_CEILING
          : OBSERVATION.ABOVE_CEILING;
      }
    }

    // Determine canonical status token, headline, and summary
    let canonicalState = 'ready';
    let headline = 'Checking this tab…';
    let summary = 'Start a video to check playback.';
    let compliance = false;
    let pillBadge = `${targetQuality}p`;

    if (policy === POLICY.OFF) {
      canonicalState = 'off';
      headline = 'Data saving is off';
      summary = 'QuotaGuard is paused for this website.';
      compliance = true;
      pillBadge = 'Off';
    } else if (policy === POLICY.STRICT_BLOCKED) {
      canonicalState = 'blocked';
      headline = 'Media requests blocked';
      summary = 'All video and stream audio requests are being blocked.';
      compliance = true;
      pillBadge = 'Blocked';
    } else if (policy === POLICY.AUTO) {
      canonicalState = 'default';
      compliance = true;
      headline = 'Site controls the quality';
      summary = actualResolution
        ? `Playing ${actualResolution}p (Site default). Your other controls still apply.`
        : 'Your other enabled controls still apply.';
      pillBadge = actualResolution ? `${actualResolution}p · Auto` : 'Auto';
    } else if (!context.hasVideo) {
      canonicalState = 'ready';
      headline = 'Ready for playback';
      summary = 'Start a video to verify stream quality.';
      compliance = false;
      pillBadge = `${targetQuality}p`;
    } else if (observation === OBSERVATION.RESOLUTION_PENDING) {
      canonicalState = 'ready';
      headline = 'Waiting for video details';
      summary = 'Playback started; waiting for decoded dimensions.';
      compliance = false;
      pillBadge = `${targetQuality}p pending`;
    } else if (policy === POLICY.AUDIO_REQUESTED) {
      canonicalState = 'requested';
      compliance = true; // User requested audio, fallback is active
      if (actualResolution) {
        headline = 'Lowest video active (Radio mode)';
        summary = `Audio requested; video fallback retained at ${actualResolution}p (Audio-only stream unavailable).`;
        pillBadge = '144p · Audio mode';
      } else {
        headline = 'Audio only requested';
        summary = 'Reload the video to apply audio only mode.';
        pillBadge = 'Audio requested';
      }
    } else if (observation === OBSERVATION.WITHIN_CEILING) {
      canonicalState = 'verified';
      compliance = true;
      headline = 'Playing within your limit';
      summary = `The current stream (${actualResolution}p) satisfies your ${targetQuality}p ceiling.`;
      pillBadge = `${actualResolution}p · Capped`;
    } else if (observation === OBSERVATION.ABOVE_CEILING) {
      canonicalState = 'above';
      compliance = false;
      headline = 'Playing above your limit';
      if (intervention === INTERVENTION.FALLBACK_LOWEST) {
        summary = `Lowest available video stream (${actualResolution}p) exceeds your ${targetQuality}p ceiling.`;
      } else {
        summary = `Currently playing ${actualResolution}p (ceiling: ${targetQuality}p). Lower stream may be unavailable.`;
      }
      pillBadge = `${actualResolution}p · Above target`;
    }

    // Include native player adapter notes if present
    let detail = summary;
    if (context.enforcement) {
      const enf = context.enforcement;
      if (enf.state === 'failed') {
        detail = enf.note || summary;
      } else if (enf.state === 'applied' && canonicalState === 'above') {
        detail = 'Native quality requested. Buffered playback may take time to switch.';
      }
    }

    return Object.freeze({
      site: context.site,
      surface: context.surface || 'default',
      policy,
      intervention,
      observation,
      state: canonicalState,
      headline,
      summary,
      detail,
      compliance,
      pillBadge,
      requestedQuality: targetQuality,
      actualResolution,
      audioFallback: policy === POLICY.AUDIO_REQUESTED && observation === OBSERVATION.VIDEO_FALLBACK,
      fallbackLowest: intervention === INTERVENTION.FALLBACK_LOWEST,
      mediaSize: context.mediaSize || null
    });
  }

  return {
    POLICY,
    INTERVENTION,
    OBSERVATION,
    derivePolicy,
    deriveObservation,
    resolveState
  };
});
