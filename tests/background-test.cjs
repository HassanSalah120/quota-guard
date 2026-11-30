'use strict';
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const dir = path.join(__dirname, '..');
const event = () => ({listeners: [], addListener(fn, filter) { this.listeners.push(fn); this.filter = filter; }});
const data = {mediaTools:{twitch:{streamQuality:'720p60',volume:63,eq:[1,2,3,4,5]},kick:{streamQuality:'audio'}},settings:{kick:{quality:'480'}}};
let rules=[];
const messages = [];
const manifest = JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8'));
const chrome = {
  runtime: {id: 'qg-test-id', onInstalled: event(), onStartup: event(), onMessage: event(), getURL: p => 'chrome-extension://test/' + p, getManifest: () => manifest},
  storage: {onChanged: event(), session: {
    get: async key => ({ [key]: structuredClone(data[key]) }),
    set: async values => { for (const [key, value] of Object.entries(values)) data[key] = structuredClone(value); }
  }, local: {
    get: async key => Object.fromEntries((Array.isArray(key)?key:[key]).map(k=>[k,structuredClone(data[k])])),
    set: async values => { for (const [key, value] of Object.entries(values)) data[key] = structuredClone(value); }
  }},
  declarativeNetRequest: {updateDynamicRules: async value => {rules=value.addRules;}},
  action: {setBadgeText() {}, setTitle() {}},
  tabs: {onRemoved: event(), sendMessage: async (tab, message) => messages.push({tab, ...message})},
  webRequest: Object.fromEntries(['onBeforeRequest', 'onResponseStarted', 'onCompleted', 'onErrorOccurred'].map(key => [key, event()]))
};
const context = vm.createContext({chrome, console, URL});
context.importScripts = file => vm.runInContext(fs.readFileSync(path.join(dir, file), 'utf8'), context);
vm.runInContext(fs.readFileSync(path.join(dir, 'background.js'), 'utf8'), context);
function send(message, sender) { return new Promise(resolve => chrome.runtime.onMessage.listeners.forEach(listener => listener(message, sender, resolve))); }
const sender = {id: 'qg-test-id', url: 'https://x.com/video', tab: {id: 1}};

