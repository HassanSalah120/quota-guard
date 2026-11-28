/* Worker owns serialized per-site media preferences and audio capture coordination. */
(() => {
  'use strict';
  let queue = Promise.resolve();
  let creating;
  const panel = sender => sender.id === chrome.runtime.id && ['sidepanel.html','popup.html'].some(file=>sender.url===chrome.runtime.getURL(file));
  async function offscreen(create) {
    if ((await chrome.runtime.getContexts({contextTypes: ['OFFSCREEN_DOCUMENT'], documentUrls: [chrome.runtime.getURL('offscreen.html')]})).length) return true;
    if (!create) return false;
    if (!creating) creating = chrome.offscreen.createDocument({url: 'offscreen.html', reasons: ['USER_MEDIA', 'AUDIO_PLAYBACK'], justification: 'Process explicitly enabled tab audio locally and play it back.'}).finally(() => {creating = null;});
    await creating; return true;
  }
  async function audio(message) {
    if (!await offscreen(message.action === 'start')) return {ok: true, active: false};
    const payload = {target: 'qg-offscreen', action: message.action, tabId: message.tabId, preferences: QuotaGuardMedia.normalize(message.preferences)};
    if (message.action === 'start') {
      const existing = await chrome.runtime.sendMessage({...payload, action: 'status'});
      if (existing?.active) return existing;
      payload.streamId = await chrome.tabCapture.getMediaStreamId({targetTabId: message.tabId});
    }
    const response = await chrome.runtime.sendMessage(payload);
    if (!response) throw new Error('Audio processor did not respond.');
    if (response.sessions === 0) await chrome.offscreen.closeDocument();
    return response;
  }
  chrome.runtime.onMessage.addListener((message, sender, respond) => {
    if (!['qg-tools-save', 'qg-audio', 'qg-tools-connect'].includes(message?.type)) return;
    if (!panel(sender)) {respond({ok: false, error: 'Open the media panel to use this control.'}); return;}
    queue = queue.catch(() => {}).then(async () => {
      await settingsReady;
      if (!Number.isInteger(message.tabId) || message.tabId < 0) throw new Error('Invalid tab.');
      const tab = await chrome.tabs.get(message.tabId);
      const site = tab?.url ? QuotaGuard.siteForHost(new URL(tab.url).hostname) : null;
      if (!site) throw new Error('Select a supported website tab.');
      if (message.type === 'qg-tools-connect') {
        try {
          const result = await chrome.tabs.sendMessage(message.tabId, {type:'qg-tools-status'});
          if (result?.ok) return result;
        } catch (_) {}
        await chrome.scripting.executeScript({target:{tabId:message.tabId},world:'MAIN',files:['main-guard.js']});
        await chrome.scripting.insertCSS({target:{tabId:message.tabId},files:['content.css']});
        await chrome.scripting.executeScript({target:{tabId:message.tabId},files:['settings.js','core/capabilities.js','core/playback-state.js','runtime/diagnostic-manager.js','quality.js','player-quality.js','stream-quality.js','quality-coordinator.js','content.js','media-settings.js','media-controller.js']});
        return {ok:true};
      }
      if (message.type === 'qg-audio') return audio(message);
      const stored = await chrome.storage.local.get('mediaTools');
      const mediaTools = {...stored.mediaTools, [site]: QuotaGuardMedia.normalize(message.preferences)};
      await chrome.storage.local.set({mediaTools});
      return {ok: true, preferences: mediaTools[site]};
    });
    queue.then(respond, error => respond({ok: false, error: error.message}));
    return true;
  });
  chrome.tabs.onRemoved.addListener(tabId => {
    queue = queue.catch(() => {}).then(() => audio({action: 'stop', tabId}));
    queue.catch(console.warn);
  });
})();
