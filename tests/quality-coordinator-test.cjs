const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
let now=0,id=0;const timers=new Map();
class Native {constructor(){this.options=[];this.selected=null;this.busy=false;this.calls=0;this.fail=false;this.offered=[{value:'720p60'},{value:'360p60'},{value:'360p30'},{value:'audio'}];}reset(){this.options=[];}async operate(video,choose,current){this.calls++;this.options=this.offered;if(this.fail)throw Error('menu unavailable');if(!current())throw Error('cancelled');this.selected=choose(this.options);this.note='Native selection; decoded verification remains separate.';}}
const context=vm.createContext({location:{pathname:'/channel'},QuotaGuardStreamQuality:{NativeQuality:Native},setTimeout:(fn,delay)=>{timers.set(++id,{fn,at:now+delay});return id;},clearTimeout:id=>timers.delete(id)});
vm.runInContext(fs.readFileSync('settings.js','utf8'),context);vm.runInContext(fs.readFileSync('quality-coordinator.js','utf8'),context);
const choose=context.QuotaGuardCeiling.choose,Q=context.QuotaGuard;
assert.equal(choose([{value:'720p60'},{value:'360p60'},{value:'360p30'},{value:'audio'}],'480').value,'360p30');
assert.equal(choose([{value:'720p60'},{value:'360p60'}],'160').value,'360p60');
assert.equal(choose([{value:'360p60',bitrate:200},{value:'360p30',bitrate:300}],'360').value,'360p60');
assert.equal(choose([{value:'audio'},{value:'source',bitrate:1}],'360').value,'source');
assert.equal(choose([{value:'audio'},{value:'auto',bitrate:1}],'360'),null);
assert.equal(choose([{value:'360p'}],'audio'),null);
assert.equal(Q.normalize({}, {twitch:{streamQuality:'720p60',volume:60},kick:{streamQuality:'source'}}).twitch.quality,'720');
assert.equal(Q.normalize({}, {kick:{streamQuality:'source'}}).kick.quality,'auto');
assert.equal(Q.normalize({}, {kick:{streamQuality:'audio'}}).kick.quality,'audio');
assert.equal(Q.normalize({twitch:{quality:'480'}}, {twitch:{streamQuality:'720p60'}}).twitch.quality,'480');
assert.equal(Q.normalize().twitch.pauseOffscreen,false);
assert.equal(Q.normalize({}, {kick:{streamQuality:'240p30'}}).kick.quality,'240','Legacy numeric ceilings are preserved even between preset options');
async function tick(delta){const end=now+delta;while(true){const entry=[...timers].filter(([,t])=>t.at<=end).sort((a,b)=>a[1].at-b[1].at)[0];if(!entry)break;const [key,t]=entry;now=t.at;timers.delete(key);t.fn();await Promise.resolve();await Promise.resolve();}now=end;}
(async()=>{
 const video={isConnected:true,currentSrc:'blob:test',videoWidth:1280,videoHeight:720};const c=new context.QuotaGuardQualityCoordinator('twitch');
 c.adapter.fail=true;c.update(video,Q.normalize().twitch);await tick(499);assert.equal(c.attempts,0);await tick(1);assert.equal(c.attempts,1);await tick(1000);assert.equal(c.attempts,2);await tick(1500);assert.equal(c.attempts,3);assert.equal(c.state,'failed');await tick(20000);assert.equal(c.attempts,3);
 c.adapter.fail=false;c.retry();await tick(500);assert.equal(c.adapter.selected,'360p30');assert.equal(c.state,'applied');
 c.update(video,{...Q.normalize().twitch,enabled:false});await tick(5000);assert.equal(c.attempts,0);assert.equal(c.state,'idle');
 c.update(video,{...Q.normalize().twitch,quality:'auto'});await tick(5000);assert.equal(c.attempts,0);
 c.update(video,Q.normalize().twitch);c.update(video,{...Q.normalize().twitch,enabled:false});const calls=c.adapter.calls;await tick(5000);assert.equal(c.adapter.calls,calls,'Off cancels pending operations');
 c.update(video,Q.normalize().twitch);await tick(500);context.location.pathname='/next';c.update(video,Q.normalize().twitch);assert.equal(c.attempts,0);await tick(500);assert.equal(c.attempts,1);
 context.document = { documentElement: { getAttribute: k => k === 'data-qg-quality-applied' ? '360p HLS cap applied' : '' } };
 const k = new context.QuotaGuardQualityCoordinator('kick');
 k.adapter.fail = true;
 k.update({isConnected:true,currentSrc:'blob:kick',videoWidth:640,videoHeight:360}, Q.normalize().kick);
 await tick(500);
 assert.equal(k.state, 'applied', 'Kick HLS-enforced playback must report applied instead of native menu failure');
 console.log('PASS: Ceiling selection, fps/bitrate ties, source/audio classification, migration precedence, 500/1500/3000 retries, retry/Off/Auto cancellation and channel revisions');
})().catch(error=>{console.error(error);process.exitCode=1;});
