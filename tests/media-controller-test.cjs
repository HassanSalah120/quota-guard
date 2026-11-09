'use strict';
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const assert = require('node:assert/strict');
class Video extends EventTarget {
  constructor(src) {super(); Object.assign(this, {src, currentSrc: src, isConnected: true, paused: false, playbackRate: 1, defaultPlaybackRate: 1, videoWidth: 640, videoHeight: 360, currentTime: 0, duration: 60, seekable: {length: 1, start: () => 0, end: () => 60}});}
  getBoundingClientRect() {return {width: 640, height: 360, bottom: 360, right: 640, top: 0, left: 0};}
}
const first = new Video('first.mp4'), second = new Video('second.mp4'); second.paused = true;
let list = [first, second], listener, tick;
const host = process.env.QG_TEST_HOST || 'facebook.com';
const context = vm.createContext({console, location: {hostname: host}, innerWidth: 1280, innerHeight: 720,
  getComputedStyle: () => ({visibility: 'visible', display: 'block'}),
  document: {querySelectorAll: () => list, createElement: () => ({style: {}, addEventListener() {}, remove() {}})},
  window: {addEventListener() {}}, setInterval: fn => {tick = fn;}, clearInterval() {},
  chrome: {runtime: {id: 'test', getURL: file => 'chrome-extension://test/'+file, onMessage: {addListener: fn => {listener=fn;}}}, storage: {local: {get: async () => ({})}}}
});
for (const name of ['settings.js', 'media-settings.js', 'media-controller.js']) vm.runInContext(fs.readFileSync(path.join(__dirname, '..', name), 'utf8'), context);
function send(action, extra = {}) {
  let result;
  listener({type: 'qg-tools-command', action, ...extra}, {id:'test', url:'chrome-extension://test/sidepanel.html'}, value => {result=value;});
  assert.equal(result.ok, true, result.error); return result;
}
(async () => {
  await new Promise(resolve=>setImmediate(resolve));
  send('speed', {value:2}); assert.equal(first.playbackRate,2);
  tick(); assert.equal(first.playbackRate,2,'Same video keeps explicitly chosen speed');
  first.paused=true; second.paused=false; tick();
  assert.equal(first.playbackRate,2,'Leaving video preserves chosen speed');
  assert.equal(second.playbackRate,2,'New video inherits chosen speed');
  send('speed',{value:1.5}); second.currentSrc='third.mp4'; tick();
  assert.equal(second.playbackRate,1.5,'A reused element with a different URL keeps chosen speed');
  send('speed',{value:3}); second.dispatchEvent(new Event('loadstart'));
  assert.equal(second.playbackRate,3,'A reused MediaSource URL keeps chosen speed on loadstart');
  assert.equal(second.defaultPlaybackRate,3);
  second.playbackRate=1; second.dispatchEvent(new Event('play'));
  assert.equal(second.playbackRate,3,'Playback reapplies the chosen speed');
  assert.equal(send('clear-loop').playback.rate,3,'Reported rate matches player');
  send('speed',{value:1});
  first.paused=false; second.paused=true; tick();
  assert.equal(first.playbackRate,1,'Explicit reset to normal carries to other videos');
  first.paused=true; second.paused=false; tick();
  send('seek',{value:10}); assert.equal(second.currentTime,10);
  send('loop-a'); send('seek',{value:10}); send('loop-b');
  second.currentTime=21; second.dispatchEvent(new Event('timeupdate')); assert.equal(second.currentTime,10,'Loop returns to start');
  send('clear-loop'); send('mute'); assert.equal(second.muted,true);
  second.seekable={length:0};
  let rejected;
  listener({type:'qg-tools-command',action:'seek',value:10},{id:'test',url:'chrome-extension://test/sidepanel.html'},value=>{rejected=value;});
  assert.equal(rejected.ok,false,'Non-seekable videos reject seek');
  assert.equal(send('select',{id:'1'}).selection,'1','Manual selection is reported to the panel');
  if (host !== 'facebook.com') {
    first.duration=Infinity; first.currentTime=110;
    let start=100, end=140;
    first.seekable={length:1,start:()=>start,end:()=>end};
    assert.equal(send('clear-loop').playback.live,true);
    first.paused=false;
    first.buffered={length:1,start:()=>105,end:()=>125};
    first.getVideoPlaybackQuality=()=>({droppedVideoFrames:3,totalVideoFrames:100});
    const metrics=send('clear-loop').playback.diagnostics;
    assert.equal(metrics.behindEdge,30);assert.equal(metrics.bufferAhead,15);assert.equal(metrics.seekWindow,40);assert.equal(metrics.droppedFrames,3);
    assert.equal(send('catch-up').playback.catchingUp,true);assert.equal(first.playbackRate,1.1);
    send('catch-up');assert.equal(first.playbackRate,1);
    send('catch-up');first.paused=true;tick();assert.equal(first.playbackRate,1,'Pausing stops explicit catch-up');
    first.paused=false;send('catch-up');first.currentTime=139;tick();
    assert.equal(send('clear-loop').playback.catchingUp,false,'Catch-up releases near live edge');
    first.currentTime=110;
    send('speed',{value:2});assert.equal(first.playbackRate,2,'Live catch-up behind edge');
    first.currentTime=139;tick();assert.equal(first.playbackRate,1,'Live catch-up stops at edge');
    first.playbackRate=1.05;tick();assert.equal(first.playbackRate,1.05,'Native live catch-up is not overwritten after release');
    first.currentTime=110;send('loop-a');first.currentTime=120;send('loop-b');
    start=115;first.currentTime=121;first.dispatchEvent(new Event('timeupdate'));
    assert.equal(send('clear-loop').playback.loop,null,'Expired DVR loop cleared');
    send('go-live');assert.equal(first.currentTime,139.5);assert.equal(first.playbackRate,1);
    first.seekable={length:0};assert.equal(send('clear-loop').playback.seekable,false);
    console.log('PASS: '+host+' live diagnostics, gentle catch-up/cancel/pause/edge release, Go live and expired loops');
  }
  console.log('PASS: Sticky speed across videos, reused sources, loadstart/play, explicit normal-speed reset and actual-rate reporting');
  if (!process.env.QG_TEST_HOST) {
    const {spawnSync}=require('node:child_process');
    for (const hostname of ['twitch.tv','kick.com']) {
      const result=spawnSync(process.execPath,[__filename],{env:{...process.env,QG_TEST_HOST:hostname},stdio:'inherit'});
      assert.equal(result.status,0,hostname+' checks must pass');
    }
  }
})().catch(error=>{console.error(error);process.exitCode=1;});
