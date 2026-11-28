'use strict';
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const dir = path.join(__dirname, '..');
const playlist = '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=600000,RESOLUTION=640x360\n360.m3u8\n#EXT-X-STREAM-INF:BANDWIDTH=2500000,RESOLUTION=1280x720\n720.m3u8\n';

function hook({enabled = 'yes', quality = '360', text = playlist, chunkSize = 7} = {}) {
  const attrs = new Map([['data-qg-enabled', enabled], ['data-qg-quality', quality]]);
  const context = vm.createContext({
    location: {hostname: 'x.com', href: 'https://x.com/'}, navigator: {},
    document: {documentElement: {getAttribute: key => attrs.get(key), setAttribute: (key, value) => attrs.set(key, value)}, dispatchEvent() {}},
    URL, TextEncoder, TextDecoder, TransformStream, Response, Headers, Uint8Array,
    setTimeout() {}, CustomEvent: class {},
    fetch: async () => {
      const bytes = new TextEncoder().encode(text);
      let offset = 0;
      return new Response(new ReadableStream({
        pull(controller) {
          if (offset === bytes.length) return controller.close();
          controller.enqueue(bytes.slice(offset, offset += Math.min(chunkSize, bytes.length - offset)));
        }
      }), {headers: {'Content-Type': 'application/json', 'Content-Length': String(bytes.length)}});
    }
  });
  vm.runInContext('window = globalThis', context);
  for (const file of ['hls-quality.js', 'dash-quality.js', 'youtube-quality.js', 'x-quality.js', 'stream-hook.js']) {
    vm.runInContext(fs.readFileSync(path.join(dir, file), 'utf8'), context);
  }
  return {context, attrs};
}

