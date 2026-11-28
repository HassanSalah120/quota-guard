/* Shared, independently stored media-tool preferences. Capture is never persisted. */
(() => {
  'use strict';
  const clamp = (value, low, high, fallback) => Number.isFinite(Number(value)) ? Math.min(high, Math.max(low, Number(value))) : fallback;
  const defaults = {volume: 100, eq: [0, 0, 0, 0, 0], compressor: false, bypass: false, autoSync: false};
  function normalize(raw = {}) {
    return {
      volume: clamp(raw.volume ?? 100, 0, 200, 100),
      eq: defaults.eq.map((_, index) => clamp(raw.eq?.[index] ?? 0, -12, 12, 0)),
      compressor: raw.compressor === true,
      bypass: raw.bypass === true,
      autoSync: raw.autoSync === true
    };
  }
  function audioPreset(name) {
    return {flat: {volume: 100, eq: [0, 0, 0, 0, 0], compressor: false, bypass: false},
      speech: {volume: 100, eq: [-4, -2, 2, 3, 0], compressor: true, bypass: false},
      night: {volume: 80, eq: [-3, 0, 2, 1, -2], compressor: true, bypass: false}}[name];
  }
  globalThis.QuotaGuardMedia = {defaults, normalize, audioPreset};
})();
