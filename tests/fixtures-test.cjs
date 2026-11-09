'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const YouTubeQuality = require('../youtube-quality.js');
const TikTokQuality = require('../tiktok-quality.js');
const DashQuality = require('../dash-quality.js');
const HlsQuality = require('../hls-quality.js');
const Capabilities = require('../core/capabilities.js');
const PlaybackState = require('../core/playback-state.js');
const Diagnostics = require('../runtime/diagnostic-manager.js');

(async () => {
  console.log('Testing QuotaGuard Compatibility Matrix & Fixtures (CG-105)...');

  // 1. Facebook Feed DASH fixture
  const fbFeedRaw = fs.readFileSync(path.join(__dirname, 'fixtures/facebook/feed-dash.json'), 'utf8');
  const fbFeedJson = JSON.parse(fbFeedRaw);
  const fbFeedManifest = fbFeedJson.data.video.dash_manifest;
  const fbFeedResult = DashQuality.limitDash(fbFeedManifest, '360');
  assert.equal(fbFeedResult.changed, true);
  assert.ok(fbFeedResult.text.includes('width="640" height="360"'));
  assert.ok(!fbFeedResult.text.includes('width="1280" height="720"'));

  await Diagnostics.recordEvent({
    platform: 'facebook',
    surface: 'feed',
    operation: 'manifest_filter',
    outcome: 'success',
    reasonCode: 'DASH_CAPPED_360',
    details: { requested: '360', selected: '360' }
  });

  // 2. Facebook Reel DASH fixture (HD-only -> lowest fallback preserved)
  const fbReelRaw = fs.readFileSync(path.join(__dirname, 'fixtures/facebook/reel-dash.json'), 'utf8');
  const fbReelJson = JSON.parse(fbReelRaw);
  const fbReelManifest = fbReelJson.data.short_form_video_context.playback_video.dash_manifest;
  const fbReelResult = DashQuality.limitDash(fbReelManifest, '360');
  assert.equal(fbReelResult.changed, true);
  assert.equal(fbReelResult.fallbackLowest, true); // 720p lowest retained because 360p was missing
  assert.ok(fbReelResult.text.includes('width="720" height="1280"'));
  assert.ok(!fbReelResult.text.includes('width="1080" height="1920"'));

  // 3. YouTube Watch InnerTube fixture
  const ytWatchRaw = fs.readFileSync(path.join(__dirname, 'fixtures/youtube/watch-innertube.json'), 'utf8');
  const ytWatchResult = YouTubeQuality.limitYouTubeStreamingData(ytWatchRaw, '360');
  assert.equal(ytWatchResult.changed, true);
  assert.equal(ytWatchResult.selected, 360);
  assert.equal(ytWatchResult.data.streamingData.adaptiveFormats.some(f => f.qualityLabel === '720p'), false);
  assert.equal(ytWatchResult.data.streamingData.adaptiveFormats.some(f => f.qualityLabel === '360p'), true);
  assert.equal(ytWatchResult.data.streamingData.adaptiveFormats.some(f => f.mimeType?.startsWith('audio/')), true);

  // 4. YouTube Shorts InnerTube fixture (Portrait 360x640)
  const ytShortsRaw = fs.readFileSync(path.join(__dirname, 'fixtures/youtube/shorts-innertube.json'), 'utf8');
  const ytShortsResult = YouTubeQuality.limitYouTubeStreamingData(ytShortsRaw, '360');
  assert.equal(ytShortsResult.changed, true);
  assert.equal(ytShortsResult.data.streamingData.adaptiveFormats.some(f => f.width === 720), false);
  assert.equal(ytShortsResult.data.streamingData.adaptiveFormats.some(f => f.width === 360), true);

  // 5. TikTok Feed fixture
  const ttFeedRaw = fs.readFileSync(path.join(__dirname, 'fixtures/tiktok/feed-api.json'), 'utf8');
  const ttFeedResult = TikTokQuality.limitTikTok(ttFeedRaw, '540');
  assert.equal(ttFeedResult.changed, true);
  const ttParsed = JSON.parse(ttFeedResult.text);
  assert.equal(ttParsed.item_list[0].video.bitrateInfo.length, 1);
  assert.equal(ttParsed.item_list[0].video.bitrateInfo[0].GearName, 'lower_540_0');

  // 6. X HLS Master Playlist fixture
  const xHlsRaw = fs.readFileSync(path.join(__dirname, 'fixtures/x/master-playlist.m3u8'), 'utf8');
  const xHlsResult = HlsQuality.limit(xHlsRaw, '360');
  assert.equal(xHlsResult.changed, true);
  assert.ok(xHlsResult.text.includes('RESOLUTION=640x360'));
  assert.ok(!xHlsResult.text.includes('RESOLUTION=480x270'));
  assert.ok(!xHlsResult.text.includes('RESOLUTION=1280x720'));

  console.log('PASS: Compatibility Matrix & Fixtures (CG-105) tests');
})();
