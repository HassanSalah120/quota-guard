/* One tab stream -> one audible output. Kept separate for real OfflineAudioContext checks. */
(() => {
  'use strict';
  function build(context, source, raw) {
    const filters = [60, 250, 1000, 4000, 12000].map(frequency => {
      const filter = context.createBiquadFilter(); filter.type = 'peaking'; filter.frequency.value = frequency; filter.Q.value = 1; return filter;
    });
    const compressor = context.createDynamicsCompressor();
    compressor.threshold.value = -24; compressor.knee.value = 20; compressor.ratio.value = 4; compressor.attack.value = .005; compressor.release.value = .2;
    const gain = context.createGain();
    // Final dynamics stage protects against boosted peaks; this is not a true-peak mastering limiter.
    const limiter = context.createDynamicsCompressor();
    limiter.threshold.value = -1; limiter.knee.value = 0; limiter.ratio.value = 20; limiter.attack.value = .001; limiter.release.value = .08;
    const nodes = [source, ...filters, compressor, gain, limiter];
    let topology = null;
    function parameter(parameter, value) {
      if (topology === null) {parameter.setValueAtTime(value, context.currentTime); return;}
      parameter.cancelScheduledValues(context.currentTime);
      parameter.setTargetAtTime(value, context.currentTime, .015);
    }
    function configure(raw) {
      const options = QuotaGuardMedia.normalize(raw);
      const nextTopology = `${options.bypass}:${options.compressor}`;
      filters.forEach((filter, index) => parameter(filter.gain, options.eq[index]));
      parameter(gain.gain, options.volume / 100);
      if (topology === nextTopology) return;
      topology = nextTopology;
      for (const node of nodes) node.disconnect();
      if (options.bypass) {source.connect(context.destination); return;}
      const chain = [source, ...filters, ...(options.compressor ? [compressor] : []), gain, limiter, context.destination];
      for (let index = 0; index < chain.length-1; index++) chain[index].connect(chain[index+1]);
    }
    configure(raw);
    return {configure, disconnect() {for (const node of nodes) node.disconnect();}};
  }
  globalThis.QuotaGuardAudio = {build};
})();
