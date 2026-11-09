/* Isolated-world media tools, independent of quality/autoplay enforcement. */
(() => {
  'use strict';
  const site = QuotaGuard.siteForHost(location.hostname);
  if (!site) return;
  if (globalThis.__qgMediaController) return;
  globalThis.__qgMediaController = true;
  const ids = new WeakMap(); let nextId = 0;
  const watched = new Map();
  let selected = null, chosenId = null, source = '', loop = null;
  let selectedSpeed = null;
  let catchingUp = false;
  const streamingSite = site === 'twitch' || site === 'kick';
  function live(video) {return streamingSite && video?.duration === Infinity;}
  function liveEdge(video) {return video?.seekable.length ? video.seekable.end(video.seekable.length-1) : null;}
  function applySpeed(video) {
    if (video && selectedSpeed !== null) {
      const edge = liveEdge(video);
      if (catchingUp && (video.paused || !live(video))) {
        selectedSpeed = null; catchingUp = false; video.defaultPlaybackRate = 1; video.playbackRate = 1; return;
      }
      if (live(video) && selectedSpeed > 1 && (edge === null || edge-video.currentTime <= 2)) {
        selectedSpeed = null; catchingUp = false; video.defaultPlaybackRate = 1; video.playbackRate = 1; return;
      }
      video.defaultPlaybackRate = selectedSpeed; video.playbackRate = selectedSpeed;
    }
  }
  let preferences = QuotaGuardMedia.normalize();
  const visible = video => {
    const rect = video.getBoundingClientRect(), style = getComputedStyle(video);
    return rect.width > 0 && rect.height > 0 && rect.bottom > 0 && rect.right > 0 && rect.top < innerHeight && rect.left < innerWidth && style.visibility !== 'hidden' && style.display !== 'none';
  };
  function videos() {
    for (const [video, listener] of watched) {
      if (!video.isConnected) {
        video.removeEventListener('loadstart', listener); video.removeEventListener('play', listener); watched.delete(video);
      }
    }
    return [...document.querySelectorAll('video')].map(video => {
      if (!ids.has(video)) {
        ids.set(video, String(++nextId));
      }
      if (!watched.has(video)) {
        const listener = event => {
          applySpeed(video);
          if (event.type === 'loadstart' && video === selected) {loop = null; source = '';}
        };
        watched.set(video, listener); video.addEventListener('loadstart', listener); video.addEventListener('play', listener);
      }
      return {video, id: ids.get(video)};
    });
  }
  function reconcile() {
    const items = videos();
    const chosen = items.find(item => item.id === chosenId);
    const candidate = chosen?.video || items.find(item => visible(item.video) && !item.video.paused)?.video || items.find(item => visible(item.video))?.video || null;
    if (chosenId && !chosen) chosenId = null;
    const newSource = candidate?.currentSrc || candidate?.src || '';
    if (candidate !== selected || newSource !== source) {
      if (catchingUp) {
        if (selected) {selected.defaultPlaybackRate=1; selected.playbackRate=1;}
        catchingUp=false; selectedSpeed=null;
      }
      selected?.removeEventListener('timeupdate', enforceLoop);
      selected = candidate; source = newSource; loop = null;
      applySpeed(selected);
      selected?.addEventListener('timeupdate', enforceLoop);
    }
    applySpeed(selected);

  }
  globalThis.QuotaGuardMediaSelection={current:()=>{reconcile();return selected;}};
  function seekable(video) {
    return !!video && video.duration > 0 && video.seekable.length > 0 && (Number.isFinite(video.duration) || live(video));
  }
  function enforceLoop() {
    if (!selected || !loop || !seekable(selected)) return;
    if (loop.a < selected.seekable.start(0) || (loop.b !== null && loop.b > liveEdge(selected))) {loop = null; return;}
    if (loop.b !== null && selected.currentTime >= loop.b) selected.currentTime = loop.a;
  }
  function status() {
    reconcile();
    const edge = liveEdge(selected);
    let bufferedAhead = null;
    if (selected?.buffered) for (let index=0;index<selected.buffered.length;index++) {
      if (selected.currentTime>=selected.buffered.start(index) && selected.currentTime<=selected.buffered.end(index)) {
        bufferedAhead=Math.max(0,selected.buffered.end(index)-selected.currentTime); break;
      }
    }
    const quality=selected?.getVideoPlaybackQuality?.();
    const diagnostics=selected?{width:selected.videoWidth,height:selected.videoHeight,nativeVolume:selected.volume,
      bufferAhead:bufferedAhead,behindEdge:live(selected)&&edge!==null?Math.max(0,edge-selected.currentTime):null,
      seekWindow:seekable(selected)?selected.seekable.end(selected.seekable.length-1)-selected.seekable.start(0):null,
      droppedFrames:Number.isFinite(quality?.droppedVideoFrames)?quality.droppedVideoFrames:null,
      totalFrames:Number.isFinite(quality?.totalVideoFrames)?quality.totalVideoFrames:null}:null;
    return {ok: true, site, preferences, core:globalThis.QuotaGuardCore?.status(selected) || null, selection: chosenId || 'auto', selected: selected ? ids.get(selected) : null,
      videos: videos().map(({video, id}, index) => ({id, label: `Video ${index+1} · ${video.videoWidth || '?'}×${video.videoHeight || '?'}${video.paused ? ' · paused' : ' · playing'}${visible(video) ? '' : ' · offscreen'}`})),
      playback: selected ? {diagnostics,catchingUp,live:live(selected), liveEdge:live(selected)?liveEdge(selected):null, paused: selected.paused, rate: selected.playbackRate, muted: selected.muted, time: selected.currentTime,
        seekable: seekable(selected), loop, pip: !!document.pictureInPictureEnabled && !selected.disablePictureInPicture, pipActive: document.pictureInPictureElement === selected} : null};
  }
  function command(message) {
    reconcile();
    if (message.action === 'select') {chosenId = message.id === 'auto' ? null : String(message.id); reconcile(); return;}
    if (message.action === 'configure') {preferences = QuotaGuardMedia.normalize(message.preferences); return;}
    const video = selected;
    if (!video) throw new Error('No video found. Open a supported player first.');
    if (message.action === 'speed') {
      const rate = Number(message.value);
      if (!Number.isFinite(rate) || rate < .25 || rate > 4) throw new Error('Speed must be between 0.25× and 4×.');
      catchingUp = false;
      selectedSpeed = rate;
      applySpeed(video);
    } else if (message.action === 'catch-up') {
      if (catchingUp) {catchingUp=false; selectedSpeed=null; video.defaultPlaybackRate=1; video.playbackRate=1; return;}
      if (!live(video) || liveEdge(video) === null || liveEdge(video)-video.currentTime<=2 || video.paused) throw new Error('Catch-up needs a playing live stream behind its available edge.');
      loop=null; catchingUp=true; selectedSpeed=1.1; applySpeed(video);
    } else if (message.action === 'go-live') {
      if (!live(video) || liveEdge(video) === null) throw new Error('Live edge is unavailable for this player.');
      loop = null; catchingUp=false; selectedSpeed = null; video.defaultPlaybackRate = 1; video.playbackRate = 1;
      video.currentTime = Math.max(video.seekable.start(video.seekable.length-1), liveEdge(video)-.5);
    } else if (message.action === 'mute') video.muted = !video.muted;
    else if (message.action === 'clear-loop') loop = null;
    else if (['seek', 'loop-a', 'loop-b'].includes(message.action)) {
      if (!seekable(video)) throw new Error('Seeking and looping are unavailable for this live or non-seekable video.');
      if (catchingUp) {catchingUp=false; selectedSpeed=null; video.defaultPlaybackRate=1; video.playbackRate=1;}
      if (message.action === 'seek') {
        const delta = Number(message.value);
        if (![-10, 10].includes(delta)) throw new Error('Invalid seek.');
        const desired = video.currentTime + delta;
        let closest = video.seekable.start(0);
        for (let index = 0; index < video.seekable.length; index++) {
          const target = Math.max(video.seekable.start(index), Math.min(video.seekable.end(index), desired));
          if (Math.abs(target-desired) < Math.abs(closest-desired)) closest = target;
        }
        video.currentTime = closest;
      } else if (message.action === 'loop-a') loop = {a: video.currentTime, b: null};
      else {
        if (!loop || video.currentTime <= loop.a + .1) throw new Error('Set A first, then move forward to set B.');
        loop.b = video.currentTime;
      }
    } else if (message.action === 'pip') throw new Error('Use the Picture-in-Picture button on the player.');
    else throw new Error('Unknown playback action.');
  }
  // PiP requires a gesture in the player document. A panel message is not one.
  const pipButton = document.createElement('button');
  pipButton.type = 'button'; pipButton.textContent = 'Picture-in-Picture';
  pipButton.style.cssText = 'position:fixed;right:18px;bottom:24px;z-index:2147483646;padding:10px 14px;border:1px solid #8ce3c1;border-radius:8px;background:#17191f;color:#f2f4f7;font:13px system-ui;cursor:pointer';
  pipButton.addEventListener('click', async () => {
    try {
      if (!selected) return;
      if (document.pictureInPictureElement) await document.exitPictureInPicture();
      else await selected.requestPictureInPicture();
      pipButton.remove();
    } catch (error) {pipButton.textContent = 'PiP unavailable · click to dismiss'; pipButton.onclick = () => pipButton.remove();}
  });
  chrome.runtime.onMessage.addListener((message, sender, respond) => {
    if (!['qg-tools-status', 'qg-tools-command'].includes(message?.type)) return;
    if (sender.id !== chrome.runtime.id || !['sidepanel.html','popup.html'].some(file=>sender.url===chrome.runtime.getURL(file))) {respond({ok: false, error: 'Media tools require an extension page.'}); return;}

    try {
      if (message.type === 'qg-tools-command') {
        if (message.action === 'pip') {
          reconcile();
          if (!selected || !document.pictureInPictureEnabled || selected.disablePictureInPicture) throw new Error('Picture-in-Picture is unavailable for this player.');
          document.documentElement.append(pipButton);
          pipButton.focus();
        } else command(message);
      }
      respond(status());
    } catch (error) {respond({ok: false, error: error.message});}
  });
  chrome.storage.local.get('mediaTools').then(stored => {preferences = QuotaGuardMedia.normalize(stored.mediaTools?.[site]); reconcile();});
  chrome.storage.onChanged?.addListener((changes,area)=>{
    if(area==='local' && changes.mediaTools) preferences=QuotaGuardMedia.normalize(changes.mediaTools.newValue?.[site]);
  });
  const timer = setInterval(reconcile, 750);
  window.addEventListener('pagehide', () => {
    clearInterval(timer); pipButton.remove(); selected?.removeEventListener('timeupdate', enforceLoop);
    for (const [video, listener] of watched) {
      video.removeEventListener('loadstart', listener); video.removeEventListener('play', listener);
    }
    watched.clear();
  }, {once: true});
})();
