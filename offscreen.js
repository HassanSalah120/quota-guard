(() => {
  'use strict';
  const sessions = new Map();
  async function stop(tabId) {
    const session = sessions.get(tabId);
    if (!session) return;
    sessions.delete(tabId);
    session.graph.disconnect();
    for (const track of session.stream.getTracks()) track.stop();
    await session.context.close();
  }
  let queue = Promise.resolve();
  chrome.runtime.onMessage.addListener((message, sender, respond) => {
    // Worker messages may omit URL: MessageSender.url describes documents.
    if (message?.target !== 'qg-offscreen' || sender.id !== chrome.runtime.id || sender.tab ||
      (sender.url && sender.url !== chrome.runtime.getURL('background.js'))) return;
    queue = queue.catch(() => {}).then(async () => {
      const tabId = message.tabId;
      if (message.action === 'start') {
        if (sessions.has(tabId)) return {ok: true, active: true};
        let stream, context;
        try {
          stream = await navigator.mediaDevices.getUserMedia({audio: {mandatory: {chromeMediaSource: 'tab', chromeMediaSourceId: message.streamId}}, video: false});
          context = new AudioContext();
          const graph = QuotaGuardAudio.build(context, context.createMediaStreamSource(stream), message.preferences);
          await context.resume();
          if (context.state !== 'running') {graph.disconnect(); throw new Error('Audio output could not start. Try enabling audio again.');}
          sessions.set(tabId, {stream, context, graph});
          for (const track of stream.getTracks()) track.addEventListener('ended', () => {void stop(tabId);}, {once: true});
        } catch (error) {
          stream?.getTracks().forEach(track => track.stop()); await context?.close(); throw error;
        }
      } else if (message.action === 'stop') await stop(tabId);
      else if (message.action === 'configure') sessions.get(tabId)?.graph.configure(message.preferences);
      else if (message.action !== 'status') throw new Error('Unknown audio action.');
      return {ok: true, active: sessions.has(tabId), sessions: sessions.size};
    });
    queue.then(respond, error => respond({ok: false, error: error.message}));
    return true;
  });
})();