(async () => {
  // Regression P0: Uninitialized startup race
  // When extension attributes are null (storage not loaded yet), early playback must NEVER be modified
  const uninitialized = hook({enabled: null, quality: null});
  assert.equal(await (await uninitialized.context.fetch('https://video.twimg.com/a.m3u8')).text(), playlist, 'Uninitialized startup must preserve all variants');

  const disabled = hook({enabled: 'no', quality: 'auto'});
  assert.equal(await (await disabled.context.fetch('https://video.twimg.com/a.m3u8')).text(), playlist, 'Off must preserve all variants');
  const automatic = hook({quality: 'auto'});
  assert.equal(await (await automatic.context.fetch('https://video.twimg.com/a.m3u8')).text(), playlist);

  for (const method of ['text', 'arrayBuffer', 'blob', 'body']) {
    const {context} = hook();
    const response = await context.fetch('https://video.twimg.com/a.m3u8');
    assert.equal(response.body, response.body, 'Repeated body access must return the same stream');
    const text = method === 'body' ? await new Response(response.body).text()
      : method === 'arrayBuffer' ? new TextDecoder().decode(await response.arrayBuffer())
      : method === 'blob' ? await (await response.blob()).text() : await response.text();
    assert.equal((text.match(/#EXTM3U/g) || []).length, 1, method + ': exactly one playlist');
    assert.ok(!text.includes('720.m3u8'), method + ': HD variant removed');
    assert.ok(text.includes('360.m3u8'), method + ': allowed variant preserved');
    assert.equal(response.bodyUsed, true, method + ': consumption reflected in bodyUsed');
  }

  const payload = JSON.stringify({title: 'موسيقى 🎵', streamingData: {adaptiveFormats: [
    {mimeType: 'video/mp4', height: 360}, {mimeType: 'video/mp4', height: 1080}, {mimeType: 'audio/mp4'}
  ]}});
  const {context} = hook({text: payload, chunkSize: 1});
  const response = await context.fetch('https://www.youtube.com/youtubei/v1/player');
  const clone = response.clone();
  const result = await response.json();
  assert.equal(result.title, 'موسيقى 🎵', 'Split UTF-8 must survive adaptation');
  assert.equal(result.streamingData.adaptiveFormats.length, 2);
  assert.deepEqual(await clone.json(), result, 'Clones return the same adapted content');
  const inFlight = hook();
  const pending = await inFlight.context.fetch('https://video.twimg.com/a.m3u8');
  inFlight.attrs.set('data-qg-enabled', 'no');
  assert.equal(await pending.text(), playlist, 'Turning off also bypasses in-flight adaptation');
  const oversize = playlist + '#' + 'x'.repeat(8 * 1024 * 1024);
  const bounded = hook({text: oversize, chunkSize: 65536});
  assert.equal(await (await bounded.context.fetch('https://video.twimg.com/large.m3u8')).text(), oversize, 'Oversize responses pass through intact');
  // Regression P1: Facebook GraphQL HD replacement safety
  // If playable_url exists, HD field must be redirected to SD url (not destroyed with null)
  const fbPayloadWithSd = JSON.stringify({
    playable_url: "https://video.fbcdn.net/sd.mp4",
    playable_url_quality_hd: "https://video.fbcdn.net/hd.mp4"
  });
  const fbHook = hook({enabled: 'yes', quality: '360', text: fbPayloadWithSd});
  const fbResponse = await fbHook.context.fetch('https://www.facebook.com/api/graphql/');
  const fbResult = await fbResponse.json();
  assert.equal(fbResult.playable_url, "https://video.fbcdn.net/sd.mp4");
  assert.equal(fbResult.playable_url_quality_hd, "https://video.fbcdn.net/sd.mp4", 'HD url must redirect to SD url');

  // If playable_url does NOT exist, HD field must NOT be nulled (avoids unplayable video)
  const fbPayloadHdOnly = JSON.stringify({
    playable_url_quality_hd: "https://video.fbcdn.net/hd_only.mp4"
  });
  const fbHdHook = hook({enabled: 'yes', quality: '360', text: fbPayloadHdOnly});
  const fbHdResponse = await fbHdHook.context.fetch('https://www.facebook.com/api/graphql/');
  const fbHdResult = await fbHdResponse.json();
  assert.equal(fbHdResult.playable_url_quality_hd, "https://video.fbcdn.net/hd_only.mp4", 'HD url must be preserved when no SD fallback exists');

  // Verify multiple video objects in a single feed: each video redirects to its own SD URL, no cross-contamination
  const fbMultiPayload = JSON.stringify({
    feed: [
      { id: '1', playable_url: 'https://video.fbcdn.net/sd1.mp4', playable_url_quality_hd: 'https://video.fbcdn.net/hd1.mp4' },
      { id: '2', playable_url: 'https://video.fbcdn.net/sd2.mp4', playable_url_quality_hd: 'https://video.fbcdn.net/hd2.mp4' },
      { id: '3', playable_url_quality_hd: 'https://video.fbcdn.net/hd3_only.mp4' }
    ]
  });
  const fbMultiHook = hook({enabled: 'yes', quality: '360', text: fbMultiPayload});
  const fbMultiRes = await fbMultiHook.context.fetch('https://www.facebook.com/api/graphql/');
  const fbMultiJson = await fbMultiRes.json();
  assert.equal(fbMultiJson.feed[0].playable_url_quality_hd, 'https://video.fbcdn.net/sd1.mp4', 'Video 1 redirects to SD 1');
  assert.equal(fbMultiJson.feed[1].playable_url_quality_hd, 'https://video.fbcdn.net/sd2.mp4', 'Video 2 redirects to SD 2');
  assert.equal(fbMultiJson.feed[2].playable_url_quality_hd, 'https://video.fbcdn.net/hd3_only.mp4', 'Video 3 without SD retains its own HD URL');

  // Regression: NDJSON Facebook GraphQL HD MP4 redirection
  const ndjsonFb = [
    JSON.stringify({ id: 'a', playable_url: 'https://video.fbcdn.net/sdA.mp4', playable_url_quality_hd: 'https://video.fbcdn.net/hdA.mp4' }),
    JSON.stringify({ id: 'b', label: 'metadata' })
  ].join('\n');
  const ndjsonHook = hook({ enabled: 'yes', quality: '360', text: ndjsonFb });
  const ndjsonText = await (await ndjsonHook.context.fetch('https://www.facebook.com/api/graphql/')).text();
  assert.equal(JSON.parse(ndjsonText.split('\n')[0]).playable_url_quality_hd, 'https://video.fbcdn.net/sdA.mp4');

  // Regression: X GraphQL progressive MP4 video_info.variants capping
  const xGraphql = JSON.stringify({
    data: {
      video_info: {
        duration_millis: 15000,
        variants: [
          { bitrate: 432000, content_type: 'video/mp4', url: 'https://video.twimg.com/ext_tw_video/1/pu/vid/avc1/320x568/low.mp4' },
          { bitrate: 832000, content_type: 'video/mp4', url: 'https://video.twimg.com/ext_tw_video/1/pu/vid/avc1/360x640/med.mp4' },
          { bitrate: 2176000, content_type: 'video/mp4', url: 'https://video.twimg.com/ext_tw_video/1/pu/vid/avc1/720x1280/hd.mp4' },
          { content_type: 'application/x-mpegURL', url: 'https://video.twimg.com/ext_tw_video/1/pl/master.m3u8' }
        ]
      }
    }
  });
  const xHook = hook({ enabled: 'yes', quality: '360', text: xGraphql });
  const xJson = await (await xHook.context.fetch('https://x.com/i/api/graphql/abc/TweetDetail')).json();
  const keptMp4s = xJson.data.video_info.variants.filter(v => v.content_type === 'video/mp4');
  assert.equal(keptMp4s.length, 2, 'Must strip 720p MP4 variant while keeping <=360p MP4s');
  assert.ok(!keptMp4s.some(v => v.url.includes('720x1280')));
  assert.ok(xJson.data.video_info.variants.some(v => v.content_type === 'application/x-mpegURL'), 'Must preserve HLS master playlist');

  const xAv1Json = JSON.stringify({
    data: {
      video_info: {
        duration_millis: 12000,
        variants: [
          { bitrate: 150000, content_type: 'video/mp4', url: 'https://video.twimg.com/ext_tw_video/1/pu/vid/av01/456x256/av1.mp4' },
          { bitrate: 350000, content_type: 'video/mp4', url: 'https://video.twimg.com/ext_tw_video/1/pu/vid/avc1/640x360/h264.mp4' },
          { bitrate: 2176000, content_type: 'video/mp4', url: 'https://video.twimg.com/ext_tw_video/1/pu/vid/avc1/1280x720/hd.mp4' }
        ]
      }
    }
  });
  const xAv1Hook = hook({ enabled: 'yes', quality: '360', text: xAv1Json });
  const xAv1Out = await (await xAv1Hook.context.fetch('https://x.com/i/api/graphql/abc/TweetDetail')).json();
  const xAv1Urls = xAv1Out.data.video_info.variants.map(v => v.url);
  assert.deepEqual(xAv1Urls, ['https://video.twimg.com/ext_tw_video/1/pu/vid/avc1/640x360/h264.mp4'], 'Must prefer H.264 over low-res AV1 variant');

  console.log('PASS: Off/default bypass, chunked HLS and UTF-8 JSON, all body readers, clones, bodyUsed, in-flight settings');
})().catch(error => { console.error(error); process.exitCode = 1; });
