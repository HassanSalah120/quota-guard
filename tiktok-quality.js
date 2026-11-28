/* TikTok video payload reducer. Pure code; no I/O.
 * Prunes high-bitrate variants in ByteDance XGPlayer bitrateInfo/bit_rate arrays
 * and redirects playAddr to the user's chosen stream resolution.
 */
(function (root) {
  'use strict';

  function parseGearResolution(gearName) {
    if (typeof gearName !== 'string') return null;
    const m = gearName.match(/(?:^|[_-])(\d{3,4})(?:p|[_-]|$)/i);
    if (!m) return null;
    const value = Number(m[1]);
    return value >= 144 && value <= 4320 ? value : null;
  }

  function parseResolution(item) {
    if (!item || typeof item !== 'object') return null;
    // 1. Direct width / height from PlayAddr or play_addr
    const addr = item.PlayAddr || item.play_addr || item.playAddr;
    if (addr && typeof addr === 'object') {
      const h = Number(addr.Height || addr.height);
      const w = Number(addr.Width || addr.width);
      if (h > 0 && w > 0) return Math.min(h, w);
    }
    // 2. Direct width / height on item
    const h = Number(item.Height || item.height);
    const w = Number(item.Width || item.width);
    if (h > 0 && w > 0) return Math.min(h, w);
    // 3. Gear name parsing (e.g. normal_1080_0, lower_540_0, 720p)
    const gear = String(item.GearName || item.gear_name || item.gearName || '');
    const m = parseGearResolution(gear);
    if (m) return m;
    // 4. QualityType mapping (TikTok internal: 10/12 -> 540p, 20 -> 720p, 30/32 -> 1080p)
    const qt = item.QualityType || item.quality_type;
    if (qt === 10 || qt === 12) return 540;
    if (qt === 20) return 720;
    if (qt === 30 || qt === 32) return 1080;
    // 5. Bitrate fallback estimation
    const bitrate = Number(item.Bitrate || item.bit_rate || item.bitrate) || 0;
    if (bitrate > 0) {
      if (bitrate <= 550000) return 360;
      if (bitrate <= 1300000) return 540;
      if (bitrate <= 2800000) return 720;
      return 1080;
    }
    return null;
  }

  function isHevcVariant(item) {
    if (!item || typeof item !== 'object') return false;
    if (item.is_bytevc1 === 1 || item.CodecType === 1 || item.codec_type === 1) return true;
    const gear = String(item.GearName || item.gear_name || item.gearName || '');
    const addr = item.PlayAddr || item.play_addr || item.playAddr;
    const urlText = Array.isArray(addr?.UrlList || addr?.url_list) ? (addr.UrlList || addr.url_list).join(' ') : String(addr || '');
    return /bytevc1|h265|hev1|hvc1/i.test(`${gear} ${urlText}`);
  }

  function pruneVideoObject(videoObj, targetQuality) {
    if (!videoObj || typeof videoObj !== 'object') return { changed: false, selected: null };
    const target = Number(targetQuality) || 360;

    // Check bitrateInfo / bit_rate array
    const infoKey = Array.isArray(videoObj.bitrateInfo) ? 'bitrateInfo' :
                    (Array.isArray(videoObj.bit_rate) ? 'bit_rate' : null);

    if (infoKey) {
      const list = videoObj[infoKey];
      if (list.length > 1) {
        // Map representations
        const mapped = list.map(item => {
          const res = parseResolution(item) || 720;
          const bitrate = Number(item.Bitrate || item.bit_rate || item.bitrate) || 0;
          const isHevc = isHevcVariant(item);
          return { item, res, bitrate, isHevc };
        });

        const eligible = mapped.filter(m => m.res <= target);
        let selected = null;
        let chosenEntry = null;

        if (eligible.length > 0) {
          // Highest eligible resolution; at equal resolution prefer H.264 over ByteVC1 for decoder stability.
          eligible.sort((a, b) => b.res - a.res || Number(a.isHevc) - Number(b.isHevc) || a.bitrate - b.bitrate);
          chosenEntry = eligible[0];
          selected = chosenEntry.res;
          const hasH264 = eligible.some(e => !e.isHevc);
          const eligibleSet = new Set((hasH264 ? eligible.filter(e => !e.isHevc) : eligible).map(e => e.item));
          videoObj[infoKey] = list.filter(item => eligibleSet.has(item));
        } else {
          // Lowest available stream above target, preferring H.264 at equal resolution.
          mapped.sort((a, b) => a.res - b.res || Number(a.isHevc) - Number(b.isHevc) || a.bitrate - b.bitrate);
          chosenEntry = mapped[0];
          selected = chosenEntry.res;
          videoObj[infoKey] = [chosenEntry.item];
        }

        const chosenItem = chosenEntry.item;
        const chosenIsHevc = chosenEntry.isHevc;

        // Full metadata synchronization for ByteDance XGPlayer without mixing H.264 and ByteVC1 URLs
        const chosenAddr = chosenItem.PlayAddr || chosenItem.play_addr || chosenItem.playAddr;
        const chosenUrls = chosenAddr?.UrlList || chosenAddr?.url_list || [];
        const chosenUrl = chosenUrls[0] || (typeof chosenAddr === 'string' ? chosenAddr : null);

        if (chosenUrl) {
          const commonKeys = ['playAddr', 'play_addr', 'downloadAddr', 'download_addr'];
          const matchedCodecKeys = chosenIsHevc
            ? ['playAddrBytevc1', 'play_addr_bytevc1']
            : ['playAddrH264', 'play_addr_h264'];
          const mismatchedCodecKeys = chosenIsHevc
            ? ['playAddrH264', 'play_addr_h264']
            : ['playAddrBytevc1', 'play_addr_bytevc1'];
          for (const key of mismatchedCodecKeys) {
            if (key in videoObj) delete videoObj[key];
          }
          for (const key of [...commonKeys, ...matchedCodecKeys]) {
            if (videoObj[key]) {
              if (typeof videoObj[key] === 'string') {
                videoObj[key] = chosenUrl;
              } else if (typeof videoObj[key] === 'object' && videoObj[key] !== null) {
                if (Array.isArray(videoObj[key].UrlList)) videoObj[key].UrlList = [...chosenUrls];
                if (Array.isArray(videoObj[key].url_list)) videoObj[key].url_list = [...chosenUrls];
                if (chosenAddr?.Uri) videoObj[key].Uri = chosenAddr.Uri;
                if (chosenAddr?.uri) videoObj[key].uri = chosenAddr.uri;
                if (chosenAddr?.UrlKey) videoObj[key].UrlKey = chosenAddr.UrlKey;
                if (chosenAddr?.FileHash) videoObj[key].FileHash = chosenAddr.FileHash;
                if (chosenAddr?.DataSize) videoObj[key].DataSize = chosenAddr.DataSize;
                if (chosenAddr?.Height) videoObj[key].Height = chosenAddr.Height;
                if (chosenAddr?.Width) videoObj[key].Width = chosenAddr.Width;
              }
            }
          }
        }

        // Update definition and bitrate headers on root video object
        if (chosenItem.GearName) videoObj.definition = chosenItem.GearName;
        else if (selected) videoObj.definition = `${selected}p`;
        if (selected) videoObj.ratio = `${selected}p`;
        if (chosenItem.Bitrate) videoObj.bitrate = chosenItem.Bitrate;

        return { changed: true, selected };
      }
    }
    return { changed: false, selected: null };
  }

  function pruneRecursive(node, targetQuality, depth = 0, seen = new WeakSet()) {
    if (!node || typeof node !== 'object' || depth > 25 || seen.has(node)) {
      return { changed: false, selected: null };
    }
    seen.add(node);
    let anyChanged = false;
    let lastSelected = null;

    let handledVideo = false;
    if (node.video && typeof node.video === 'object') {
      const res = pruneVideoObject(node.video, targetQuality);
      if (res.changed) { anyChanged = true; lastSelected = res.selected; }
      handledVideo = true;
    } else if (node.bitrateInfo || node.bit_rate) {
      const res = pruneVideoObject(node, targetQuality);
      if (res.changed) { anyChanged = true; lastSelected = res.selected; }
    }

    // Traverse arrays and child objects with bounded depth 25
    for (const key of Object.keys(node)) {
      if (handledVideo && key === 'video') continue;
      const child = node[key];
      if (child && typeof child === 'object') {
        const sub = pruneRecursive(child, targetQuality, depth + 1, seen);
        if (sub.changed) {
          anyChanged = true;
          if (sub.selected) lastSelected = sub.selected;
        }
      }
    }

    return { changed: anyChanged, selected: lastSelected };
  }

  function limitTikTok(src, quality) {
    const target = Number(quality);
    if (![240, 360, 480, 540, 720].includes(target)) return { text: src, changed: false };

    let isJson = false;
    let data = null;

    if (typeof src === 'string') {
      if (!src.includes('bitrateInfo') && !src.includes('bit_rate') && !src.includes('playAddr') && !src.includes('play_addr')) {
        return { text: src, changed: false };
      }
      try {
        data = JSON.parse(src);
        isJson = true;
      } catch (_) {
        return { text: src, changed: false };
      }
    } else if (typeof src === 'object' && src !== null) {
      data = src;
    } else {
      return { text: src, changed: false };
    }

    const { changed, selected } = pruneRecursive(data, target);
    return {
      text: isJson ? JSON.stringify(data) : data,
      changed,
      selected
    };
  }

  const api = { parseGearResolution, parseResolution, pruneVideoObject, limitTikTok };
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
  root.QuotaGuardTikTok = api;
})(globalThis);
