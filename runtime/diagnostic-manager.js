/**
 * QuotaGuard Local Diagnostic Engine (CG-103)
 *
 * Privacy-first, bounded event recorder.
 * Strict redaction: Never stores full video URLs, tokens, cookies, search terms, or user IDs.
 * Uses chrome.storage.session (Option A) with in-memory fallback. Max 100 events FIFO.
 */
(function (root, factory) {
  'use strict';
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.QuotaGuardDiagnostics = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const MAX_EVENTS = 100;
  const RATE_LIMIT_WINDOW_MS = 1000;
  const MAX_EVENTS_PER_WINDOW = 5;

  let memoryBuffer = [];
  let windowStart = 0;
  let windowCount = 0;
  let currentLevel = 'basic'; // 'off' | 'basic' | 'detailed'
  let writeQueue = Promise.resolve();

  function extensionVersion() {
    try {
      return (typeof chrome !== 'undefined' && chrome.runtime?.getManifest?.()?.version) || '1.4.0';
    } catch {
      return '1.4.0';
    }
  }

  /**
   * Sanitize an arbitrary URL to origin + path without queries, hashes, or tokens.
   * e.g. "https://video.xx.fbcdn.net/v/t39.30808-6/xyz.mp4?bytestart=0&oh=..." -> "https://video.xx.fbcdn.net/v/t39.../xyz.mp4"
   */
  function sanitizeUrl(rawUrl) {
    if (typeof rawUrl !== 'string' || !rawUrl) return null;
    try {
      const parsed = new URL(rawUrl);
      const segments = parsed.pathname.split('/').filter(Boolean);
      const safePath = segments.map(s => (s.length > 32 ? s.slice(0, 16) + '…' : s)).join('/');
      return `${parsed.protocol}//${parsed.host}/${safePath}`;
    } catch {
      // Fallback: strip query string manually if URL constructor fails on relative paths
      const base = rawUrl.split(/[?#]/)[0];
      return base.length > 80 ? base.slice(0, 77) + '…' : base;
    }
  }

  /**
   * Sanitize arbitrary details payload to safe, allowlisted fields.
   */
  function sanitizeDetails(details) {
    if (!details || typeof details !== 'object') return {};
    const safe = {};

    if (details.requested != null) safe.requested = String(details.requested).slice(0, 32);
    if (details.selected != null) safe.selected = String(details.selected).slice(0, 32);
    if (Number.isFinite(details.decodedRes)) safe.decodedRes = Number(details.decodedRes);

    if (Array.isArray(details.offered)) {
      safe.offered = details.offered.map(item => String(item).slice(0, 24)).slice(0, 10);
    }

    if (details.mediaKind) safe.mediaKind = String(details.mediaKind).slice(0, 16);
    if (Number.isSafeInteger(details.mediaBytes)) safe.mediaBytes = details.mediaBytes;

    if (details.url) safe.sanitizedUrl = sanitizeUrl(details.url);

    return safe;
  }

  /**
   * Determine whether storage.session is available and usable in this context.
   * Content scripts run on http(s): origins where session storage is restricted to trusted contexts.
   */
  function hasSessionStorage() {
    if (typeof chrome === 'undefined' || !chrome.storage?.session) return false;
    if (typeof location !== 'undefined' && location.protocol !== 'chrome-extension:' && location.protocol !== 'moz-extension:') {
      return false;
    }
    return true;
  }

  /**
   * Load current buffer from session storage if available.
   */
  async function loadBuffer() {
    if (!hasSessionStorage()) return memoryBuffer;
    try {
      const data = await chrome.storage.session.get('qg_diagnostics');
      if (Array.isArray(data.qg_diagnostics)) {
        memoryBuffer = data.qg_diagnostics.slice(-MAX_EVENTS);
      }
    } catch {
      // fallback to memory
    }
    return memoryBuffer;
  }

  /**
   * Save current buffer to session storage if available.
   */
  async function persistBuffer() {
    if (!hasSessionStorage()) return;
    try {
      await chrome.storage.session.set({ qg_diagnostics: memoryBuffer });
    } catch {
      // ignore session write failure
    }
  }

  /**
   * Set active diagnostic logging level.
   * @param {'off'|'basic'|'detailed'} level
   */
  function setLevel(level) {
    if (level === 'off' || level === 'basic' || level === 'detailed') {
      currentLevel = level;
    }
  }

  /**
   * Record a diagnostic event.
   *
   * @param {Object} event
   * @param {string} event.platform - 'facebook' | 'youtube' | 'tiktok' | 'x' | 'twitch' | 'kick'
   * @param {string} [event.surface] - 'feed' | 'reels' | 'watch' | 'shorts' | etc.
   * @param {string} event.operation - 'manifest_filter' | 'player_api' | 'autoplay_block' | etc.
   * @param {'success'|'fallback'|'unsupported'|'error'|'bypass'} event.outcome
   * @param {string} event.reasonCode - e.g. 'ALL_ABOVE_CEILING', 'NO_ADAPTIVE_AUDIO', 'MUTATION_THROTTLED'
   * @param {Object} [event.details] - Optional extra metadata
   * @param {'basic'|'detailed'} [event.level] - Event severity/detail level
   * @returns {Promise<boolean>} Whether event was recorded
   */
  function canRelayToWorker() {
    return typeof chrome !== 'undefined' &&
           typeof chrome.runtime !== 'undefined' &&
           typeof chrome.runtime.sendMessage === 'function' &&
           typeof window !== 'undefined' &&
           !hasSessionStorage();
  }

  async function recordEvent(event) {
    if (currentLevel === 'off') return false;
    const reqLevel = event.level || 'basic';
    if (currentLevel === 'basic' && reqLevel === 'detailed') return false;

    // Rate-limiting check
    const now = Date.now();
    if (now - windowStart > RATE_LIMIT_WINDOW_MS) {
      windowStart = now;
      windowCount = 0;
    }
    if (++windowCount > MAX_EVENTS_PER_WINDOW) {
      return false; // throttled
    }

    // Content scripts cannot access TRUSTED_CONTEXTS_ONLY session storage; relay to background worker.
    if (canRelayToWorker()) {
      try {
        const res = await chrome.runtime.sendMessage({ type: 'qg-diag-record', event });
        if (res?.ok) return true;
      } catch {
        // Fall through to local memory buffer if worker is unavailable.
      }
    }

    const entry = Object.freeze({
      id: `evt_${now}_${Math.random().toString(36).slice(2, 7)}`,
      timestamp: now,
      platform: String(event.platform || 'unknown').slice(0, 24),
      surface: String(event.surface || 'default').slice(0, 24),
      operation: String(event.operation || 'generic').slice(0, 32),
      outcome: ['success', 'fallback', 'unsupported', 'error', 'bypass'].includes(event.outcome)
        ? event.outcome
        : 'bypass',
      reasonCode: String(event.reasonCode || 'UNSPECIFIED').slice(0, 48),
      details: sanitizeDetails(event.details),
      version: extensionVersion()
    });

    writeQueue = writeQueue.catch(() => {}).then(async () => {
      await loadBuffer();
      memoryBuffer.push(entry);
      if (memoryBuffer.length > MAX_EVENTS) {
        memoryBuffer = memoryBuffer.slice(-MAX_EVENTS);
      }
      await persistBuffer();
    });
    await writeQueue;
    return true;
  }

  /**
   * Get recorded events matching optional filter criteria.
   */
  async function getEvents(filter = {}) {
    await loadBuffer();
    let results = memoryBuffer;

    if (filter.platform) {
      results = results.filter(e => e.platform === filter.platform);
    }
    if (filter.surface) {
      results = results.filter(e => e.surface === filter.surface);
    }
    if (filter.outcome) {
      results = results.filter(e => e.outcome === filter.outcome);
    }

    const limit = Number.isSafeInteger(filter.limit) && filter.limit > 0 ? filter.limit : MAX_EVENTS;
    return results.slice(-limit);
  }

  /**
   * Clear all stored diagnostics.
   */
  async function clear() {
    memoryBuffer = [];
    if (hasSessionStorage()) {
      try {
        await chrome.storage.session.remove('qg_diagnostics');
      } catch {
        // ignore
      }
    }
  }

  /**
   * Export all diagnostics as a sanitized JSON string for user clipboard / reporting.
   */
  async function exportRedactedJSON() {
    const events = await getEvents();
    return JSON.stringify({
      generator: 'QuotaGuard Diagnostic Engine',
      version: extensionVersion(),
      exportedAt: new Date().toISOString(),
      eventCount: events.length,
      events
    }, null, 2);
  }

  return {
    sanitizeUrl,
    sanitizeDetails,
    setLevel,
    recordEvent,
    getEvents,
    clear,
    exportRedactedJSON
  };
});
