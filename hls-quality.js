/* HLS master playlist reducer. Pure code; no I/O. */
(function (root) {
  'use strict';
  function parseVariants(src) {
    if (typeof src !== 'string' || !src.startsWith('#EXTM3U') || !src.includes('#EXT-X-STREAM-INF:')) return [];
    const lines = src.split(/\r?\n/);
    const out = [];
    for (let i = 0; i < lines.length; i++) {
      if (!/^#EXT-X-STREAM-INF:/i.test(lines[i])) continue;
      let next = i + 1;
      while (next < lines.length && lines[next].startsWith('#')) next++;
      if (next >= lines.length || !lines[next].trim()) continue;
      const attrs = lines[i];
      const dimensions = attrs.match(/(?:^|[:,])RESOLUTION=(\d+)x(\d+)/i);
      const bandwidth = attrs.match(/(?:^|[:,])BANDWIDTH=(\d+)/i);
      const codecs = attrs.match(/(?:^|[:,])CODECS="([^"]+)"/i);
      const videoAttr = attrs.match(/(?:^|[:,])(?:VIDEO|NAME)="([^"]+)"/i);
      const bw = bandwidth ? Number(bandwidth[1]) : null;
      const isAudioOnly = !dimensions && (
        /audio_only/i.test(videoAttr?.[1] || '') ||
        (codecs && /^(?:mp4a|opus|vorbis|ec-3|ac-3)/i.test(codecs[1]) && !/(?:avc|hev|hvc|vp0?9|av01)/i.test(codecs[1]))
      );
      let pixels = dimensions ? Math.min(+dimensions[1], +dimensions[2]) : null;
      if (pixels === null && !isAudioOnly && bw) {
        // Fallback resolution estimation from bandwidth for unlabelled video streams
        pixels = bw <= 450000 ? 240 : (bw <= 1100000 ? 360 : (bw <= 2200000 ? 480 : 720));
      }
      out.push({
        start: i, end: next, uri: lines[next].trim(),
        // Portrait X video 360x640 is 360p for our bandwidth purpose.
        pixels,
        bandwidth: bw,
        codecs: codecs ? codecs[1] : '',
        isAudioOnly
      });
    }
    return out;
  }
  function codecRank(codecs) {
    const s = String(codecs || '');
    if (/\bavc1\b/i.test(s)) return 0;
    if (!s.trim()) return 1;
    if (/\bvp0?9\b/i.test(s)) return 2;
    if (/\b(?:av01|hev1|hvc1)\b/i.test(s)) return 3;
    return 2;
  }
  function limit(src, quality) {
    const isAudioMode = quality === 'audio';
    const target = Number(quality);
    if (!isAudioMode && (!Number.isFinite(target) || target < 144 || target > 4320)) {
      return {text: src, changed: false};
    }
    const variants = parseVariants(src);
    if (variants.length < 2) return {text: src, changed: false};

    const audioVariants = variants.filter(v => v.uri && v.isAudioOnly);
    const videoVariants = variants.filter(v => v.uri && v.pixels !== null && !v.isAudioOnly);

    let picked = null;
    let audioFallback = false;
    let fallbackLowest = false;
    if (isAudioMode) {
      if (audioVariants.length > 0) {
        picked = [...audioVariants].sort((a, b) => (a.bandwidth ?? Infinity) - (b.bandwidth ?? Infinity))[0];
      } else if (videoVariants.length > 0) {
        picked = [...videoVariants].sort((a, b) => a.pixels - b.pixels || (a.bandwidth ?? Infinity) - (b.bandwidth ?? Infinity))[0];
        audioFallback = true;
        fallbackLowest = true;
      } else {
        return {text: src, changed: false};
      }
    } else {
      if (videoVariants.length < 2) return {text: src, changed: false};
      const sorted = [...videoVariants].sort((a, b) => a.pixels - b.pixels || (a.bandwidth ?? Infinity) - (b.bandwidth ?? Infinity));
      const eligible = sorted.filter(v => v.pixels <= target);
      if (!eligible.length) fallbackLowest = true;
      const bestSize = eligible.length ? eligible[eligible.length - 1].pixels : sorted[0].pixels;
      // At a given resolution prefer H.264 (avc1) over AV1/HEVC/VP9 for decoder stability, then lowest bandwidth.
      picked = sorted.filter(v => v.pixels === bestSize)
        .sort((a, b) => codecRank(a.codecs) - codecRank(b.codecs) || (a.bandwidth ?? Infinity) - (b.bandwidth ?? Infinity))[0];
    }

    const remove = new Set();
    for (const v of variants) {
      if (v === picked) continue;
      if (!v.uri || (!v.isAudioOnly && v.pixels === null)) continue;
      for (let i = v.start; i <= v.end; i++) remove.add(i);
    }
    if (remove.size === 0) return {text: src, changed: false, selected: picked.isAudioOnly ? 'audio' : picked.pixels};
    const result = src.split(/\r?\n/).filter((_, i) => !remove.has(i)).join(src.includes('\r\n') ? '\r\n' : '\n');
    return {
      text: result,
      changed: true,
      selected: picked.isAudioOnly ? 'audio' : picked.pixels,
      audioFallback,
      fallbackLowest,
      available: variants.length
    };
  }
  root.QuotaGuardHls = {parseVariants, limit};
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = root.QuotaGuardHls;
  }
})(globalThis);
