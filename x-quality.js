/* X (Twitter) progressive MP4 video_info.variants reducer. Pure code; no I/O. */
(function (root) {
  'use strict';

  function parseVariantResolution(variant) {
    if (!variant || typeof variant !== 'object') return null;
    const url = String(variant.url || '');
    const dimMatch = url.match(/\/(?:vid|pu\/vid)(?:\/(?:avc1|av01|vp0?9|hev1|hvc1))?\/(\d+)x(\d+)\//i);
    if (dimMatch) {
      return Math.min(Number(dimMatch[1]), Number(dimMatch[2]));
    }
    const labelMatch = url.match(/\/(\d{3,4})p\b/i);
    if (labelMatch) return Number(labelMatch[1]);

    const bitrate = Number(variant.bitrate);
    if (Number.isFinite(bitrate) && bitrate > 0) {
      if (bitrate <= 450000) return 240;
      if (bitrate <= 950000) return 360;
      if (bitrate <= 1600000) return 480;
      if (bitrate <= 3000000) return 720;
      return 1080;
    }
    return null;
  }

  function pruneVariantsContainer(container, target) {
    if (!container || typeof container !== 'object' || !Array.isArray(container.variants)) {
      return { changed: false, selected: null };
    }
    const variants = container.variants;
    const mp4s = [];
    const nonMp4s = [];
    for (const v of variants) {
      if (v && typeof v === 'object' && String(v.content_type || '').toLowerCase() === 'video/mp4' && typeof v.url === 'string') {
        const isAvc1 = !/\/(?:av01|vp0?9|hev1|hvc1)\//i.test(v.url);
        mp4s.push({ item: v, res: parseVariantResolution(v) ?? 720, bitrate: Number(v.bitrate) || 0, isAvc1 });
      } else {
        nonMp4s.push(v);
      }
    }
    if (mp4s.length < 2) return { changed: false, selected: null };

    mp4s.sort((a, b) => a.res - b.res || Number(b.isAvc1) - Number(a.isAvc1) || a.bitrate - b.bitrate);
    const eligible = mp4s.filter(m => m.res <= target);
    const hasAvc1 = eligible.some(m => m.isAvc1);
    const kept = eligible.length ? (hasAvc1 ? eligible.filter(m => m.isAvc1) : eligible) : [mp4s[0]];
    if (kept.length === mp4s.length) return { changed: false, selected: kept[kept.length - 1].res };

    const keptSet = new Set(kept.map(k => k.item));
    container.variants = variants.filter(v => !mp4s.some(m => m.item === v) || keptSet.has(v));
    // Preserve non-MP4 entries (such as HLS master playlists, filtered separately by hls-quality.js)
    if (!container.variants.length && nonMp4s.length) container.variants = nonMp4s;
    return { changed: true, selected: kept[kept.length - 1].res };
  }

  function walkVariants(node, target, depth = 0, seen = new WeakSet()) {
    if (!node || typeof node !== 'object' || depth > 25 || seen.has(node)) {
      return { changed: false, selected: null };
    }
    seen.add(node);
    let changed = false;
    let selected = null;

    if (Array.isArray(node.variants) && (node.duration_millis != null || node.aspect_ratio != null ||
        node.variants.some(v => typeof v?.url === 'string' && v.url.includes('twimg.com')))) {
      const res = pruneVariantsContainer(node, target);
      if (res.changed) { changed = true; selected = res.selected; }
    }

    for (const key of Object.keys(node)) {
      if (key === 'variants') continue;
      const child = node[key];
      if (child && typeof child === 'object') {
        const sub = walkVariants(child, target, depth + 1, seen);
        if (sub.changed) { changed = true; if (sub.selected) selected = sub.selected; }
      }
    }
    return { changed, selected };
  }

  function limitXVariants(src, quality) {
    const target = Number(quality);
    if (![240, 360, 480, 540, 720].includes(target)) return { text: src, changed: false };

    let isJson = false;
    let data = null;
    if (typeof src === 'string') {
      if (!src.includes('variants') || !src.includes('video/mp4')) return { text: src, changed: false };
      try {
        data = JSON.parse(src);
        isJson = true;
      } catch (_) {
        return { text: src, changed: false };
      }
    } else if (src && typeof src === 'object') {
      data = src;
    } else {
      return { text: src, changed: false };
    }

    const { changed, selected } = walkVariants(data, target);
    return {
      text: isJson ? JSON.stringify(data) : data,
      changed,
      selected
    };
  }

  const api = { parseVariantResolution, pruneVariantsContainer, limitXVariants };
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
  root.QuotaGuardX = api;
})(globalThis);
