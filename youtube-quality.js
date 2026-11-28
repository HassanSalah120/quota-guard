/* Pure reducer for YouTube InnerTube streamingData & Player Quality API.
 * Intercepts /youtubei/v1/player JSON responses, prunes high-resolution
 * video formats from streamingData (adaptiveFormats & formats), and preserves audio.
 * Provides helper mappings for the HTML5 Player API (setPlaybackQualityRange).
 */
(() => {
  'use strict';

  const QUALITY_MAP = {
    tiny: 144,
    small: 240,
    medium: 360,
    large: 480,
    hd720: 720,
    hd1080: 1080,
    hd1440: 1440,
    hd2160: 2160,
    highres: 4320
  };

  const REVERSE_MAP = [
    { max: 144, label: 'tiny' },
    { max: 240, label: 'small' },
    { max: 360, label: 'medium' },
    { max: 480, label: 'large' },
    { max: 720, label: 'hd720' },
    { max: 1080, label: 'hd1080' },
    { max: 1440, label: 'hd1440' },
    { max: 2160, label: 'hd2160' }
  ];

  function parseQualityLabel(label, height, qualityName) {
    if (typeof height === 'number' && height > 0) return height;
    if (typeof label === 'string') {
      const m = label.match(/\b(\d{3,4})p/i);
      if (m) return parseInt(m[1], 10);
      if (/\b8k(?:\d{2,3})?\b/i.test(label)) return 4320;
      if (/\b4k(?:\d{2,3})?\b/i.test(label)) return 2160;
      if (/\b2k(?:\d{2,3})?\b/i.test(label)) return 1440;
    }
    if (typeof qualityName === 'string' && QUALITY_MAP[qualityName]) {
      return QUALITY_MAP[qualityName];
    }
    return null;
  }

  function getQualityString(numericQuality) {
    const num = typeof numericQuality === 'number' ? numericQuality : parseInt(numericQuality, 10);
    if (!num || isNaN(num)) return 'medium';
    for (const entry of REVERSE_MAP) {
      if (num <= entry.max) return entry.label;
    }
    return 'hd1080';
  }

  function pickBestQualityLevel(availableLevels, targetQuality) {
    if (!Array.isArray(availableLevels) || availableLevels.length === 0) return 'medium';

    // Filter out 'auto'
    const validLevels = availableLevels.filter(lvl => lvl !== 'auto' && QUALITY_MAP[lvl]);
    if (validLevels.length === 0) return availableLevels[0] || 'medium';

    if (targetQuality === 'audio') {
      // In YouTube Player API, there is no 'audio' quality tier.
      // Order ascending to request the lowest available video tier (tiny/144p) to minimize bandwidth.
      validLevels.sort((a, b) => QUALITY_MAP[a] - QUALITY_MAP[b]);
      return validLevels[0];
    }

    const maxNum = typeof targetQuality === 'number' ? targetQuality : parseInt(targetQuality, 10) || 360;

    // Sort by resolution descending
    validLevels.sort((a, b) => QUALITY_MAP[b] - QUALITY_MAP[a]);

    // Find the highest available that is <= target
    for (const lvl of validLevels) {
      if (QUALITY_MAP[lvl] <= maxNum) return lvl;
    }

    // Fallback to lowest available on server
    return validLevels[validLevels.length - 1];
  }

  function limitYouTubeStreamingData(dataOrJson, targetQuality) {
    const isString = typeof dataOrJson === 'string';
    if (!dataOrJson || (targetQuality === 'auto')) {
      return { text: isString ? dataOrJson : JSON.stringify(dataOrJson), changed: false, selected: null };
    }

    let payload;
    if (isString) {
      try {
        payload = JSON.parse(dataOrJson);
      } catch (_) {
        return { text: dataOrJson, changed: false, selected: null };
      }
    } else {
      payload = dataOrJson;
    }

    if (!payload || typeof payload !== 'object') {
      return { text: isString ? dataOrJson : JSON.stringify(dataOrJson), changed: false, selected: null };
    }

    const streaming = payload.streamingData;
    if (!streaming || typeof streaming !== 'object') {
      return { text: isString ? dataOrJson : JSON.stringify(payload), data: payload, changed: false, selected: null };
    }

    const isAudioOnly = targetQuality === 'audio';
    const maxResolution = isAudioOnly ? 0 : (parseInt(targetQuality, 10) || 360);
    let changed = false;
    let selectedRes = null;
    let fallbackLowest = false;
    let audioFallback = false;

    // Check availability of audio streams in adaptiveFormats
    let hasAdaptiveAudio = false;
    if (Array.isArray(streaming.adaptiveFormats)) {
      hasAdaptiveAudio = streaming.adaptiveFormats.some(fmt => {
        const mime = (fmt.mimeType || '').toLowerCase();
        return mime.startsWith('audio/') || (fmt.audioQuality && !fmt.width && !fmt.height);
      });
    }

    // 1. Process adaptiveFormats (Separate DASH Video & Audio streams)
    if (Array.isArray(streaming.adaptiveFormats) && streaming.adaptiveFormats.length > 0) {
      const audioStreams = [];
      const videoStreams = [];

      for (const fmt of streaming.adaptiveFormats) {
        const mime = (fmt.mimeType || '').toLowerCase();
        const isAudio = mime.startsWith('audio/') || (fmt.audioQuality && !fmt.width && !fmt.height);
        if (isAudio) {
          audioStreams.push(fmt);
        } else {
          const res = parseQualityLabel(fmt.qualityLabel, fmt.height, fmt.quality);
          const rank = /\bavc1\b/i.test(mime) ? 0 : (/\bvp0?9\b/i.test(mime) ? 2 : (/\b(?:av01|hev1|hvc1)\b/i.test(mime) ? 3 : 1));
          videoStreams.push({ fmt, res: res || 9999, codecRank: rank });
        }
      }

      if (isAudioOnly && audioStreams.length > 0) {
        // Radio Mode: Strip all video streams, keeping ONLY audio streams
        streaming.adaptiveFormats = audioStreams;
        selectedRes = 'audio';
        changed = true;
      } else if (isAudioOnly && audioStreams.length === 0) {
        // Radio Mode, but NO separate adaptive audio stream exists.
        // If progressive formats exist, let them provide the audio fallback.
        // Otherwise keep lowest adaptive video so playback does not hard-crash.
        audioFallback = true;
        fallbackLowest = true;
        if (videoStreams.length > 0) {
          videoStreams.sort((a, b) => a.res - b.res || a.codecRank - b.codecRank);
          streaming.adaptiveFormats = [videoStreams[0].fmt];
          selectedRes = videoStreams[0].res;
          changed = true;
        }
      } else if (videoStreams.length > 0) {
        // Filter video streams <= maxResolution, preferring H.264/VP9 over AV1 at low ceilings
        let allowedVideos = videoStreams.filter(v => v.res <= maxResolution);

        if (allowedVideos.length === 0) {
          // If all streams are above target, keep the lowest-res safest-codec stream
          videoStreams.sort((a, b) => a.res - b.res || a.codecRank - b.codecRank);
          allowedVideos = [videoStreams[0]];
          selectedRes = videoStreams[0].res;
          fallbackLowest = true;
          changed = true;
        } else {
          if (allowedVideos.some(v => v.codecRank <= 2) && allowedVideos.some(v => v.codecRank >= 3)) {
            allowedVideos = allowedVideos.filter(v => v.codecRank <= 2);
          }
          if (allowedVideos.length < videoStreams.length) {
            changed = true;
          }
          allowedVideos.sort((a, b) => b.res - a.res || a.codecRank - b.codecRank);
          selectedRes = allowedVideos[0].res;
        }

        streaming.adaptiveFormats = allowedVideos.map(v => v.fmt).concat(audioStreams);
      }
    }

    // 2. Process combined progressive formats
    if (Array.isArray(streaming.formats) && streaming.formats.length > 0) {
      if (isAudioOnly && hasAdaptiveAudio) {
        // Radio Mode with verified adaptive audio: strip all progressive formats
        streaming.formats = [];
        changed = true;
      } else if (isAudioOnly && !hasAdaptiveAudio) {
        // Radio Mode, but no separate audio stream exists! Progressive formats contain multiplexed audio.
        // Keep the lowest available progressive format so user can hear the audio.
        const sorted = [...streaming.formats].map(fmt => ({
          fmt,
          res: parseQualityLabel(fmt.qualityLabel, fmt.height, fmt.quality) || 9999
        })).sort((a, b) => a.res - b.res);

        streaming.formats = [sorted[0].fmt];
        selectedRes = sorted[0].res;
        fallbackLowest = true;
        audioFallback = true;
        changed = true;
      } else {
        const origCount = streaming.formats.length;
        const allowedProg = streaming.formats.filter(fmt => {
          const res = parseQualityLabel(fmt.qualityLabel, fmt.height, fmt.quality);
          return res ? res <= maxResolution : true;
        });

        if (allowedProg.length === 0) {
          // If no progressive format meets the ceiling, preserve the lowest available format
          // rather than removing all progressive formats (which would break progressive playback).
          const sorted = [...streaming.formats].map(fmt => ({
            fmt,
            res: parseQualityLabel(fmt.qualityLabel, fmt.height, fmt.quality) || 9999
          })).sort((a, b) => a.res - b.res);

          streaming.formats = [sorted[0].fmt];
          if (!selectedRes) {
            selectedRes = sorted[0].res;
            fallbackLowest = true;
          }
          changed = true;
        } else {
          if (!selectedRes) {
            const progRes = allowedProg
              .map(fmt => parseQualityLabel(fmt.qualityLabel, fmt.height, fmt.quality))
              .filter(Boolean)
              .sort((a, b) => b - a);
            if (progRes.length > 0) selectedRes = progRes[0];
          }
          if (allowedProg.length < origCount) {
            streaming.formats = allowedProg;
            changed = true;
          }
        }
      }
    }

    return {
      text: isString ? JSON.stringify(payload) : JSON.stringify(payload),
      data: payload,
      changed,
      selected: selectedRes || maxResolution,
      fallbackLowest,
      audioFallback
    };
  }

  const api = {
    QUALITY_MAP,
    REVERSE_MAP,
    parseQualityLabel,
    getQualityString,
    pickBestQualityLevel,
    limitYouTubeStreamingData
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  } else {
    window.QuotaGuardYouTube = api;
  }
})();
