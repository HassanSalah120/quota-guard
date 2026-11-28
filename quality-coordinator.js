/* Native rendition policy. Only decoded dimensions establish a verified cap. */
(() => {
  'use strict';
  function choose(options, ceiling) {
    if (ceiling === 'audio') return options.find(item => item.value === 'audio') || null;
    const videos = options.map(item => {
      const match = /^(\d{3,4})p(\d{2,3})?$/.exec(item.value);
      return match ? {...item, height:Number(match[1]), fps:match[2] ? Number(match[2]) : Infinity} : null;
    }).filter(Boolean);
    // An explicitly labelled Source is still a video rendition when it is the
    // only offered video choice. Its resolution remains unknown until decoded.
    if(!videos.length)return options.find(item=>item.value==='source') || null;
    const eligible = videos.filter(item => item.height <= Number(ceiling));
    return (eligible.length ? eligible : videos).sort((a,b) =>
      (eligible.length ? b.height-a.height : a.height-b.height) ||
      (a.bitrate ?? Infinity)-(b.bitrate ?? Infinity) || a.fps-b.fps)[0] || null;
  }
  class Coordinator {
    constructor(site) {
      this.site = site;
      this.adapter = new QuotaGuardStreamQuality.NativeQuality(site);
      this.video=null; this.revision=0; this.timers=[]; this.attempts=0; this.state='idle'; this.note='';
    }
    cancel() {this.revision++; this.timers.forEach(clearTimeout); this.timers=[];}
    update(video, settings) {
      const key = [location.pathname,video?.currentSrc || video?.src || '',settings.enabled,settings.strictBlock,settings.quality].join('|');
      if(video!==this.video || key!==this.key) {
        this.cancel(); this.video=video; this.key=key; this.settings={...settings};
        this.adapter.reset(); this.attempts=0; this.note=''; this.wasWithin=false;
        this.schedule();
      }
      const resolution=Math.min(video?.videoWidth || 0,video?.videoHeight || 0);
      const within=resolution>0 && resolution<=Number(settings.quality);
      if(this.wasWithin && !within && resolution && this.state==='applied') this.retry();
      this.wasWithin=within;
    }
    schedule() {
      const s=this.settings;
      if(!this.video || !s?.enabled || s.strictBlock || s.quality==='auto') {this.state='idle';return;}
      this.state='pending';
      const revision=this.revision;
      for(const delay of [500,1500,3000]) this.timers.push(setTimeout(()=>this.attempt(revision),delay));
    }
    async attempt(revision) {
      if(revision!==this.revision || !this.video?.isConnected) return;
      // A preceding menu operation may still be waiting for a portal to render.
      if(this.adapter.busy) {this.timers.push(setTimeout(()=>this.attempt(revision),100));return;}
      if(this.attempts>=3) return;
      const resolution=Math.min(this.video.videoWidth || 0,this.video.videoHeight || 0);
      if(this.state==='applied' && resolution>0 && resolution<=Number(this.settings.quality))return;
      const appliedAttr = typeof document !== 'undefined' ? document.documentElement?.getAttribute('data-qg-quality-applied') || '' : '';
      const hlsApplied = this.site === 'kick' && /HLS cap applied|Radio mode/i.test(appliedAttr);
      if (hlsApplied && resolution > 0 && resolution <= Number(this.settings.quality)) {
        this.state = 'applied';
        this.note = 'Enforced via HLS manifest filtering.';
        return;
      }
      this.attempts++;
      const current=()=>revision===this.revision && this.video?.isConnected;
      try {
        await this.adapter.operate(this.video, options => {
          const target=choose(options,this.settings.quality);
          if(!target) throw new Error(this.settings.quality==='audio' ? 'This player does not offer audio only.' : 'No video rendition with a reported resolution was found.');
          return target.value;
        },current);
        if(!current())return;
        this.state='applied'; this.note=this.adapter.note;
      } catch(error) {
        if(!current())return;
        if (hlsApplied) {
          this.state = 'applied';
          this.note = 'Enforced via HLS manifest filtering.';
          return;
        }
        this.state=this.attempts>=3?'failed':'pending'; this.note=error.message;
      }
    }
    retry() {this.cancel();this.attempts=0;this.schedule();}
    status() {
      const resolution=Math.min(this.video?.videoWidth || 0,this.video?.videoHeight || 0);
      const canRetry=this.state==='failed' || (this.state==='applied' && this.attempts>=3 && resolution>Number(this.settings?.quality));
      return {state:this.state,attempts:this.attempts,canRetry,available:this.adapter.options,selected:this.adapter.selected,note:this.note,transferVerified:false};
    }
  }
  globalThis.QuotaGuardQualityCoordinator=Coordinator;
  globalThis.QuotaGuardCeiling={choose};
})();
