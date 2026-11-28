import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {launch, root, waitFor} from '../scripts/lib/browser.mjs';
const browser=await launch({extension:true});
try {
  let worker;
  await waitFor(async () => {
    const targets = await browser.targets();
    for (const target of targets) {
      if (target.type === 'service_worker' && target.url.endsWith('/background.js')) {
        try {
          const s = await browser.connect(target);
          const manifest = await s.eval('chrome.runtime?.getManifest?.()');
          s.close();
          if (manifest?.name?.includes('QuotaGuard')) {
            worker = target;
            return true;
          }
        } catch (_) {}
      }
    }
    return false;
  }, 'QuotaGuard extension');
  const page=await browser.page();
  await page.send('Page.navigate',{url:worker.url.replace('background.js','sidepanel.html')});
  await waitFor(()=>page.eval("document.readyState==='complete'"),'panel');
  for(const name of ['media-settings.js','audio-engine.js'])await page.eval(fs.readFileSync(path.join(root,name),'utf8'));
  const result=await page.eval(`(async()=>{
    async function measure(options) {
      const context=new OfflineAudioContext(1,48000,48000);
      const source=context.createOscillator();source.frequency.value=1000;
      const quiet=context.createGain();quiet.gain.value=.05;source.connect(quiet);
      const graph=QuotaGuardAudio.build(context,quiet,options);
      source.start();const buffer=await context.startRendering();const data=buffer.getChannelData(0).slice(10000,30000);
      return Math.sqrt(data.reduce((sum,value)=>sum+value*value,0)/data.length);
    }
    return {flat:await measure({}),half:await measure({volume:50}),boost:await measure({volume:200}),mute:await measure({volume:0}),bypass:await measure({volume:0,bypass:true}),eq:await measure({eq:[0,0,6,0,0]})};
  })()`);
  assert.ok(result.boost/result.flat>1.9 && result.boost/result.flat<2.1);
  assert.equal(result.mute,0);
  assert.ok(Math.abs(result.half/result.flat-.5)<.01,'50% volume must halve sample amplitude');
  assert.ok(Math.abs(result.bypass-(.05/Math.sqrt(2)))<.0001);
  assert.ok(result.eq/result.flat>1.8);
  console.log('PASS: Real Web Audio output — 200% gain, mute, bypass and +6 dB EQ change samples',result);
  const sw=await browser.connect(worker);
  const hasOffscreen = await sw.eval("typeof chrome !== 'undefined' && typeof chrome.offscreen !== 'undefined'");
  if (hasOffscreen) {
    const reply=await sw.eval(`(async()=>{
      await chrome.offscreen.createDocument({url:'offscreen.html',reasons:['USER_MEDIA'],justification:'Verify local audio processor messaging'});
      return chrome.runtime.sendMessage({target:'qg-offscreen',action:'status',tabId:123});
    })()`);
    assert.equal(reply?.ok,true,'Worker -> offscreen status must respond');
    assert.equal(reply.active,false);
    await sw.eval('chrome.offscreen.closeDocument()');
    console.log('PASS: Actual worker -> offscreen message authentication and status');
  } else {
    console.log('SKIP: chrome.offscreen not exposed in this browser test harness');
  }
  // Controlled tab-status fixture exercises real panel controls and DOM rendering.
  await page.eval(`(()=>{
    window.fixture={ok:true,site:'facebook',selected:'1',selection:'auto',videos:[{id:'1',label:'Video 1 · 540×960 · playing'}],playback:{rate:1,muted:false,seekable:true,pip:true,loop:null}};
    window.fixtureAudio=false;window.fixtureCommands=[];window.connectionRecovered=false;window.audioConfigs=[];
    if (typeof chrome === 'undefined') window.chrome = {};
    if (!chrome.tabs) chrome.tabs = {};
    if (!chrome.runtime) chrome.runtime = {};
    chrome.tabs.query=async()=>[{id:123,url:'https://www.facebook.com/reel/test'}];
    chrome.tabs.sendMessage=async(id,message)=>{
      if(!window.connectionRecovered)throw new Error('Could not establish connection. Receiving end does not exist.');
      if(message.type==='qg-tools-command'){
        fixtureCommands.push(message);if(message.action==='speed')fixture.playback.rate=message.value;
        if(message.action==='mute')fixture.playback.muted=!fixture.playback.muted;
        if(message.action==='catch-up'){fixture.playback.catchingUp=!fixture.playback.catchingUp;fixture.playback.autoSyncActive=false;fixture.playback.catchUpRate=1.1;fixture.playback.rate=fixture.playback.catchingUp?1.1:1;}
        if(message.action==='sync-live'){fixture.playback.catchingUp=!fixture.playback.catchingUp;fixture.playback.autoSyncActive=false;fixture.playback.catchUpRate=3;fixture.playback.rate=fixture.playback.catchingUp?3:1;}
        if(message.action==='configure'){const auto=!!message.preferences?.autoSync;fixture.playback.autoSyncActive=auto;fixture.playback.catchingUp=auto;fixture.playback.catchUpRate=auto?3:null;fixture.playback.rate=auto?3:1;}
      }return fixture;
    };
    chrome.runtime.sendMessage=async message=>{
      if(message.type==='qg-tools-connect'){window.connectionRecovered=true;return {ok:true};}
      if(message.type==='qg-audio'&&message.action==='configure')window.audioConfigs.push(message.preferences);
      if(message.type==='qg-tools-save'){const cur=(await chrome.storage.local.get('mediaTools')).mediaTools||{};await chrome.storage.local.set({mediaTools:{...cur,[fixture.site]:message.preferences}});return {ok:true};}
      if(message.action==='start')fixtureAudio=true;if(message.action==='stop')fixtureAudio=false;
      return {ok:true,active:fixtureAudio};
    };
  })()`);
  try {
    await waitFor(()=>page.eval("document.getElementById('audio')?.disabled===false"),'panel connected');
  } catch(e) {
    console.log('Status is:', await page.eval("document.getElementById('status')?.textContent"));
    console.log('Error is:', await page.eval("document.getElementById('error')?.textContent"));
    throw e;
  }
  assert.equal(await page.eval('window.connectionRecovered'),true,'Missing content receiver must trigger reconnect');
  assert.equal(await page.eval("document.querySelector('canvas')===null && !document.body.textContent.includes('WebGPU') && !document.body.textContent.includes('RTX')"),true);
  await page.eval("document.getElementById('audio').click()");
  await waitFor(()=>page.eval("document.getElementById('audio-badge').textContent==='Active'"),'audio active');
  await page.eval("const preset=document.getElementById('preset');preset.value='speech';preset.dispatchEvent(new Event('change'));");
  await waitFor(()=>page.eval("document.getElementById('compressor').checked && !document.getElementById('preset').disabled"),'speech saved');
  assert.equal(await page.eval("document.getElementById('eq-0').value"),'-4');
  await page.eval("const volume=document.getElementById('volume');volume.value='25';volume.dispatchEvent(new Event('input'));");
  await waitFor(()=>page.eval('window.audioConfigs.at(-1)?.volume===25'),'volume applied during input without releasing slider');
  await page.eval("document.getElementById('volume').value='0';document.getElementById('volume').dispatchEvent(new Event('change'));document.getElementById('volume').value='175';document.getElementById('volume').dispatchEvent(new Event('change'));");
  await waitFor(()=>page.eval('window.audioConfigs.at(-1)?.volume===175'),'latest volume retained after rapid changes');
  assert.equal(await page.eval("(async()=>(await chrome.storage.local.get('mediaTools')).mediaTools.facebook.volume)()"),175);
  await page.eval("document.getElementById('volume-number').value='67';document.getElementById('volume-number').dispatchEvent(new Event('change'));");
  await waitFor(()=>page.eval('window.audioConfigs.at(-1)?.volume===67'),'precise numeric volume');
  await page.eval("document.getElementById('volume-normal').click()");
  await waitFor(()=>page.eval('window.audioConfigs.at(-1)?.volume===100'),'one-click normal volume');
  await page.eval("const speed=document.getElementById('speed');speed.value='2';speed.dispatchEvent(new Event('change'));");
  await waitFor(()=>page.eval('window.fixture.playback.rate===2'),'speed changed');
  await page.eval('window.fixture.playback.rate=1');
  await waitFor(()=>page.eval("document.getElementById('speed').value==='1'"),'actual speed synchronized');
  await page.send('Emulation.setDeviceMetricsOverride',{width:400,height:1100,deviceScaleFactor:1,mobile:false});
  const bounds=await page.eval('({width:innerWidth,scroll:document.documentElement.scrollWidth})');
  assert.equal(bounds.width,bounds.scroll,'Panel must fit its width');
  fs.mkdirSync(path.join(root,'scratch'),{recursive:true});
  const shot=await page.send('Page.captureScreenshot',{format:'png',captureBeyondViewport:true});
  fs.writeFileSync(path.join(root,'scratch/audio-playback-panel.png'),Buffer.from(shot.data,'base64'));
  await page.eval(`(()=>{
    chrome.tabs.query=async()=>[{id:123,url:'https://kick.com/example'}];
    fixture.site='kick';fixture.playback.live=true;fixture.playback.liveEdge=140;fixture.playback.time=110;
    fixture.playback.diagnostics={width:1280,height:720,nativeVolume:0,bufferAhead:6,behindEdge:30,seekWindow:40,droppedFrames:3,totalFrames:100};
  })()`);
  await waitFor(()=>page.eval("document.getElementById('catch-up').hidden===false && document.getElementById('sync-live').hidden===false && document.getElementById('auto-sync-wrap').hidden===false"),'live toolbox visible');
  assert.ok((await page.eval("document.getElementById('source-audio').textContent")).includes('0%'));
  assert.ok((await page.eval("document.getElementById('live-position').textContent")).includes('30.0s'));
  await page.eval("(()=>{const el=document.getElementById('auto-sync');el.checked=true;el.dispatchEvent(new Event('change'));})()");
  await waitFor(()=>page.eval("document.getElementById('live-position').textContent.includes('Smart sync 3×')"),'smart auto-sync active status');
  assert.equal(await page.eval("(async()=>(await chrome.storage.local.get('mediaTools')).mediaTools.kick?.autoSync)()"), true);
  await page.eval("(()=>{const el=document.getElementById('auto-sync');el.checked=false;el.dispatchEvent(new Event('change'));})()");
  await waitFor(()=>page.eval("!document.getElementById('live-position').textContent.includes('Smart sync')"),'smart auto-sync disabled');
  await page.eval("document.getElementById('sync-live').click()");
  await waitFor(()=>page.eval("document.getElementById('sync-live').textContent==='Stop 3× sync'"),'fast sync button state');
  await page.eval("document.getElementById('sync-live').click()");
  await waitFor(()=>page.eval("document.getElementById('sync-live').textContent==='Fix delay · 3×'"),'fast sync stop state');
  await page.eval("document.getElementById('catch-up').click()");
  await waitFor(()=>page.eval("document.getElementById('catch-up').textContent==='Stop catch-up'"),'catch-up button state');
  await page.eval("document.getElementById('diagnostics').parentElement.open=true");
  const liveShot=await page.send('Page.captureScreenshot',{format:'png',captureBeyondViewport:true});
  fs.writeFileSync(path.join(root,'scratch/streaming-tools-panel.png'),Buffer.from(liveShot.data,'base64'));
  console.log('PASS: Audio/playback panel fixture — no GPU UI, active state, Speech preset, speed changes, actual-rate sync and 400px layout');
  for(const site of ['twitch','kick']) {
    const popup=await browser.page();await popup.send('Page.enable');
    await popup.send('Page.addScriptToEvaluateOnNewDocument',{source:`document.addEventListener('readystatechange',()=>{if(document.readyState==='interactive')chrome.tabs.query=async()=>[{id:123,url:'https://${site}.com/test'}];});` .replace('twitch.com','twitch.tv')});
    await popup.send('Page.navigate',{url:worker.url.replace('background.js','popup.html')});
    await waitFor(()=>popup.eval("document.getElementById('site-title')?.textContent.toLowerCase()==='"+site+"'").catch(()=>false),'shared streaming popup');
    assert.equal(await popup.eval("document.getElementById('site-panel').hidden"),false);
    await popup.eval(`(()=>{
      chrome.tabs.sendMessage=async()=>({site:'${site}',enabled:true,requestedQuality:'360',actualResolution:720,state:'above',quality:'720p · Above target',enforcement:{state:'failed',note:'No lower rendition offered.'}});
    })()`);
    await waitFor(()=>popup.eval("document.getElementById('actual-quality').textContent==='720p'"),'actual shared reading');
    assert.equal(await popup.eval("document.getElementById('target-quality').textContent"),'360p');
    assert.equal(await popup.eval("document.getElementById('quality').options.length"),8);
    assert.equal(await popup.eval("document.getElementById('quality-retry').hidden"),false);
    const enabled=await popup.eval("document.querySelector('[data-setting=enabled]').checked");assert.equal(enabled,true);
    await popup.send('Emulation.setDeviceMetricsOverride',{width:400,height:600,deviceScaleFactor:1,mobile:false});
    const capture=await popup.send('Page.captureScreenshot',{format:'png'});
    fs.writeFileSync(path.join(root,`scratch/${site}-popup.png`),Buffer.from(capture.data,'base64'));
  }
  console.log('PASS: Twitch/Kick use shared core popup, eight ceilings, actual/requested separation and explicit retry');
} finally {await browser.close();}


