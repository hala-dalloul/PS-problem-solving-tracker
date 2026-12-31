(() => {
  'use strict';
  const canvas = document.getElementById('aqua-flow');
  const context = canvas.getContext('2d');
  if (!context) return;

  const root = document.documentElement;
  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  let width, height, dark, tint, line;
  let frame = 0;
  let elapsed = 0;
  let previous = 0;

  function drawRibbon(time, opposite) {
    const narrow = width < 770;
    const span = Math.min(width * (narrow ? .75 : .62), 960);
    const depth = Math.min(height * (narrow ? .76 : .81), 940);
    const phase = time * .33 + (opposite ? 2.2 : 0);
    const sway = Math.sin(phase);
    const swell = Math.cos(phase * .73);
    const count = narrow ? 21 : 32;
    context.save();
    if (opposite) {
      context.translate(width, height);
      context.rotate(Math.PI);
    }
    context.scale(span, depth);
    const ink = context.createLinearGradient(0, 0, 1, 0);
    const edge = narrow ? .065 : Math.max(.06,(width - 1140) / (2 * span));
    ink.addColorStop(0, line);
    ink.addColorStop(Math.min(edge, .44), line);
    ink.addColorStop(Math.min(edge + .085, .55), line + '40');
    ink.addColorStop(.85, line + '9c');
    ink.addColorStop(1, line + '00');
    context.lineWidth = .95 / Math.sqrt(span * depth);
    for (let i = 0; i < count; i++) {
      const offset = i / (count - 1);
      const crest = Math.sin(Math.PI * offset);
      context.beginPath();
      context.moveTo(-.11, .28 + offset * .69 + .09 * sway);
      context.bezierCurveTo(.14 + .08 * swell, .14 + .57 * offset,
        .21 + .16 * offset, .03 + .17 * sway + .11 * offset,
        .42 + .06 * swell, .11 + .135 * offset + .085 * sway);
      context.bezierCurveTo(.68, .18 + .26 * offset + .09 * sway,
        .77 + .1 * swell, -.07 + .35 * offset, 1.07 + .25 * offset, -.1);
      context.strokeStyle = ink;
      context.globalAlpha = (.035 + .185 * crest * crest) * (dark ? .78 : 1);
      context.stroke();
    }
    context.restore();
  }

  function paint() {
    context.clearRect(0, 0, width, height);
    context.globalAlpha = 1;
    context.fillStyle = tint;
    context.fillRect(0, 0, width, height);
    drawRibbon(elapsed, false);
    drawRibbon(elapsed, true);
  }

  function resize() {
    width = innerWidth;
    height = innerHeight;
    const density = Math.min(devicePixelRatio || 1, 1.5);
    canvas.width = Math.round(width * density);
    canvas.height = Math.round(height * density);
    context.setTransform(density, 0, 0, density, 0, 0);
    dark = root.dataset.theme === 'dark';
    const styles = getComputedStyle(root);
    line = styles.getPropertyValue(dark ? '--aqua' : '--focus').trim();
    const aqua = styles.getPropertyValue('--aqua').trim();
    tint = context.createLinearGradient(0, 0, width, height);
    tint.addColorStop(0, aqua + (dark ? '29' : '50'));
    tint.addColorStop(.42, aqua + '00');
    tint.addColorStop(.58, aqua + '00');
    tint.addColorStop(1, aqua + (dark ? '30' : '58'));
    paint();
  }

  function tick(now) {
    if (!previous) previous = now;
    const delta = now - previous;
    if (delta >= 1000 / 30 - .5) {
      elapsed += Math.min(100, delta) / 1000;
      previous = now;
      paint();
    }
    frame = requestAnimationFrame(tick);
  }

  function update() {
    cancelAnimationFrame(frame);
    previous = 0;
    if (!motion.matches && !document.hidden) frame = requestAnimationFrame(tick);
  }

  motion.addEventListener('change', update);
  document.addEventListener('visibilitychange', update);
  window.addEventListener('resize', resize);
  new MutationObserver(resize).observe(root, {
    attributes: true, attributeFilter: ['data-theme']
  });
  resize();
  update();
})();
