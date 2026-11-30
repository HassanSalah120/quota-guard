/* Shared configuration and statistics for popup, worker and content scripts. */
(function (root) {
  'use strict';
  const DEFAULT_SITE = Object.freeze({
    enabled: true,
    stopAutoplay: true,
    preventPreload: true,
    pauseOffscreen: true,
    quality: '360',
    strictBlock: false
  });

  const DEFAULT_STATS = Object.freeze({
    videosCapped: 0,
    autoplaysBlocked: 0
  });

  const DEFAULTS = Object.freeze({
    facebook: {...DEFAULT_SITE},
    x: {...DEFAULT_SITE},
    tiktok: {...DEFAULT_SITE, quality: '540'},
    youtube: {...DEFAULT_SITE},
    twitch: {...DEFAULT_SITE, pauseOffscreen:false},
    kick: {...DEFAULT_SITE, pauseOffscreen:false}
  });

  const SITE_NAMES = { facebook: 'Facebook', x: 'X (Twitter)', tiktok: 'TikTok', youtube: 'YouTube', twitch:'Twitch', kick:'Kick' };
  const MEDIA_SITE_NAMES = SITE_NAMES;
  const QUALITY_OPTIONS = {
    facebook: ['240', '360', '480', 'audio', 'auto'],
    x: ['240', '360', '480', 'auto'],
    tiktok: ['540', '720', 'auto'],
    youtube: ['240', '360', '480', 'audio', 'auto'],
    twitch: ['160','360','480','720','1080','1440','audio','auto'],
    kick: ['160','360','480','720','1080','1440','audio','auto']
  };
  const CAPABILITIES = {
    facebook: {playbackControls: true},
    x: {playbackControls: true},
    tiktok: {playbackControls: true},
    youtube: {playbackControls: false},
    twitch: {playbackControls:true,qualityAdapter:'native',preloadHintOnly:true},
    kick: {playbackControls:true,qualityAdapter:'native',preloadHintOnly:true}
  };

  function normalize(raw, legacyMedia) {
    return Object.fromEntries(Object.keys(DEFAULTS).map(site => {
      const input = raw?.[site] || {};
      const value = {...DEFAULTS[site]};
      for (const key of ['enabled', 'stopAutoplay', 'preventPreload', 'pauseOffscreen', 'strictBlock']) {
        if (typeof input[key] === 'boolean') value[key] = input[key];
      }
      let quality = String(input.quality ?? value.quality);
      if ((site==='twitch'||site==='kick') && !Object.hasOwn(input,'quality')) {
        const legacy=legacyMedia?.[site]?.streamQuality;
        if(legacy==='audio'||legacy==='auto')quality=legacy;
        else if(legacy==='source')quality='auto';
        else if(typeof legacy==='string' && /^\d{3,4}p\d{0,3}$/.test(legacy))quality=legacy.split('p')[0];
      }
      // Repair the previous popup's mislabeled TikTok option values.
      if (site === 'tiktok') {
        if (quality === '480') quality = '720';
        if (quality === '240' || quality === '360') quality = '540';
      }
      if (QUALITY_OPTIONS[site].includes(quality) || (CAPABILITIES[site].qualityAdapter==='native' && /^\d{3,4}$/.test(quality) && Number(quality)>=144 && Number(quality)<=4320)) value.quality = quality;
      return [site, value];
    }));
  }

  function normalizeStats(raw) {
    const out = {};
    for (const site of Object.keys(DEFAULTS)) {
      out[site] = {};
      for (const field of Object.keys(DEFAULT_STATS)) {
        const value = raw?.[site]?.[field];
        out[site][field] = Number.isSafeInteger(value) && value >= 0 ? value : 0;
      }
    }
    return out;
  }

  function normalizeBadgePosition(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const x = Number(raw.x), y = Number(raw.y);
    if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
    const clamp01 = v => Math.round(Math.min(1, Math.max(0, v)) * 10000) / 10000;
    return { x: clamp01(x), y: clamp01(y) };
  }

  function normalizeBadgePositions(raw) {
    const out = {};
    for (const site of Object.keys(DEFAULTS)) {
      const pos = normalizeBadgePosition(raw?.[site]);
      if (pos) out[site] = pos;
    }
    return out;
  }

  function siteForHost(hostname) {
    const h = String(hostname || '').toLowerCase();
    if (h === 'facebook.com' || h.endsWith('.facebook.com')) return 'facebook';
    if (h === 'x.com' || h.endsWith('.x.com') || h === 'twitter.com' || h.endsWith('.twitter.com')) return 'x';
    if (h === 'tiktok.com' || h.endsWith('.tiktok.com')) return 'tiktok';
    if (h === 'youtube.com' || h.endsWith('.youtube.com') || h === 'youtu.be') return 'youtube';
    if (h === 'twitch.tv' || h.endsWith('.twitch.tv')) return 'twitch';
    if (h === 'kick.com' || h.endsWith('.kick.com')) return 'kick';
    return null;
  }

  root.QuotaGuard = { DEFAULTS, DEFAULT_STATS, SITE_NAMES, MEDIA_SITE_NAMES, QUALITY_OPTIONS, CAPABILITIES, normalize, normalizeStats, normalizeBadgePosition, normalizeBadgePositions, siteForHost };
})(globalThis);
