'use strict';
const assert = require('node:assert/strict');
const PlaybackState = require('../core/playback-state.js');

console.log('Testing QuotaGuard Playback Verification State Machine (CG-102)...');

// 1. Off state
const stateOff = PlaybackState.resolveState({
  site: 'facebook',
  surface: 'feed',
  settings: { enabled: false, quality: '360' },
  hasVideo: true,
  videoDimensions: { width: 640, height: 360 }
});
assert.equal(stateOff.state, 'off');
assert.equal(stateOff.policy, 'off');
assert.equal(stateOff.pillBadge, 'Off');

// 2. Strict blocked state
const stateBlocked = PlaybackState.resolveState({
  site: 'youtube',
  surface: 'watch',
  settings: { enabled: true, strictBlock: true, quality: '360' },
  hasVideo: true
});
assert.equal(stateBlocked.state, 'blocked');
assert.equal(stateBlocked.policy, 'strict_blocked');
assert.equal(stateBlocked.pillBadge, 'Blocked');

// 3. Compliant state (within ceiling)
const stateCompliant = PlaybackState.resolveState({
  site: 'youtube',
  surface: 'watch',
  settings: { enabled: true, quality: '360' },
  intervention: PlaybackState.INTERVENTION.MANIFEST_FILTERED,
  hasVideo: true,
  videoDimensions: { width: 640, height: 360 }
});
assert.equal(stateCompliant.state, 'verified');
assert.equal(stateCompliant.compliance, true);
assert.equal(stateCompliant.observation, 'within_ceiling');
assert.equal(stateCompliant.actualResolution, 360);
assert.match(stateCompliant.pillBadge, /360p · Capped/);

// 4. Above ceiling state (720p observed with 360p ceiling) - NEVER verified!
const stateAbove = PlaybackState.resolveState({
  site: 'facebook',
  surface: 'reels',
  settings: { enabled: true, quality: '360' },
  intervention: PlaybackState.INTERVENTION.MANIFEST_FILTERED,
  hasVideo: true,
  videoDimensions: { width: 720, height: 1280 }
});
assert.equal(stateAbove.state, 'above');
assert.equal(stateAbove.compliance, false);
assert.equal(stateAbove.observation, 'above_ceiling');
assert.equal(stateAbove.actualResolution, 720);
assert.match(stateAbove.pillBadge, /720p · Above target/);

// 5. Fallback lowest state (e.g. 720p lowest stream preserved because 360p was absent)
const stateLowest = PlaybackState.resolveState({
  site: 'tiktok',
  surface: 'for_you',
  settings: { enabled: true, quality: '540' },
  intervention: PlaybackState.INTERVENTION.FALLBACK_LOWEST,
  hasVideo: true,
  videoDimensions: { width: 720, height: 1280 }
});
assert.equal(stateLowest.state, 'above');
assert.equal(stateLowest.fallbackLowest, true);
assert.match(stateLowest.summary, /Lowest available video stream/);

// 6. Audio-only / Radio Mode with 144p video fallback
const stateAudio = PlaybackState.resolveState({
  site: 'youtube',
  surface: 'watch',
  settings: { enabled: true, quality: 'audio' },
  intervention: PlaybackState.INTERVENTION.PLAYER_PREFERENCE_REQUESTED,
  hasVideo: true,
  videoDimensions: { width: 256, height: 144 }
});
assert.equal(stateAudio.state, 'requested');
assert.equal(stateAudio.audioFallback, true);
assert.equal(stateAudio.actualResolution, 144);
assert.match(stateAudio.summary, /Audio requested; video fallback retained at 144p/);
assert.equal(stateAudio.pillBadge, '144p · Audio mode');

// 7. Video resolution pending
const statePending = PlaybackState.resolveState({
  site: 'x',
  surface: 'timeline',
  settings: { enabled: true, quality: '360' },
  hasVideo: true,
  isPaused: false,
  videoDimensions: { width: 0, height: 0 }
});
assert.equal(statePending.state, 'ready');
assert.equal(statePending.observation, 'resolution_pending');
assert.equal(statePending.actualResolution, null);

// 8. Auto / Site Default
const stateAuto = PlaybackState.resolveState({
  site: 'twitch',
  surface: 'live_stream',
  settings: { enabled: true, quality: 'auto' },
  hasVideo: true,
  videoDimensions: { width: 1920, height: 1080 }
});
assert.equal(stateAuto.state, 'default');
assert.equal(stateAuto.compliance, true);
assert.equal(stateAuto.actualResolution, 1080);
assert.match(stateAuto.pillBadge, /1080p · Auto/);

console.log('PASS: Playback Verification State Machine (CG-102) tests');
