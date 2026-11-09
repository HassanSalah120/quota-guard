'use strict';
const assert = require('node:assert/strict');
const Capabilities = require('../core/capabilities.js');

console.log('Testing QuotaGuard Platform Capability Registry (CG-101)...');

// 1. Registry structure
assert.ok(Capabilities.REGISTRY.facebook.feed, 'Facebook feed capabilities must exist');
assert.ok(Capabilities.REGISTRY.facebook.reels, 'Facebook reels capabilities must exist');
assert.ok(Capabilities.REGISTRY.youtube.watch, 'YouTube watch capabilities must exist');
assert.ok(Capabilities.REGISTRY.youtube.shorts, 'YouTube shorts capabilities must exist');
assert.ok(Capabilities.REGISTRY.tiktok.for_you, 'TikTok for_you capabilities must exist');
assert.ok(Capabilities.REGISTRY.x.timeline, 'X timeline capabilities must exist');

// 2. Specific feature assertions
assert.equal(Capabilities.getStatus('youtube', 'watch', 'autoplayBlock'), 'unsupported',
  'YouTube autoplay control must be declared unsupported');
assert.equal(Capabilities.getStatus('facebook', 'feed', 'qualityCeiling'), 'supported',
  'Facebook feed quality ceiling must be supported');
assert.equal(Capabilities.getStatus('youtube', 'watch', 'audioOnly'), 'partial',
  'YouTube watch audioOnly must be partial (fallback to 144p)');
assert.equal(Capabilities.getStatus('facebook', 'reels', 'audioOnly'), 'unsupported',
  'Facebook reels audioOnly must be unsupported');

// 3. Surface detection
assert.equal(Capabilities.detectSurface('facebook', '/reel/123456789'), 'reels');
assert.equal(Capabilities.detectSurface('facebook', '/reels/123456789'), 'reels');
assert.equal(Capabilities.detectSurface('facebook', '/watch/?v=123'), 'watch');
assert.equal(Capabilities.detectSurface('facebook', '/'), 'feed');

assert.equal(Capabilities.detectSurface('youtube', '/shorts/abc123xyz'), 'shorts');
assert.equal(Capabilities.detectSurface('youtube', '/watch?v=abc123xyz'), 'watch');
assert.equal(Capabilities.detectSurface('youtube', '/live/abc'), 'live');
assert.equal(Capabilities.detectSurface('youtube', '/embed/abc'), 'embed');

assert.equal(Capabilities.detectSurface('tiktok', '/@creator/video/123456'), 'creator_profile');
assert.equal(Capabilities.detectSurface('tiktok', '/live'), 'live');
assert.equal(Capabilities.detectSurface('tiktok', '/'), 'for_you');

assert.equal(Capabilities.detectSurface('x', '/user/status/123456789'), 'dedicated_tweet');
assert.equal(Capabilities.detectSurface('x', '/home'), 'timeline');

assert.equal(Capabilities.detectSurface('twitch', '/videos/123456'), 'vod');
assert.equal(Capabilities.detectSurface('twitch', '/channelname'), 'live_stream');

// 4. Fallback for unknown platform / surface
assert.equal(Capabilities.getStatus('unknown_site', 'feed', 'qualityCeiling'), 'unverified');
assert.equal(Capabilities.isFeatureSupported('youtube', 'watch', 'autoplayBlock'), false);
assert.equal(Capabilities.isFeatureSupported('facebook', 'feed', 'autoplayBlock'), true);

console.log('PASS: Platform Capability Registry (CG-101) tests');
