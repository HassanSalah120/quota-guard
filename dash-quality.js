/* DASH MPD manifest reducer. Pure code; no I/O.
 * Supports standalone MPD XML and embedded JSON DASH manifests (e.g. Facebook GraphQL).
 * Handles standard dimensions, Facebook FBQualityLabel (e.g. 360p, 720w), FBQualityClass (sd/hd),
 * and bandwidth-based variant pruning.
 */
(function (root) {
  'use strict';

  function isAudioRepresentation(rawAttrs) {
    const hasDimensions = /(?:width|\\\"width\\\")\s*=\s*(?:["']|\\")\d+/i.test(rawAttrs) &&
                          /(?:height|\\\"height\\\")\s*=\s*(?:["']|\\")\d+/i.test(rawAttrs);
    if (hasDimensions) return false;
    if (/(?:(?:mimeType|contentType|\\"(?:mimeType|contentType)\\")\s*=\s*(?:["']|\\")audio\b|audioSamplingRate)/i.test(rawAttrs)) {
      return true;
    }
    return /(?:codecs|\\\"codecs\\\")\s*=\s*(?:["']|\\")[^"'\\]*(?:mp4a|opus|vorbis|ec-3|ac-3)/i.test(rawAttrs) &&
           !/(?:avc|hev|hvc|vp0?9|av01)/i.test(rawAttrs);
  }

  function hasAudioTrack(mpdSrc) {
    return /(?:(?:mimeType|contentType|\\"(?:mimeType|contentType)\\")\s*=\s*(?:["']|\\")audio\b|(?:codecs|\\\"codecs\\\")\s*=\s*(?:["']|\\")[^"'\\]*(?:mp4a|opus|vorbis|ec-3|ac-3)|audioSamplingRate)/i.test(mpdSrc);
  }

  function codecRank(codecs) {
    const s = String(codecs || '');
    if (/\bavc1\b/i.test(s)) return 0;
    if (!s.trim()) return 1;
    if (/\bvp0?9\b/i.test(s)) return 2;
    if (/\b(?:av01|hev1|hvc1)\b/i.test(s)) return 3;
    return 2;
  }

  function stripEmptyAdaptationSets(src) {
    return src.replace(/<AdaptationSet\b[^>]*>\s*(?:<\/|<\\\/)AdaptationSet>/gi, '');
  }

  function parseRepresentations(src) {
    if (typeof src !== 'string' || (!src.includes('<MPD') && !src.includes('dash_manifest'))) return [];
    // Match <Representation ...>...</Representation> or self-closing <Representation .../>
    // Works on standard XML and JSON-escaped XML (including escaped \/ slashes).
    const repRegex = /<Representation\b([\s\S]*?)(?:>([\s\S]*?)(?:<\/|<\\\/)Representation>|(?:\/|\\\/)>)/gi;
    const reps = [];
    let match;
    while ((match = repRegex.exec(src)) !== null) {
      const rawAttrs = match[1];

      // Audio representations never have video dimensions or video quality tags
      if (isAudioRepresentation(rawAttrs)) continue;

      const widthMatch = rawAttrs.match(/(?:width|\\\"width\\\")\s*=\s*(?:["']|\\")(\d+)(?:["']|\\")/i);
      const heightMatch = rawAttrs.match(/(?:height|\\\"height\\\")\s*=\s*(?:["']|\\")(\d+)(?:["']|\\")/i);
      const bwMatch = rawAttrs.match(/(?:bandwidth|\\\"bandwidth\\\")\s*=\s*(?:["']|\\")(\d+)(?:["']|\\")/i);
      const idMatch = rawAttrs.match(/(?:id|\\\"id\\\")\s*=\s*(?:["']|\\")([^"'\\]+)(?:["']|\\")/i);
      let codecsMatch = rawAttrs.match(/(?:codecs|\\\"codecs\\\")\s*=\s*(?:["']|\\")([^"'\\]+)(?:["']|\\")/i);
      if (!codecsMatch) {
        const before = src.slice(0, match.index);
        const setIdx = before.lastIndexOf('<AdaptationSet');
        const closeIdx = Math.max(before.lastIndexOf('</AdaptationSet'), before.lastIndexOf('<\\/AdaptationSet'));
        if (setIdx > closeIdx) {
          const setHead = before.slice(setIdx, before.indexOf('>', setIdx) + 1);
          codecsMatch = setHead.match(/(?:codecs|\\\"codecs\\\")\s*=\s*(?:["']|\\")([^"'\\]+)(?:["']|\\")/i);
        }
      }

      // Facebook-specific quality tags
      const labelMatch = rawAttrs.match(/(?:FBQualityLabel|fb_quality_label|\\\"FBQualityLabel\\\"|\\\"fb_quality_label\\\")\s*=\s*(?:["']|\\")(\d+)[pw](?:["']|\\")/i);
      const classMatch = rawAttrs.match(/(?:FBQualityClass|fb_quality_class|\\\"FBQualityClass\\\"|\\\"fb_quality_class\\\")\s*=\s*(?:["']|\\")([a-z]+)(?:["']|\\")/i);

      const width = widthMatch ? Number(widthMatch[1]) : null;
      const height = heightMatch ? Number(heightMatch[1]) : null;
      const bandwidth = bwMatch ? Number(bwMatch[1]) : null;
      const id = idMatch ? idMatch[1] : `rep_${match.index}`;
      const rank = codecRank(codecsMatch ? codecsMatch[1] : '');

      let pixels = null;
      if (width && height) {
        pixels = Math.min(width, height);
      } else if (labelMatch) {
        pixels = Number(labelMatch[1]);
      } else if (classMatch) {
        pixels = classMatch[1].toLowerCase() === 'hd' ? 720 : 360;
      } else if (bandwidth && /(?:video|codecs\s*=\s*(?:["']|\\")(?:avc|vp|hev)|frameRate|sar|par)/i.test(rawAttrs)) {
        // Fallback resolution estimation from bandwidth for unlabelled video tracks
        pixels = bandwidth <= 450000 ? 240 : (bandwidth <= 1100000 ? 360 : (bandwidth <= 2200000 ? 480 : 720));
      }

      // Only video representations have dimensions or video quality tags
      if (pixels !== null) {
        reps.push({
          start: match.index,
          end: match.index + match[0].length,
          full: match[0],
          id,
          width,
          height,
          pixels,
          bandwidth,
          codecRank: rank
        });
      }
    }
    return reps;
  }

  function limitSingleMpd(src, quality) {
    const isAudioOnly = quality === 'audio';
    const target = Number(quality);
    if (!isAudioOnly && ![240, 360, 480].includes(target)) return { text: src, changed: false };
    if (typeof src !== 'string' || (!src.includes('<MPD') && !src.includes('dash_manifest'))) {
      return { text: src, changed: false };
    }

    const reps = parseRepresentations(src);
    if (isAudioOnly) {
      if (reps.length === 0) return { text: src, changed: false, selected: 'audio' };
      if (!hasAudioTrack(src)) {
        // No audio tracks available in DASH manifest: retain lowest video to prevent player crash
        const sorted = [...reps].sort((a, b) => a.pixels - b.pixels || (a.bandwidth ?? 0) - (b.bandwidth ?? 0));
        const keep = sorted[0];
        const toRemove = reps.filter(r => r !== keep).sort((a, b) => b.start - a.start);
        let result = src;
        for (const item of toRemove) {
          result = result.slice(0, item.start) + result.slice(item.end);
        }
        return { text: result, changed: true, selected: keep.pixels, fallbackLowest: true, audioFallback: true };
      }
      let result = src;
      const toRemove = [...reps].sort((a, b) => b.start - a.start);
      for (const item of toRemove) {
        result = result.slice(0, item.start) + result.slice(item.end);
      }
      return { text: stripEmptyAdaptationSets(result), changed: true, selected: 'audio' };
    }
    if (reps.length < 2) {
      // Single representation stream (e.g. video only encoded in 720p by Facebook)
      const singleRes = reps[0]?.pixels || null;
      return { text: src, changed: false, singleStream: true, selected: singleRes };
    }

    // Sort by resolution ascending, codec compatibility (avc1 first), then bandwidth ascending
    const sorted = [...reps].sort((a, b) => a.pixels - b.pixels || a.codecRank - b.codecRank || (a.bandwidth ?? 0) - (b.bandwidth ?? 0));
    const eligible = sorted.filter(r => r.pixels <= target);

    const keepItems = new Set();
    let selected = null;
    let fallbackLowest = false;

    if (eligible.length > 0) {
      // Prefer H.264 (avc1) over VP9/AV1/HEVC, and drop AV1/HEVC when VP9/H.264 exists under the ceiling.
      const hasAvc1 = eligible.some(r => r.codecRank === 0);
      const hasPreAv1 = eligible.some(r => r.codecRank <= 2);
      const preferredEligible = hasAvc1
        ? eligible.filter(r => r.codecRank <= 1)
        : (hasPreAv1 ? eligible.filter(r => r.codecRank <= 2) : eligible);
      const keptList = preferredEligible.length > 0 ? preferredEligible : eligible;
      keptList.forEach(r => keepItems.add(r));
      selected = keptList[keptList.length - 1].pixels;
    } else {
      // If none match target, keep the single lowest-res, safest-codec representation to prevent HD streaming
      keepItems.add(sorted[0]);
      selected = sorted[0].pixels;
      fallbackLowest = true;
    }

    const toRemove = reps.filter(r => !keepItems.has(r));
    if (toRemove.length === 0) return { text: src, changed: false, selected, fallbackLowest };

    // Remove high-resolution or incompatible-codec representations from back to front to preserve string indices
    let result = src;
    toRemove.sort((a, b) => b.start - a.start);
    for (const item of toRemove) {
      result = result.slice(0, item.start) + result.slice(item.end);
    }
    result = stripEmptyAdaptationSets(result);

    return {
      text: result,
      changed: true,
      selected,
      fallbackLowest,
      available: reps.length,
      kept: keepItems.size
    };
  }

  function limitDash(src, quality) {
    if (typeof src !== 'string' || (!src.includes('<MPD') && !src.includes('dash_manifest'))) {
      return { text: src, changed: false };
    }
    const mpdRegex = /<MPD\b[\s\S]*?(?:<\/|<\\\/)MPD>/gi;
    const blocks = [];
    let match;
    while ((match = mpdRegex.exec(src)) !== null) {
      blocks.push({ start: match.index, end: match.index + match[0].length, raw: match[0] });
    }
    if (blocks.length <= 1) {
      return limitSingleMpd(src, quality);
    }
    // Scope each <MPD> manifest independently so multi-video payloads do not drop streams across videos.
    let result = src;
    let anyChanged = false;
    let lastSelected = null;
    let anyFallback = false;
    let anyAudioFallback = false;
    let totalAvailable = 0;
    let totalKept = 0;
    for (let i = blocks.length - 1; i >= 0; i--) {
      const block = blocks[i];
      const res = limitSingleMpd(block.raw, quality);
      if (res.changed) {
        result = result.slice(0, block.start) + res.text + result.slice(block.end);
        anyChanged = true;
      }
      if (res.selected != null && lastSelected === null) lastSelected = res.selected;
      if (res.fallbackLowest) anyFallback = true;
      if (res.audioFallback) anyAudioFallback = true;
      if (res.available) totalAvailable += res.available;
      if (res.kept) totalKept += res.kept;
    }
    return {
      text: result,
      changed: anyChanged,
      selected: lastSelected,
      fallbackLowest: anyFallback,
      audioFallback: anyAudioFallback,
      available: totalAvailable || undefined,
      kept: totalKept || undefined
    };
  }

  root.QuotaGuardDash = { parseRepresentations, limitDash };
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = root.QuotaGuardDash;
  }
})(globalThis);