(async () => {
  await Promise.all(Array.from({length: 40}, () => send({type: 'qg-stat', field: 'videosCapped'}, sender)));
  assert.equal(data.settings.twitch.quality,'720');assert.equal(data.settings.kick.quality,'480');assert.equal(data.mediaTools.twitch.volume,63);
  assert.equal(data.activity.x.videosCapped, 40, 'Concurrent tabs must not lose increments');
  await Promise.all([
    send({type: 'qg-setting', site: 'x', key: 'quality', value: '240'}, sender),
    send({type: 'qg-setting', site: 'x', key: 'preventPreload', value: false}, sender)
  ]);
  assert.equal(data.settings.x.quality, '240');
  assert.equal(data.settings.x.preventPreload, true, 'Content scripts can only mutate quality, not enabled/preload/strictBlock');
  assert.equal((await send({type: 'qg-setting', site: 'x', key: 'strictBlock', value: true}, sender)).ok, false);
  assert.equal((await send({type: 'qg-setting', site: 'x', key: 'quality', value: '240'}, {id: 'other-ext', url: 'https://x.com/video'})).ok, false);
  assert.equal((await send({type: 'qg-setting', site: 'facebook', key: 'enabled', value: false}, sender)).ok, false);
  assert.equal((await send({type: 'qg-stat', field: 'mbSavedEst'}, sender)).ok, false);
  assert.equal((await send({type: 'qg-stat', field: 'videosCapped'}, {id: 'qg-test-id', url: 'https://unrelated.example'})).ok, false);
  assert.equal((await send({type: 'qg-setting', site: 'x', key: 'quality', value: 'garbage'}, sender)).ok, false);
  assert.equal(context.QuotaGuard.normalize({twitch: {quality: '000'}}).twitch.quality, '360', 'Sub-144p numeric strings must be rejected');

  assert.equal((await send({type: 'qg-badge-position', position: {x: 1.4, y: -0.2}}, sender)).ok, true);
  assert.deepEqual(data.badgePositions, {x: {x: 1, y: 0}}, 'Badge position must persist normalized and clamped per sender site');
  assert.equal((await send({type: 'qg-badge-position', position: {x: 'bad', y: 0.5}}, sender)).ok, false);
  assert.equal((await send({type: 'qg-badge-position', position: {x: 0.5, y: 0.5}}, {id: 'other-ext', url: 'https://x.com/video'})).ok, false);
  assert.equal((await send({type: 'qg-badge-position', position: {x: 0.5, y: 0.5}}, {id: 'qg-test-id', url: 'https://unrelated.example'})).ok, false);
  assert.equal((await send({type: 'qg-badge-position', position: null}, sender)).ok, true);
  assert.deepEqual(data.badgePositions, {}, 'Null badge position clears stored site override');

  assert.equal((await send({type: 'qg-diag-record', event: {operation: 'manifest_filter', outcome: 'success', reasonCode: 'TEST_RELAY'}}, sender)).ok, true);
  assert.equal(data.qg_diagnostics?.length, 1, 'Diagnostics relay must persist into session storage');
  assert.equal(data.qg_diagnostics[0].platform, 'x');
  assert.equal((await send({type: 'qg-diag-record', event: {operation: 'manifest_filter'}}, {id: 'qg-test-id', url: 'https://unrelated.example'})).ok, false);

  const popup={id: 'qg-test-id', url:chrome.runtime.getURL('popup.html')};
  await Promise.all([send({type:'qg-setting',site:'twitch',key:'quality',value:'360'},popup),send({type:'qg-setting',site:'kick',key:'strictBlock',value:true},popup)]);
  assert.equal(data.settings.twitch.quality,'360');assert.equal(data.settings.kick.strictBlock,true);assert.equal(data.mediaTools.twitch.volume,63);
  chrome.storage.onChanged.listeners.forEach(fn=>fn({settings:{newValue:data.settings}},'local'));
  await new Promise(resolve=>setImmediate(resolve));
  const rule=rules.find(rule=>rule.id===1701);assert.ok(rule);assert.deepEqual(Array.from(rule.condition.initiatorDomains),['kick.com']);assert.deepEqual(Array.from(rule.condition.requestDomains),['live-video.net']);
  const filter=new RegExp(rule.condition.regexFilter);assert.ok(filter.test('https://edge.live-video.net/channel/segment.ts?token=example'));assert.equal(filter.test('https://edge.live-video.net/chat/messages'),false);
  const before = chrome.webRequest.onBeforeRequest.listeners[0];
  const response = chrome.webRequest.onResponseStarted.listeners[0];
  function headers(id, url, statusCode, values) {
    before({requestId: id, tabId: 1, url});
    response({requestId: id, tabId: 1, url, statusCode, type: 'media', responseHeaders: Object.entries(values).map(([name, value]) => ({name, value}))});
  }
  headers('a', 'https://video.twimg.com/full.mp4', 200, {'Content-Type': 'video/mp4', 'Content-Length': '5000000'});
  assert.equal(messages.at(-1).bytes, 5000000);
  headers('b', 'https://video.twimg.com/range.mp4', 206, {'Content-Range': 'bytes 0-1023/9000000', 'Content-Length': '1024'});
  assert.equal(messages.at(-1).bytes, 9000000, 'Partial responses report full resource size, not chunk length');
  const known = messages.length;
  headers('c', 'https://video.twimg.com/unknown.mp4', 206, {'Content-Length': '1024'});
  headers('d', 'https://video.twimg.com/chunk.mp4?range=0-1023', 200, {'Content-Length': '1024'});
  headers('e', 'https://video.twimg.com/unknown.mp4', 200, {});
  assert.equal(messages.length, known, 'Missing sizes and partial lengths must never become guessed totals');
  assert.ok(!chrome.webRequest.onResponseStarted.filter.urls.includes('*://*/*'));
  console.log('PASS: Concurrent activity/settings, sender validation, exact full/range sizes, unknown-size handling, scoped requests');
})().catch(error => { console.error(error); process.exitCode = 1; });
