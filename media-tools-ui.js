/* Shared Media Tools controller used inside popup (#view-tools) and sidepanel.html. */
(() => {
  'use strict';
  globalThis.QuotaGuardMediaToolsUI = function (options = {}) {
    const $ = id => document.getElementById(id);
    if (!$('audio') || !$('volume') || !$('eq')) return null;

    let tabId = null;
    let preferences = QuotaGuardMedia.normalize();
    let active = false;
    let ready = false;
    let busy = false;
    let actionBusy = false;
    let preset = 'flat';
    const nativeQualityUI = globalThis.QuotaGuardCoreQualityUI ? QuotaGuardCoreQualityUI() : null;
    let volumeTimer = 0;
    let volumeQueue = Promise.resolve();
    let volumePending = 0;

    const fail = error => {
      if ($('error')) {
        $('error').hidden = false;
        $('error').textContent = error?.message || String(error);
      }
    };

    const eq = [60, 250, 1000, 4000, 12000].map((frequency, index) => {
      const wrapper = document.createElement('div');
      wrapper.className = 'eq-band';
      const label = document.createElement('label');
      label.textContent = frequency < 1000 ? `${frequency}Hz` : `${frequency / 1000}k`;
      const input = document.createElement('input');
      input.id = `eq-${index}`;
      label.htmlFor = input.id;
      input.type = 'range';
      input.min = -12;
      input.max = 12;
      input.step = 1;
      const output = document.createElement('output');
      output.htmlFor = input.id;
      input.oninput = () => {
        const val = Number(input.value);
        output.textContent = `${val > 0 ? '+' : ''}${val}`;
      };
      input.onchange = () => run(async () => {
        preset = 'custom';
        await save();
      })();
      wrapper.append(output, input, label);
      $('eq').append(wrapper);
      return { input, output };
    });

    async function send(message, target = tabId) {
      const result = await chrome.runtime.sendMessage({ ...message, tabId: target });
      if (!result?.ok) throw new Error(result?.error || 'No response from the audio processor.');
      return result;
    }

    async function command(action, extra = {}) {
      const result = await chrome.tabs.sendMessage(tabId, { type: 'qg-tools-command', action, ...extra });
      if (!result?.ok) throw new Error(result?.error || 'Refresh the website to connect.');
      return result;
    }

    function controls() {
      $('audio').disabled = (!ready && !active) || actionBusy;
      for (const id of ['preset', 'volume', 'volume-number', 'volume-normal', 'compressor', 'bypass', 'audio-reset', 'auto-sync']) {
        if ($(id)) $(id).disabled = !ready || actionBusy;
      }
      document.querySelectorAll('[data-preset-pill]').forEach(btn => {
        btn.disabled = !ready || actionBusy;
      });
      eq.forEach(({ input }) => { input.disabled = !ready || actionBusy; });
    }

    function run(fn) {
      return async () => {
        if (actionBusy || (!ready && !active)) return;
        actionBusy = true;
        controls();
        if ($('error')) $('error').hidden = true;
        try {
          await fn();
        } catch (error) {
          fail(error);
        } finally {
          actionBusy = false;
          controls();
          await refresh();
        }
      };
    }

    function syncVolumeVisual(val) {
      const slider = $('volume');
      if (slider) slider.style.setProperty('--val', `${Math.min(100, Math.max(0, (Number(val) / 200) * 100))}%`);
    }

    function draw() {
      $('volume').value = preferences.volume;
      syncVolumeVisual(preferences.volume);
      $('volume-value').textContent = `${preferences.volume}%`;
      $('volume-number').value = preferences.volume;
      $('preset').value = preset;
      document.querySelectorAll('[data-preset-pill]').forEach(btn => {
        btn.setAttribute('aria-pressed', String(btn.dataset.presetPill === preset));
      });
      for (const key of ['compressor', 'bypass']) $(key).checked = preferences[key];
      if ($('auto-sync')) $('auto-sync').checked = !!preferences.autoSync;
      eq.forEach(({ input, output }, index) => {
        input.value = preferences.eq[index];
        output.textContent = `${preferences.eq[index] > 0 ? '+' : ''}${preferences.eq[index]}`;
      });
      updateAudio();
    }

    function updateAudio() {
      $('audio').textContent = active ? 'Stop audio processing' : 'Enable audio processing';
      $('audio').dataset.active = String(active);
      $('audio-badge').textContent = active ? (preferences.bypass ? 'Bypassed' : 'Active') : 'Off';
      $('audio-badge').dataset.active = String(active && !preferences.bypass);
      $('audio-state').textContent = !active
        ? 'Audio is unchanged. Enable processing to hear your saved settings.'
        : (preferences.bypass
            ? 'Original tab audio · Effects bypassed.'
            : `Processing this tab · ${preferences.volume}% volume${preferences.compressor ? ' · Compression on' : ''}`);
      options.onAudioState?.(active, preferences);
    }

    async function save() {
      const target = tabId;
      preferences = QuotaGuardMedia.normalize({
        ...preferences,
        volume: Number($('volume').value),
        eq: eq.map(({ input }) => Number(input.value)),
        compressor: $('compressor').checked,
        bypass: $('bypass').checked,
        autoSync: $('auto-sync') ? $('auto-sync').checked : preferences.autoSync
      });
      await send({ type: 'qg-tools-save', preferences }, target);
      if (active) await send({ type: 'qg-audio', action: 'configure', preferences }, target);
      await command('configure', { preferences }).catch(() => {});
      draw();
    }

    function queueVolume() {
      if (!ready || actionBusy) return;
      const target = tabId;
      const next = QuotaGuardMedia.normalize({ ...preferences, volume: Number($('volume').value) });
      preferences = next;
      preset = 'custom';
      $('preset').value = preset;
      document.querySelectorAll('[data-preset-pill]').forEach(btn => {
        btn.setAttribute('aria-pressed', 'false');
      });
      volumePending++;
      volumeQueue = volumeQueue.catch(() => {}).then(async () => {
        const status = await send({ type: 'qg-audio', action: 'status' }, target);
        if (status.active) await send({ type: 'qg-audio', action: 'configure', preferences: next }, target);
        await send({ type: 'qg-tools-save', preferences: next }, target);
        if (tabId === target) {
          active = status.active;
          updateAudio();
        }
      }).catch(fail).finally(() => { volumePending--; });
    }

    $('volume').oninput = () => {
      $('volume-value').textContent = `${$('volume').value}%`;
      $('volume-number').value = $('volume').value;
      syncVolumeVisual($('volume').value);
      clearTimeout(volumeTimer);
      volumeTimer = setTimeout(queueVolume, 60);
    };
    $('volume').onchange = () => { clearTimeout(volumeTimer); queueVolume(); };
    $('volume-number').onchange = () => {
      const value = Number($('volume-number').value);
      if (!$('volume-number').value || !Number.isFinite(value) || value < 0 || value > 200) {
        $('volume-number').value = preferences.volume;
        return;
      }
      $('volume').value = String(value);
      $('volume-value').textContent = `${$('volume').value}%`;
      syncVolumeVisual(value);
      clearTimeout(volumeTimer);
      queueVolume();
    };
    $('volume-normal').onclick = () => {
      $('volume').value = '100';
      $('volume-number').value = '100';
      $('volume-value').textContent = '100%';
      syncVolumeVisual(100);
      clearTimeout(volumeTimer);
      queueVolume();
    };

    for (const id of ['compressor', 'bypass']) {
      $(id).onchange = run(async () => {
        preset = 'custom';
        await volumeQueue;
        await save();
      });
    }
    if ($('auto-sync')) {
      $('auto-sync').onchange = run(async () => {
        await volumeQueue;
        await save();
      });
    }

    const applyPreset = name => run(async () => {
      preset = name;
      const p = QuotaGuardMedia.audioPreset(preset);
      if (!p) return;
      preferences = QuotaGuardMedia.normalize({ ...preferences, ...p });
      draw();
      await save();
    });

    $('preset').onchange = () => applyPreset($('preset').value)();
    document.querySelectorAll('[data-preset-pill]').forEach(btn => {
      btn.onclick = () => applyPreset(btn.dataset.presetPill)();
    });

    $('audio-reset').onclick = applyPreset('flat');
    $('audio').onclick = run(async () => {
      const result = await send({ type: 'qg-audio', action: active ? 'stop' : 'start', preferences });
      active = result.active;
      updateAudio();
    });
    $('player').onchange = run(() => command('select', { id: $('player').value }));
    $('speed').onchange = run(() => command('speed', { value: Number($('speed').value) }));
    $('normal-speed').onclick = run(() => command('speed', { value: 1 }));
    document.querySelectorAll('[data-speed-pill]').forEach(btn => {
      btn.onclick = run(() => command('speed', { value: Number(btn.dataset.speedPill) }));
    });
    document.querySelectorAll('[data-action]').forEach(button => {
      button.onclick = run(async () => {
        await command(button.dataset.action, { value: Number(button.dataset.value) });
        if (button.dataset.action === 'pip') {
          $('playback-note').textContent = 'Click the Picture-in-Picture button now shown on the website.';
        }
      });
    });

    const time = value => `${Math.floor(value / 60)}:${String(Math.floor(value % 60)).padStart(2, '0')}`;

    async function refresh() {
      if (busy || actionBusy || volumePending || document.activeElement === $('volume')) return;
      busy = true;
      try {
        const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
        let site = null;
        if (tab?.url) {
          try { site = QuotaGuard.siteForHost(new URL(tab.url).hostname); } catch (_) {}
        }
        const prevTabId = tabId;
        if (tab?.id) {
          const audioStatus = await send({ type: 'qg-audio', action: 'status' }, tab.id).catch(() => ({ active: false }));
          tabId = tab.id;
          active = !!audioStatus.active;
        } else {
          active = false;
        }
        if (!tab?.id || !site) throw new Error('Open Facebook, X, TikTok, YouTube, Twitch or Kick to use these tools.');
        const changed = prevTabId !== tab.id;
        let result;
        try {
          result = await chrome.tabs.sendMessage(tab.id, { type: 'qg-tools-status' });
        } catch (_) {
          try {
            await send({ type: 'qg-tools-connect' }, tab.id);
            result = await chrome.tabs.sendMessage(tab.id, { type: 'qg-tools-status' });
          } catch (_) {
            throw new Error('Refresh this website tab, then reopen Media tools. If it still fails, reload QuotaGuard in the extensions page.');
          }
        }
        if (!result?.ok) throw new Error(result?.error || 'Refresh the website to connect.');
        if (nativeQualityUI) await nativeQualityUI.update(result);
        ready = true;
        if ($('error')) $('error').hidden = true;

        if (changed) {
          const stored = await chrome.storage.local.get('mediaTools');
          preferences = QuotaGuardMedia.normalize(stored.mediaTools?.[result.site]);
          preset = ['flat', 'speech', 'night'].find(name =>
            JSON.stringify(QuotaGuardMedia.normalize({ ...QuotaGuardMedia.audioPreset(name), autoSync: preferences.autoSync })) === JSON.stringify(preferences)
          ) || 'custom';
          draw();
        }
        $('status').textContent = `${QuotaGuard.MEDIA_SITE_NAMES[result.site]} · ${result.videos.length} video${result.videos.length === 1 ? '' : 's'} found`;
        if ($('platform-note')) $('platform-note').hidden = !['twitch', 'kick'].includes(result.site);

        if (document.activeElement !== $('player')) {
          $('player').replaceChildren(...[{ id: 'auto', label: 'Automatic · Playing visible video' }, ...result.videos].map(item => {
            const option = document.createElement('option');
            option.value = item.id;
            option.textContent = item.label;
            return option;
          }));
          $('player').value = result.selection || 'auto';
        }
        const selected = result.videos.find(item => item.id === result.selected);
        if ($('selected-player')) $('selected-player').textContent = selected?.label || 'No video selected.';

        const playback = result.playback;
        const details = playback?.diagnostics;
        const isAutoSync = !!playback?.autoSyncActive;
        const isFastSync = !!playback?.catchingUp && !isAutoSync && (playback.catchUpRate || 1.1) >= 2;
        const isGentleSync = !!playback?.catchingUp && !isAutoSync && !isFastSync;
        $('go-live').hidden = !playback?.live;
        $('catch-up').hidden = !playback?.live;
        $('catch-up').textContent = isGentleSync ? 'Stop catch-up' : 'Catch up gently · 1.1×';
        if ($('sync-live')) {
          $('sync-live').hidden = !playback?.live;
          $('sync-live').textContent = isFastSync ? `Stop ${playback.catchUpRate}× sync` : 'Fix delay · 3×';
          $('sync-live').setAttribute('aria-pressed', String(isFastSync));
        }
        if ($('auto-sync-wrap')) $('auto-sync-wrap').hidden = !playback?.live;
        for (const button of document.querySelectorAll('[data-action]')) {
          button.disabled = !playback ||
            (['seek', 'loop-a', 'loop-b'].includes(button.dataset.action) && !playback.seekable) ||
            (button.dataset.action === 'pip' && !playback.pip);
        }
        $('go-live').disabled = !playback?.live || playback.liveEdge === null;
        $('catch-up').disabled = !isGentleSync && (!playback?.live || playback.paused || details?.behindEdge == null || details.behindEdge <= 2);
        if ($('sync-live')) {
          $('sync-live').disabled = !isFastSync && (!playback?.live || playback.paused || details?.behindEdge == null || details.behindEdge <= 1.5);
        }
        $('live-position').hidden = !playback?.live;
        $('live-position').textContent = details?.behindEdge == null
          ? 'Live edge distance unavailable.'
          : `${details.behindEdge.toFixed(1)}s behind available edge${playback?.catchingUp ? ` · ${isAutoSync ? 'Smart sync' : 'Syncing'} ${playback.catchUpRate || 1.1}×` : (preferences.autoSync ? ' · Smart auto ready' : '')}`;
        $('source-audio').textContent = playback?.muted
          ? 'Selected video is muted. Tab gain cannot restore muted audio; use Unmute video below.'
          : (details?.nativeVolume === 0
              ? 'Selected player volume is 0%. Raise its native volume to hear it.'
              : (Number.isFinite(details?.nativeVolume)
                  ? `Native player volume: ${Math.round(details.nativeVolume * 100)}%. Tab gain applies after the player volume.`
                  : ''));

        const seconds = value => Number.isFinite(value) ? `${value.toFixed(1)}s` : 'Not reported';
        const readings = [
          ['Decoded size', details?.width ? `${details.width}×${details.height}` : 'Not reported'],
          ['Buffered ahead', seconds(details?.bufferAhead)],
          ['Seekable span', seconds(details?.seekWindow)],
          ['Dropped / total frames', Number.isFinite(details?.droppedFrames) ? `${details.droppedFrames} / ${details.totalFrames ?? '?'}` : 'Not reported']
        ];
        $('diagnostics').replaceChildren(...readings.flatMap(([label, value]) => {
          const term = document.createElement('dt');
          const description = document.createElement('dd');
          term.textContent = label;
          description.textContent = value;
          return [term, description];
        }));

        $('player').disabled = result.videos.length === 0;
        $('speed').disabled = !playback;
        $('normal-speed').disabled = !playback;
        document.querySelectorAll('[data-speed-pill]').forEach(btn => {
          btn.disabled = !playback;
          btn.setAttribute('aria-pressed', String(!!playback && Number(btn.dataset.speedPill) === playback.rate));
        });
        if (playback && document.activeElement !== $('speed')) {
          let option = [...$('speed').options].find(item => Number(item.value) === playback.rate);
          if (!option) {
            option = document.createElement('option');
            option.value = String(playback.rate);
            option.textContent = `${playback.rate}×`;
            $('speed').append(option);
          }
          $('speed').value = option.value;
        }
        $('mute').textContent = playback?.muted ? 'Unmute video' : 'Mute video';
        $('loop').textContent = playback?.loop
          ? `Start ${time(playback.loop.a)}${playback.loop.b === null ? ' · Choose end B' : ` → End ${time(playback.loop.b)}`}`
          : 'No loop set.';
        if (!playback?.seekable) {
          $('playback-note').textContent = playback ? 'Seeking and loops are unavailable for live or non-seekable media.' : 'Start a video to use playback controls.';
        } else if (playback.live) {
          $('playback-note').textContent = 'Live stream · Seek and loop only within the current buffer. Faster playback returns to 1× near the live edge.';
        } else if (!$('playback-note').textContent.startsWith('Click')) {
          $('playback-note').textContent = '';
        }
        updateAudio();
      } catch (error) {
        ready = false;
        $('status').textContent = error.message;
        updateAudio();
        for (const element of document.querySelectorAll('[data-action], [data-speed-pill], #player, #speed, #normal-speed')) {
          element.disabled = true;
        }
      } finally {
        busy = false;
        controls();
      }
    }

    draw();
    controls();
    refresh();
    const timer = setInterval(refresh, 1500);
    window.addEventListener('pagehide', () => {
      clearInterval(timer);
      clearTimeout(volumeTimer);
    }, { once: true });

    return { refresh };
  };
})();
