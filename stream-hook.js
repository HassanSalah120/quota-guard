/* Intercept HLS master playlists, MPEG-DASH manifests, and GraphQL payloads in page-world.
 * Restricts advertised variants to the user-chosen resolution before the player downloads chunks.
 * Spoofs connection speed to 3G/saveData to force Facebook's native ABR engine to low bitrate.
 * Hooks DOMParser, JSON.parse, Fetch (text, json, arrayBuffer, ReadableStream), and XMLHttpRequest.
 * Does not touch cookies, user credentials, account APIs, or video segments.
 */
(() => {
  'use strict';
  if (window.__qgStreamHook) return;
  window.__qgStreamHook = true;

  function quality() {
    const node = document.documentElement;
    if (!node || node.getAttribute('data-qg-enabled') !== 'yes') return 'auto';
    return node.getAttribute('data-qg-quality') || '360';
  }

  // --- Network Connection Spoofing (Only for Facebook where native ABR requires downlink hints) ---
  // Avoid touching navigator.connection on TikTok/YouTube/X where SDKs (like Slardar) bind to native slots.
  try {
    const host = location.hostname.toLowerCase();
    if (host.includes('facebook.com') && navigator.connection) {
      const origConn = navigator.connection;
      const getQualityDownlink = () => {
        const q = quality();
        if (q === '240' || q === 'audio') return 0.35;
        if (q === '360') return 0.75;
        if (q === '480') return 1.4;
        return origConn.downlink;
      };
      Object.defineProperty(navigator, 'connection', {
        configurable: true,
        enumerable: true,
        get() {
          const q = quality();
          if (q === 'auto') return origConn;
          return new Proxy(origConn, {
            get(target, prop) {
              if (prop === 'downlink') return getQualityDownlink();
              if (prop === 'effectiveType') return (q === '240' || q === 'audio') ? '2g' : '3g';
              if (prop === 'rtt') return (q === '240' || q === 'audio') ? 600 : 350;
              if (prop === 'saveData') return true;
              const val = Reflect.get(target, prop, target);
              return typeof val === 'function' ? val.bind(target) : val;
            },
            set(target, prop, value) {
              try { target[prop] = value; } catch (_) {}
              return true;
            }
          });
        }
      });
    }
  } catch (_) {}

  // Leave YouTube's initial player object and media playback methods intact.

  function classifyUrl(raw) {
    try {
      const url = new URL(String(raw), location.href);
      const host = url.hostname.toLowerCase();
      const href = url.href.toLowerCase();

      // HLS Master Playlists (X / Twitter, TikTok Live, Kick IVS, and video CDNs)
      if (/\.m3u8(?:$|[?#])/i.test(url.href)) {
        return 'hls';
      }

      // MPEG-DASH Manifests & GraphQL / Video delivery (Facebook / general DASH)
      if (/\.mpd(?:$|[?#])/i.test(url.href) || href.includes('/dash/') ||
          (host.endsWith('facebook.com') && (href.includes('graphql') || href.includes('/ajax/') || href.includes('/video') || href.includes('video_')))) {
        return 'dash';
      }

      // X (Twitter) GraphQL & video endpoints serving progressive MP4 variants
      if ((host.endsWith('x.com') || host.endsWith('twitter.com')) &&
          (href.includes('/graphql/') || href.includes('/i/api/') || href.includes('/1.1/videos/'))) {
        return 'x';
      }

      // TikTok video API endpoints, feed items, and profile lists
      if ((host.endsWith('tiktok.com') || host.endsWith('tiktokv.com')) &&
          (href.includes('item_list') || href.includes('item/detail') || href.includes('/feed/') ||
           href.includes('recommend') || href.includes('/post/') || href.includes('/user/') ||
           href.includes('/explore/') || href.includes('/related/') || href.includes('/share/') ||
           href.includes('/aweme/'))) {
        return 'tiktok';
      }

      // YouTube InnerTube player API endpoints
      if ((host.endsWith('youtube.com') || host === 'youtu.be') &&
          (href.includes('/youtubei/v1/player') || href.includes('/player?') || href.includes('get_video_info'))) {
        return 'youtube';
      }

      return null;
    } catch (_) { return null; }
  }

  let lastNotifiedCap = null;
  function notifyCapApplied(type, selectedQuality) {
    const key = `${type}:${selectedQuality}`;
    if (lastNotifiedCap === key) return;
    lastNotifiedCap = key;
    // Dispatch asynchronously outside the current execution stack to prevent call-stack recursion
    setTimeout(() => {
      try {
        document.dispatchEvent(new CustomEvent('qg-cap-applied', {
          detail: { type, quality: selectedQuality, time: Date.now() }
        }));
      } catch (_) {}
    }, 0);
  }

  function adapt(text, type) {
    const q = quality();
    if (q === 'auto' || typeof text !== 'string') return text;

    try {
      // HLS stream cap
      if ((type === 'hls' || text.startsWith('#EXTM3U')) && window.QuotaGuardHls) {
        const result = window.QuotaGuardHls.limit(text, q);
        if (result.changed && result.selected) {
          const status = `${result.selected}p HLS cap applied`;
          if (document.documentElement?.getAttribute('data-qg-quality-applied') !== status) {
            document.documentElement?.setAttribute('data-qg-quality-applied', status);
            notifyCapApplied('hls', result.selected);
          }
        }
        return result.text;
      }

      // DASH stream cap & GraphQL HD progressive MP4 suppression
      if ((type === 'dash' || text.includes('<MPD') || text.includes('dash_manifest') || text.includes('playable_url')) && window.QuotaGuardDash) {
        const result = window.QuotaGuardDash.limitDash(text, q);
        let adapted = result.text;
        let applied = false;

        if (result.changed && result.selected) {
          applied = true;
          const status = result.selected === 'audio'
            ? 'Radio mode (sound only) applied'
            : (result.audioFallback
                ? `${result.selected}p stream active (Audio-only unavailable, lowest video retained)`
                : (result.fallbackLowest
                    ? `${result.selected}p stream active (Lowest on server)`
                    : `${result.selected}p DASH cap applied`));
          if (document.documentElement?.getAttribute('data-qg-quality-applied') !== status) {
            document.documentElement?.setAttribute('data-qg-quality-applied', status);
            notifyCapApplied('dash', result.selected);
          }
        }

        // Safely redirect high-definition progressive MP4 fields to SD (playable_url) when available.
        // Scoped to each individual video object so unrelated video payloads are never cross-contaminated.
        // Never blindly null fields if no SD alternative exists, preserving schema validity and avoiding unplayable errors.
        if (adapted.includes('playable_url_quality_hd') || adapted.includes('browser_native_hd_url') || adapted.includes('hd_src')) {
          let hdRedirected = false;
          function walkVideo(obj) {
            if (!obj || typeof obj !== 'object') return;
            if (Array.isArray(obj)) {
              for (let i = 0; i < obj.length; i++) walkVideo(obj[i]);
              return;
            }
            if (typeof obj.playable_url === 'string' && obj.playable_url) {
              const sdUrl = obj.playable_url;
              if (typeof obj.playable_url_quality_hd === 'string' && obj.playable_url_quality_hd !== sdUrl) {
                obj.playable_url_quality_hd = sdUrl;
                hdRedirected = true;
              }
              if (typeof obj.browser_native_hd_url === 'string' && obj.browser_native_hd_url !== sdUrl) {
                obj.browser_native_hd_url = sdUrl;
                hdRedirected = true;
              }
              if (typeof obj.hd_src === 'string' && obj.hd_src !== sdUrl) {
                obj.hd_src = sdUrl;
                hdRedirected = true;
              }
              if (typeof obj.hd_src_no_ratelimit === 'string' && obj.hd_src_no_ratelimit !== sdUrl) {
                obj.hd_src_no_ratelimit = sdUrl;
                hdRedirected = true;
              }
            }
            for (const k of Object.keys(obj)) {
              if (typeof obj[k] === 'object' && obj[k] !== null) walkVideo(obj[k]);
            }
          }
          try {
            const data = JSON.parse(adapted);
            walkVideo(data);
            if (hdRedirected) adapted = JSON.stringify(data);
          } catch (_) {
            // Facebook GraphQL responses can stream as newline-delimited JSON objects.
            if (adapted.includes('\n')) {
              const lines = adapted.split(/\r?\n/);
              let lineChanged = false;
              const outLines = lines.map(line => {
                if (!line.trim() || (!line.includes('playable_url_quality_hd') && !line.includes('browser_native_hd_url') && !line.includes('hd_src'))) return line;
                try {
                  const obj = JSON.parse(line);
                  const before = hdRedirected;
                  hdRedirected = false;
                  walkVideo(obj);
                  if (hdRedirected) { lineChanged = true; return JSON.stringify(obj); }
                  hdRedirected = before;
                } catch (_) {}
                return line;
              });
              if (lineChanged) {
                hdRedirected = true;
                adapted = outLines.join('\n');
              }
            }
          }
          if (hdRedirected && !applied && document.documentElement?.getAttribute('data-qg-quality-applied') !== 'SD stream applied') {
            document.documentElement?.setAttribute('data-qg-quality-applied', 'SD stream applied');
            notifyCapApplied('mp4_sd', 'SD');
          }
        }

        return adapted;
      }

      // X (Twitter) GraphQL progressive MP4 variant pruning
      if ((type === 'x' || (isXHost && text.includes('variants') && text.includes('video/mp4'))) && window.QuotaGuardX) {
        const result = window.QuotaGuardX.limitXVariants(text, q);
        if (result.changed && result.selected) {
          const status = `${result.selected}p X cap applied`;
          if (document.documentElement?.getAttribute('data-qg-quality-applied') !== status) {
            document.documentElement?.setAttribute('data-qg-quality-applied', status);
            notifyCapApplied('x_mp4', result.selected);
          }
        }
        return result.text;
      }

      // TikTok video payload reduction (prunes high-bitrate XGPlayer representations)
      if ((type === 'tiktok' || text.includes('bitrateInfo') || text.includes('bit_rate')) && window.QuotaGuardTikTok) {
        const result = window.QuotaGuardTikTok.limitTikTok(text, q);
        if (result.changed && result.selected) {
          const status = `${result.selected}p TikTok cap applied`;
          if (document.documentElement?.getAttribute('data-qg-quality-applied') !== status) {
            document.documentElement?.setAttribute('data-qg-quality-applied', status);
            notifyCapApplied('tiktok', result.selected);
          }
        }
        return result.text;
      }

      // YouTube video payload reduction (prunes high-resolution formats from streamingData or enables Radio Mode)
      if ((type === 'youtube' || text.includes('streamingData')) && window.QuotaGuardYouTube) {
        const result = window.QuotaGuardYouTube.limitYouTubeStreamingData(text, q);
        if (result.changed && result.selected) {
          const status = result.selected === 'audio'
            ? 'Radio mode (sound only) applied'
            : (result.audioFallback
                ? `${result.selected}p stream active (Audio-only unavailable, lowest video retained)`
                : (result.fallbackLowest
                    ? `${result.selected}p YouTube stream active (Lowest on server)`
                    : `${result.selected}p YouTube cap applied`));
          if (document.documentElement?.getAttribute('data-qg-quality-applied') !== status) {
            document.documentElement?.setAttribute('data-qg-quality-applied', status);
            notifyCapApplied('youtube', result.selected);
          }
        }
        return result.text;
      }

      return text;
    } catch (_) {
      // Fail-open guarantee: never interrupt playback on parsing errors
      return text;
    }
  }

  // --- DOMParser Hook (Catches XML DASH manifests parsed by players regardless of transport) ---
  if (typeof DOMParser !== 'undefined' && DOMParser.prototype?.parseFromString) {
    const originalParseFromString = DOMParser.prototype.parseFromString;
    DOMParser.prototype.parseFromString = function(str, mime) {
      if (typeof str === 'string' && quality() !== 'auto' &&
          (str.includes('<MPD') || str.includes('dash_manifest'))) {
        str = adapt(str, 'dash');
      }
      return originalParseFromString.call(this, str, mime);
    };
  }

  // --- JSON.parse Hook (Catches SSR payloads and initial Relay cache) ---
  const originalJsonParse = JSON.parse;
  let isParsingJson = false;
  const currentHost = location.hostname.toLowerCase();
  const isFbHost = currentHost.includes('facebook.com');
  const isXHost = currentHost === 'x.com' || currentHost.endsWith('.x.com') || currentHost === 'twitter.com' || currentHost.endsWith('.twitter.com');
  const isTtHost = currentHost.includes('tiktok.com') || currentHost.includes('tiktokv.com');
  const isYtHost = currentHost.includes('youtube.com') || currentHost.endsWith('youtu.be');
  const isKickHost = currentHost === 'kick.com' || currentHost.endsWith('.kick.com');
  const isTwitchHost = currentHost === 'twitch.tv' || currentHost.endsWith('.twitch.tv');

  // Kick uses Amazon IVS's same-origin Web Worker for all .m3u8 playlist fetching.
  // Wrap only the IVS worker on Kick so HLS ceilings enforce from the first segment.
  if (isKickHost && typeof Worker === 'function' && typeof Blob === 'function' && window.QuotaGuardHls) {
    const OrigWorker = window.Worker;
    const workerChannel = typeof BroadcastChannel === 'function' ? new BroadcastChannel('qg-worker-ctrl') : null;
    if (workerChannel) {
      workerChannel.onmessage = (ev) => {
        if (ev?.data?.qgCapApplied && ev.data.quality) {
          const status = ev.data.quality === 'audio'
            ? 'Radio mode (sound only) applied'
            : `${ev.data.quality}p HLS cap applied`;
          if (document.documentElement?.getAttribute('data-qg-quality-applied') !== status) {
            document.documentElement?.setAttribute('data-qg-quality-applied', status);
            notifyCapApplied('hls', ev.data.quality);
          }
        }
      };
    }
    const pushWorkerState = () => {
      if (!workerChannel) return;
      try {
        workerChannel.postMessage({ qgConfig: true, quality: quality() });
      } catch (_) {}
    };
    if (typeof MutationObserver === 'function' && document.documentElement) {
      new MutationObserver(pushWorkerState).observe(document.documentElement, {
        attributes: true,
        attributeFilter: ['data-qg-enabled', 'data-qg-quality']
      });
    }
    const buildWorkerCode = (absUrl, initialQuality) => {
      const hlsCode = `const QuotaGuardHls = (() => {
        const parseVariants = ${window.QuotaGuardHls.parseVariants.toString()};
        const limit = ${window.QuotaGuardHls.limit.toString()};
        return { parseVariants, limit };
      })();`;
      return `${hlsCode}
        const __qgBase = ${JSON.stringify(absUrl)};
        let __qgQuality = ${JSON.stringify(initialQuality)};
        const __qgChan = typeof BroadcastChannel === 'function' ? new BroadcastChannel('qg-worker-ctrl') : null;
        if (__qgChan) {
          __qgChan.onmessage = (ev) => {
            if (ev && ev.data && ev.data.qgConfig) __qgQuality = ev.data.quality || 'auto';
          };
        }
        const __qgAbs = (u) => {
          if (typeof u !== 'string') return u;
          if (/^(https?:|blob:|data:)/i.test(u)) return u;
          try { return new URL(u, __qgBase).href; } catch (_) { return u; }
        };
        const __qgLimit = (text) => {
          if (__qgQuality === 'auto' || typeof text !== 'string' || !text.startsWith('#EXTM3U') || !text.includes('#EXT-X-STREAM-INF:')) return text;
          try {
            const res = QuotaGuardHls.limit(text, __qgQuality);
            if (res.changed && res.selected && __qgChan) {
              try { __qgChan.postMessage({ qgCapApplied: true, quality: res.selected }); } catch (_) {}
            }
            return res.text;
          } catch (_) { return text; }
        };
        const __qgOrigFetch = self.fetch;
        if (typeof __qgOrigFetch === 'function') {
          self.fetch = async function(input, init) {
            const rawUrl = typeof input === 'string' ? input : (input && input.url);
            const absUrl = __qgAbs(rawUrl);
            if (absUrl !== rawUrl && typeof input === 'string') input = absUrl;
            const res = await __qgOrigFetch.call(this, input, init);
            if (res.ok && /\\.m3u8(?:$|[?#])/i.test(String(absUrl)) && __qgQuality !== 'auto') {
              const text = await res.text();
              const adapted = __qgLimit(text);
              const headers = new Headers(res.headers);
              headers.delete('content-length');
              headers.delete('content-encoding');
              return new Response(adapted, { status: res.status, statusText: res.statusText, headers });
            }
            return res;
          };
        }
        const __QgOrigXHR = self.XMLHttpRequest;
        if (__QgOrigXHR) {
          const __qgOrigOpen = __QgOrigXHR.prototype.open;
          __QgOrigXHR.prototype.open = function(method, url, ...rest) {
            const abs = __qgAbs(String(url));
            this.__qgIsM3u8 = /\\.m3u8(?:$|[?#])/i.test(abs);
            this.__qgAdaptedText = null;
            this.__qgAdaptedBuf = null;
            return __qgOrigOpen.call(this, method, abs, ...rest);
          };
          for (const prop of ['responseText', 'response']) {
            const desc = Object.getOwnPropertyDescriptor(__QgOrigXHR.prototype, prop);
            if (!desc || !desc.get || !desc.configurable) continue;
            Object.defineProperty(__QgOrigXHR.prototype, prop, {
              configurable: true,
              enumerable: desc.enumerable,
              get() {
                const val = desc.get.call(this);
                if (this.__qgIsM3u8 && __qgQuality !== 'auto' && this.readyState === 4) {
                  if (prop === 'responseText' || typeof val === 'string') {
                    if (this.__qgAdaptedText === null) this.__qgAdaptedText = __qgLimit(val);
                    return this.__qgAdaptedText;
                  }
                  if (prop === 'response' && val instanceof ArrayBuffer) {
                    if (this.__qgAdaptedBuf === null) {
                      const mod = __qgLimit(new TextDecoder().decode(val));
                      this.__qgAdaptedBuf = new TextEncoder().encode(mod).buffer;
                    }
                    return this.__qgAdaptedBuf;
                  }
                }
                return val;
              }
            });
          }
        }
        importScripts(${JSON.stringify(absUrl)});
      `;
    };
    window.Worker = function(scriptUrl, opts) {
      const str = String(scriptUrl);
      if (/amazon-ivs|wasmworker/i.test(str) && opts?.type !== 'module') {
        try {
          const abs = new URL(str, location.href).href;
          const code = buildWorkerCode(abs, quality());
          const blobUrl = URL.createObjectURL(new Blob([code], { type: 'text/javascript' }));
          return new OrigWorker(blobUrl, opts);
        } catch (_) {}
      }
      return new OrigWorker(scriptUrl, opts);
    };
    window.Worker.prototype = OrigWorker.prototype;
  }

  JSON.parse = function (text, reviver) {
    if (isParsingJson || typeof text !== 'string' || quality() === 'auto' || text.length < 50 || text.length > 5 * 1024 * 1024) {
      return originalJsonParse.call(this, text, reviver);
    }
    const firstChar = text.trimStart()[0];
    if (firstChar !== '{' && firstChar !== '[') {
      return originalJsonParse.call(this, text, reviver);
    }
    isParsingJson = true;
    try {
      if (isFbHost && (text.includes('dash_manifest') || text.includes('playable_url') || text.includes('<MPD'))) {
        text = adapt(text, 'dash');
      } else if (isXHost && text.includes('variants') && text.includes('video/mp4')) {
        text = adapt(text, 'x');
      } else if (isTtHost && (text.includes('bitrateInfo') || text.includes('bit_rate'))) {
        text = adapt(text, 'tiktok');
      } else if (isYtHost && text.includes('streamingData')) {
        text = adapt(text, 'youtube');
      }
    } catch (_) {}
    finally {
      isParsingJson = false;
    }
    return originalJsonParse.call(this, text, reviver);
  };

  // Buffer only finite manifest/API responses, never video segments. Adapt once,
  // after all chunks arrive; JSON and XML tokens can cross arbitrary boundaries.
  // Oversize responses pass through byte-for-byte to bound memory use.
  function adaptedStream(body, type) {
    const chunks = [];
    let length = 0;
    let passthrough = false;
    return body.pipeThrough(new TransformStream({
      transform(chunk, controller) {
        if (passthrough) { controller.enqueue(chunk); return; }
        chunks.push(chunk);
        length += chunk.byteLength;
        if (length > 8 * 1024 * 1024) {
          passthrough = true;
          for (const saved of chunks) controller.enqueue(saved);
          chunks.length = 0;
        }
      },
      flush(controller) {
        if (passthrough || !length) return;
        const bytes = new Uint8Array(length);
        let offset = 0;
        for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
        const text = new TextDecoder().decode(bytes);
        const result = adapt(text, type);
        controller.enqueue(result === text ? bytes : new TextEncoder().encode(result));
      }
    }));
  }

  function withResponseMetadata(response, original) {
    return new Proxy(response, {
      get(target, prop) {
        if (prop === 'url' || prop === 'redirected' || prop === 'type') return original[prop];
        if (prop === 'clone') return () => withResponseMetadata(target.clone(), original);
        const value = Reflect.get(target, prop, target);
        return typeof value === 'function' ? value.bind(target) : value;
      }
    });
  }

  // --- Fetch Hook ---
  const nativeFetch = window.fetch;
  window.fetch = function (...args) {
    const rawUrl = typeof args[0] === 'string'
      ? args[0]
      : (args[0] instanceof URL ? args[0].href : args[0]?.url);

    const streamType = classifyUrl(rawUrl);
    // On Twitch, QualityCoordinator manages the native rendition menu without stripping choices mid-session.
    if (!streamType || isTwitchHost || quality() === 'auto') return Reflect.apply(nativeFetch, window, args);

    return Reflect.apply(nativeFetch, window, args).then(response => {
      if (!response.ok || !response.body || typeof TransformStream === 'undefined') return response;
      const headers = new Headers(response.headers);
      headers.delete('content-length');
      headers.delete('content-encoding');
      const adapted = new Response(adaptedStream(response.body, streamType), {
        status: response.status, statusText: response.statusText, headers
      });
      return withResponseMetadata(adapted, response);
    });
  };

  // --- XMLHttpRequest Hook ---
  const XHR = window.XMLHttpRequest;
  if (!XHR) return;
  const originalOpen = XHR.prototype.open;
  XHR.prototype.open = function(method, url, ...args) {
    this.__qgStreamType = isTwitchHost ? null : classifyUrl(url);
    this.__qgAdaptedResponse = null;
    this.__qgAdaptedText = null;
    this.__qgAdaptedJson = null;
    return Reflect.apply(originalOpen, this, [method, url, ...args]);
  };

  for (const prop of ['responseText', 'response']) {
    const descriptor = Object.getOwnPropertyDescriptor(XHR.prototype, prop);
    if (!descriptor?.get || !descriptor.configurable) continue;
    Object.defineProperty(XHR.prototype, prop, {
      configurable: true,
      enumerable: descriptor.enumerable,
      get() {
        const value = descriptor.get.call(this);
        if (this.__qgStreamType && quality() !== 'auto' && this.readyState === 4) {
          if (prop === 'responseText' || typeof value === 'string') {
            if (this.__qgAdaptedText === null) {
              this.__qgAdaptedText = adapt(value, this.__qgStreamType);
            }
            return this.__qgAdaptedText;
          }
          if (prop === 'response' && value instanceof ArrayBuffer) {
            if (this.__qgAdaptedResponse === null) {
              const decoded = new TextDecoder().decode(value);
              const modified = adapt(decoded, this.__qgStreamType);
              this.__qgAdaptedResponse = new TextEncoder().encode(modified).buffer;
            }
            return this.__qgAdaptedResponse;
          }
          if (prop === 'response' && this.responseType === 'json' && typeof value === 'object' && value !== null) {
            if (this.__qgAdaptedJson === null) {
              const modified = adapt(JSON.stringify(value), this.__qgStreamType);
              try { this.__qgAdaptedJson = originalJsonParse(modified); }
              catch (_) { this.__qgAdaptedJson = value; }
            }
            return this.__qgAdaptedJson;
          }
        }
        return value;
      }
    });
  }
})();
