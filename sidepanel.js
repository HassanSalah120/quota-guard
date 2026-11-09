(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  let tabId = null, preferences = QuotaGuardMedia.normalize(), active = false, ready = false, busy = false, actionBusy = false;
  let preset = 'flat';
  const nativeQualityUI = QuotaGuardCoreQualityUI();
  let volumeTimer, volumeQueue = Promise.resolve(), volumePending = 0;
  const fail = error => {$('error').hidden = false; $('error').textContent = error.message;};
  const eq = [60,250,1000,4000,12000].map((frequency,index) => {
    const wrapper = document.createElement('div'); wrapper.className = 'eq-band';
    const label = document.createElement('label'); label.textContent = frequency < 1000 ? `${frequency} Hz` : `${frequency/1000} kHz`;
    const input = document.createElement('input'); input.id = `eq-${index}`; label.htmlFor = input.id;
    input.type = 'range'; input.min = -12; input.max = 12; input.step = 1;
    const output = document.createElement('output'); output.htmlFor = input.id;
    input.oninput = () => {output.textContent = `${Number(input.value)>0?'+':''}${input.value} dB`;};
    input.onchange = () => run(async () => {preset = 'custom'; await save();})();
    wrapper.append(label, output, input); $('eq').append(wrapper); return {input, output};
  });
  async function send(message, target = tabId) {
    const result = await chrome.runtime.sendMessage({...message,tabId:target});
    if (!result?.ok) throw new Error(result?.error || 'No response from the audio processor.');
    return result;
  }
  async function command(action, extra = {}) {
    const result = await chrome.tabs.sendMessage(tabId,{type:'qg-tools-command',action,...extra});
    if (!result?.ok) throw new Error(result?.error || 'Refresh the website to connect.');
    return result;
  }
  function controls() {
    $('audio').disabled = !ready || actionBusy;
    for (const id of ['preset','volume','volume-number','volume-normal','compressor','bypass','audio-reset']) $(id).disabled = !ready || actionBusy;
    eq.forEach(({input}) => {input.disabled = !ready || actionBusy;});
  }
  function run(fn) {return async () => {
    if (actionBusy || !ready) return;
    actionBusy = true; controls(); $('error').hidden = true;
    try {await fn();} catch (error) {fail(error);} finally {actionBusy = false; controls(); await refresh();}
  };}
  function draw() {
    $('volume').value = preferences.volume; $('volume-value').textContent = `${preferences.volume}%`;
    $('volume-number').value = preferences.volume;
    $('preset').value = preset;
    for (const key of ['compressor','bypass']) $(key).checked = preferences[key];
    eq.forEach(({input,output},index) => {input.value = preferences.eq[index]; output.textContent = `${preferences.eq[index]>0?'+':''}${preferences.eq[index]} dB`;});
    updateAudio();
  }
  function updateAudio() {
    $('audio').textContent = active ? 'Stop audio processing' : 'Enable audio processing';
    $('audio-badge').textContent = active ? preferences.bypass ? 'Bypassed' : 'Active' : 'Off';
    $('audio-badge').dataset.active = String(active && !preferences.bypass);
    $('audio-state').textContent = !active ? 'Audio is unchanged. Enable processing to hear your saved settings.' : preferences.bypass ? 'Original tab audio · Effects bypassed.' : `Processing this tab · ${preferences.volume}% volume${preferences.compressor ? ' · Compression on' : ''}`;
  }
  async function save() {
    const target = tabId;
    preferences = QuotaGuardMedia.normalize({...preferences,volume:Number($('volume').value),eq:eq.map(({input})=>Number(input.value)),compressor:$('compressor').checked,bypass:$('bypass').checked});
    await send({type:'qg-tools-save',preferences},target);
    if (active) await send({type:'qg-audio',action:'configure',preferences},target);
    draw();
  }
  function queueVolume() {
    if (!ready || actionBusy) return;
    const target = tabId;
    const next = QuotaGuardMedia.normalize({...preferences,volume:Number($('volume').value)});
    preferences = next; preset = 'custom'; $('preset').value = preset;
    volumePending++;
    volumeQueue = volumeQueue.catch(() => {}).then(async () => {
      // Query actual capture state; a previously ended stream must not look active.
      const status = await send({type:'qg-audio',action:'status'},target);
      if (status.active) await send({type:'qg-audio',action:'configure',preferences:next},target);
      await send({type:'qg-tools-save',preferences:next},target);
      if (tabId === target) {active = status.active; updateAudio();}
    }).catch(fail).finally(() => {volumePending--;});
  }
  $('volume').oninput = () => {
    $('volume-value').textContent = `${$('volume').value}%`;
    $('volume-number').value = $('volume').value;
    clearTimeout(volumeTimer); volumeTimer = setTimeout(queueVolume,60);
  };
  $('volume').onchange = () => {clearTimeout(volumeTimer); queueVolume();};
  $('volume-number').onchange = () => {
    const value=Number($('volume-number').value);
    if(!$('volume-number').value || !Number.isFinite(value) || value<0 || value>200){$('volume-number').value=preferences.volume;return;}
    $('volume').value=String(value);$('volume-value').textContent=`${$('volume').value}%`;clearTimeout(volumeTimer);queueVolume();
  };
  $('volume-normal').onclick = () => {$('volume').value='100';$('volume-number').value='100';$('volume-value').textContent='100%';clearTimeout(volumeTimer);queueVolume();};
  for (const id of ['compressor','bypass']) $(id).onchange = run(async () => {preset = 'custom'; await volumeQueue; await save();});
  $('preset').onchange = run(async () => {preset = $('preset').value; preferences = QuotaGuardMedia.normalize({...preferences,...QuotaGuardMedia.audioPreset(preset)}); draw(); await save();});
  $('audio-reset').onclick = run(async () => {preset = 'flat'; preferences = QuotaGuardMedia.normalize({...preferences,...QuotaGuardMedia.audioPreset('flat')}); draw(); await save();});
  $('audio').onclick = run(async () => {const result = await send({type:'qg-audio',action:active?'stop':'start',preferences}); active = result.active; updateAudio();});
  $('player').onchange = run(() => command('select',{id:$('player').value}));
  $('speed').onchange = run(() => command('speed',{value:Number($('speed').value)}));
  $('normal-speed').onclick = run(() => command('speed',{value:1}));
  document.querySelectorAll('[data-action]').forEach(button => {button.onclick = run(async () => {
    await command(button.dataset.action,{value:Number(button.dataset.value)});
    if (button.dataset.action === 'pip') $('playback-note').textContent = 'Click the Picture-in-Picture button now shown on the website.';
  });});
  const time = value => `${Math.floor(value/60)}:${String(Math.floor(value%60)).padStart(2,'0')}`;
  async function refresh() {
    if (busy || actionBusy || volumePending || document.activeElement === $('volume')) return;
    busy = true;
    try {
      const [tab] = await chrome.tabs.query({active:true,currentWindow:true});
      if (!tab?.id || !QuotaGuard.siteForHost(new URL(tab.url).hostname)) throw new Error('Open Facebook, X, TikTok, YouTube, Twitch or Kick to use these tools.');
      const changed = tabId !== tab.id;
      let result;
      try {result = await chrome.tabs.sendMessage(tab.id,{type:'qg-tools-status'});}
      catch (_) {
        try {
          await send({type:'qg-tools-connect'},tab.id);
          result = await chrome.tabs.sendMessage(tab.id,{type:'qg-tools-status'});
        } catch (_) {throw new Error('Refresh this website tab, then reopen Media tools. If it still fails, reload QuotaGuard in the extensions page.');}
      }
      if (!result?.ok) throw new Error(result?.error || 'Refresh the website to connect.');
      await nativeQualityUI.update(result);
      const audio = await send({type:'qg-audio',action:'status'},tab.id);
      tabId = tab.id; ready = true; active = audio.active;
      if (changed) {
        const stored = await chrome.storage.local.get('mediaTools');
        preferences = QuotaGuardMedia.normalize(stored.mediaTools?.[result.site]);
        preset = ['flat','speech','night'].find(name => JSON.stringify(QuotaGuardMedia.normalize(QuotaGuardMedia.audioPreset(name))) === JSON.stringify(preferences)) || 'custom';
        draw();
      }
      $('status').textContent = `${QuotaGuard.MEDIA_SITE_NAMES[result.site]} · ${result.videos.length} video${result.videos.length===1?'':'s'} found`;
      $('platform-note').hidden = !['twitch','kick'].includes(result.site);
      if (document.activeElement !== $('player')) {
        $('player').replaceChildren(...[{id:'auto',label:'Automatic · Playing visible video'},...result.videos].map(item => {const option = document.createElement('option'); option.value = item.id; option.textContent = item.label; return option;}));
        $('player').value = result.selection || 'auto';
      }
      const selected = result.videos.find(item => item.id === result.selected);
      $('selected-player').textContent = selected?.label || 'No video selected.';
      const playback = result.playback;
      $('go-live').hidden = !playback?.live;
      $('catch-up').hidden = !playback?.live;
      $('catch-up').textContent = playback?.catchingUp ? 'Stop catch-up' : 'Catch up gently · 1.1×';
      for (const button of document.querySelectorAll('[data-action]')) button.disabled = !playback || (['seek','loop-a','loop-b'].includes(button.dataset.action) && !playback.seekable) || (button.dataset.action === 'pip' && !playback.pip);
      $('go-live').disabled = !playback?.live || playback.liveEdge === null;
      const details=playback?.diagnostics;
      $('catch-up').disabled = !playback?.catchingUp && (!playback?.live || playback.paused || details?.behindEdge==null || details.behindEdge<=2);
      $('live-position').hidden = !playback?.live;
      $('live-position').textContent = details?.behindEdge==null ? 'Live edge distance unavailable.' : `${details.behindEdge.toFixed(1)}s behind available edge${playback?.catchingUp?' · Catching up':''}`;
      $('source-audio').textContent = playback?.muted ? 'Selected video is muted. Tab gain cannot restore muted audio; use Unmute video below.' : details?.nativeVolume===0 ? 'Selected player volume is 0%. Raise its native volume to hear it.' : Number.isFinite(details?.nativeVolume) ? `Native player volume: ${Math.round(details.nativeVolume*100)}%. Tab gain applies after the player volume.` : '';
      const seconds=value=>Number.isFinite(value)?`${value.toFixed(1)}s`:'Not reported';
      const readings=[['Decoded size',details?.width?`${details.width}×${details.height}`:'Not reported'],['Buffered ahead',seconds(details?.bufferAhead)],['Seekable span',seconds(details?.seekWindow)],['Dropped / total frames',Number.isFinite(details?.droppedFrames)?`${details.droppedFrames} / ${details.totalFrames??'?'}`:'Not reported']];
      $('diagnostics').replaceChildren(...readings.flatMap(([label,value])=>{const term=document.createElement('dt'),description=document.createElement('dd');term.textContent=label;description.textContent=value;return [term,description];}));
      $('player').disabled = result.videos.length === 0; $('speed').disabled = !playback; $('normal-speed').disabled = !playback;
      if (playback && document.activeElement !== $('speed')) {
        let option = [...$('speed').options].find(item => Number(item.value) === playback.rate);
        if (!option) {option = document.createElement('option'); option.value = String(playback.rate); option.textContent = `${playback.rate}×`; $('speed').append(option);}
        $('speed').value = option.value;
      }
      $('mute').textContent = playback?.muted ? 'Unmute video' : 'Mute video';
      $('loop').textContent = playback?.loop ? `Start ${time(playback.loop.a)}${playback.loop.b===null ? ' · Choose end B' : ` → End ${time(playback.loop.b)}`}` : 'No loop set.';
      if (!playback?.seekable) $('playback-note').textContent = playback ? 'Seeking and loops are unavailable for live or non-seekable media.' : 'Start a video to use playback controls.';
      else if (playback.live) $('playback-note').textContent = 'Live stream · Seek and loop only within the current buffer. Faster playback returns to 1× near the live edge.';
      else if (!$('playback-note').textContent.startsWith('Click')) $('playback-note').textContent = '';
      updateAudio();
    } catch (error) {
      ready = false; $('status').textContent = error.message;
      for (const element of document.querySelectorAll('[data-action],#player,#speed,#normal-speed')) element.disabled = true;
    } finally {busy = false; controls();}
  }
  draw(); controls(); refresh();
  const timer = setInterval(refresh,1500);
  window.addEventListener('pagehide',()=>{clearInterval(timer);clearTimeout(volumeTimer);},{once:true});
})();
