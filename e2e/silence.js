// Runs in a check's page before its own scripts, in the desktop app and in the browser scenarios: whatever the page
// plays goes through `checkedSound`, which can be measured, and then through a gain of 0, so nothing is ever heard.
(() => {
  const connect = AudioNode.prototype.connect;
  const outputs = new WeakMap();
  const output = (ctx) => {
    if (!outputs.has(ctx)) {
      const meter = ctx.createAnalyser();
      const off = ctx.createGain();
      off.gain.value = 0;
      connect.call(meter, off);
      connect.call(off, ctx.destination);
      outputs.set(ctx, meter);
      globalThis.checkedSound = { ctx, meter };
    }
    return outputs.get(ctx);
  };
  AudioNode.prototype.connect = function (to, ...rest) {
    if (!(to instanceof AudioDestinationNode) || this.context instanceof OfflineAudioContext)
      return connect.call(this, to, ...rest);
    connect.call(this, output(this.context));
    return to;
  };
})();
