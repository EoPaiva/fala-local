// Adapted from the opening canvas on upaiva.dev. Keep the three orbital rings,
// the illuminated Fibonacci sphere and the moving scan band from the original.
const TAU = 2 * Math.PI;
const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5));
const ORBITS = [
  {radius: 1.55, count: 180, tilt: 1.18, yaw: -0.42, speed: 0.16, spread: 0.06},
  {radius: 1.95, count: 132, tilt: 1.32, yaw: 0.55, speed: -0.1, spread: 0.03},
  {radius: 2.35, count: 56, tilt: 1.05, yaw: 0.15, speed: 0.06, spread: 0.12}
];

function randomSequence() {
  let state = 0x7a05a;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

function particleModel(compact) {
  const random = randomSequence();
  const count = compact ? 440 : 740;
  const sphere = Array.from({length: count}, (_, i) => {
    const y = 1 - (i / (count - 1)) * 2;
    const radius = Math.sqrt(1 - y * y);
    return [Math.cos(GOLDEN_ANGLE * i) * radius, y, Math.sin(GOLDEN_ANGLE * i) * radius];
  });
  const rings = ORBITS.map(orbit => {
    const size = compact ? Math.round(orbit.count * 0.68) : orbit.count;
    return {...orbit, points: Array.from({length: size}, (_, i) => ({
      angle: (i / size) * TAU + random() * 0.02,
      distance: orbit.radius + (random() - 0.5) * orbit.spread,
      alpha: random()
    }))};
  });
  const stars = Array.from({length: compact ? 25 : 52}, () => ({
    x: random(), y: random(), size: 0.2 + random() * 0.9, phase: TAU * random()
  }));
  return {sphere, rings, stars};
}

export function mountPlanet(stage, gsap) {
  const canvas = document.createElement('canvas');
  canvas.className = 'brand-planet-canvas';
  stage.classList.add('brand-planet-stage');
  stage.setAttribute('aria-hidden', 'true');
  stage.append(canvas);
  const context = canvas.getContext('2d');
  if (!context) return;

  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const finePointer = matchMedia('(hover: hover) and (pointer: fine)');
  const tilt = {x: 0, y: 0};
  const moveX = gsap?.quickTo(tilt, 'x', {duration: 0.85, ease: 'power3.out'});
  const moveY = gsap?.quickTo(tilt, 'y', {duration: 0.85, ease: 'power3.out'});
  let geometry;
  let frame = 0;
  let previousFrame;
  let elapsed = 8.3;
  let visible = true;

  function circle(x, y, radius, fill) {
    context.fillStyle = fill;
    context.beginPath();
    context.arc(x, y, radius, 0, TAU);
    context.fill();
  }

  function gradient(x1, y1, r1, x2, y2, r2, start, end) {
    const gradient = context.createRadialGradient(x1, y1, r1, x2, y2, r2);
    gradient.addColorStop(0, start);
    gradient.addColorStop(1, end);
    return gradient;
  }

  function draw(time) {
    if (!geometry) return;
    const {size, center, radius, halo, disc, rim, sphere, rings, stars} = geometry;
    const yaw = time * 0.16 + tilt.x * 0.5;
    const pitch = -0.32 + tilt.y * 0.3;
    context.clearRect(0, 0, size, size);
    context.fillStyle = '#fff';
    for (const star of stars) {
      context.globalAlpha = 0.12 + 0.35 * (0.5 + 0.5 * Math.sin(time * 1.3 + star.phase));
      context.fillRect(star.x * size, star.y * size, star.size, star.size);
    }
    context.globalAlpha = 1;

    function drawOrbit(front) {
      context.fillStyle = '#fff';
      for (const [index, orbit] of rings.entries()) {
        const angleOffset = time * orbit.speed - orbit.yaw;
        const anglePitch = orbit.tilt - Math.PI / 2 + pitch * 0.4;
        const sin = Math.sin(anglePitch), cos = Math.cos(anglePitch);
        for (const point of orbit.points) {
          const angle = point.angle + angleOffset;
          const depth = Math.sin(angle) * point.distance;
          if ((depth * cos >= 0) !== front) continue;
          const x = Math.cos(angle) * point.distance;
          const y = -depth * sin;
          if (!front && x * x + y * y < 1.03) continue;
          const dot = front ? (index === 2 ? 1.6 : 1.3) : 0.85;
          context.globalAlpha = front ? 0.4 + 0.55 * point.alpha : 0.12 + 0.18 * point.alpha;
          context.fillRect(center + x * radius - dot / 2, center + y * radius - dot / 2, dot, dot);
        }
      }
      context.globalAlpha = 1;
    }

    drawOrbit(false);
    circle(center, center, radius * 1.9, halo);
    circle(center, center, radius, disc);
    const cy = Math.cos(yaw), sy = Math.sin(yaw), cx = Math.cos(pitch), sx = Math.sin(pitch);
    const scan = Math.sin(time * 0.7) * 0.9;
    context.fillStyle = '#fff';
    for (const [px, py, pz] of sphere) {
      const x = px * cy + pz * sy;
      const rotatedZ = -px * sy + pz * cy;
      const y = py * cx - rotatedZ * sx, z = py * sx + rotatedZ * cx;
      if (z < -0.15) continue;
      const light = Math.pow(Math.max(0, -x * 0.5 - y * 0.5 + z * 0.71), 1.6);
      const band = Math.max(0, 1 - Math.abs(y - scan) / 0.08);
      const depth = (z + 1) / 2;
      const dot = (size < 260 ? 0.58 : 0.84) * (0.65 + depth * 0.9 + light * 1.2 + band * 0.9);
      context.globalAlpha = Math.min(1, (0.05 + light * 1.05 + band * 0.7 * depth) * (z < 0 ? 0.25 : 1));
      context.fillRect(center + x * radius - dot / 2, center + y * radius - dot / 2, dot, dot);
    }
    context.globalAlpha = 1;
    context.strokeStyle = '#fff5';
    context.lineWidth = 0.8;
    context.beginPath();
    context.arc(center, center, radius, 0, TAU);
    context.stroke();
    circle(center, center, radius, rim);
    drawOrbit(true);

    for (const [i, orbit] of rings.entries()) {
      const anglePitch = orbit.tilt - Math.PI / 2 + pitch * 0.4;
      for (let trail = 8; trail >= 0; trail--) {
        const angle = i * 2.25 + (time - trail * 0.047) * orbit.speed * 3.2 - orbit.yaw;
        const depth = Math.sin(angle) * orbit.radius;
        const x = Math.cos(angle) * orbit.radius, y = -depth * Math.sin(anglePitch);
        if (depth < 0 && x * x + y * y < 1) continue;
        const dot = Math.min(3.2 - i * 0.55, size / 100) * (1 - trail / 13);
        const px = center + x * radius, py = center + y * radius;
        if (!trail) circle(px, py, dot * 5, gradient(px, py, 0, px, py, dot * 5, '#fff8', '#fff0'));
        circle(px, py, dot, trail ? '#fff5' : '#fff');
      }
    }
  }

  function resize() {
    const size = stage.getBoundingClientRect().width;
    if (!size) return;
    const ratio = Math.min(devicePixelRatio || 1, 1.6);
    canvas.width = canvas.height = Math.round(size * ratio);
    context.setTransform(ratio, 0, 0, ratio, 0, 0);
    const center = size / 2, radius = size * 0.215;
    geometry = {size, center, radius, ...particleModel(size < 405),
      halo: gradient(center, center, radius * 0.9, center, center, radius * 1.9, '#fff2', '#fff0'),
      disc: gradient(center - radius * 0.35, center - radius * 0.4, radius * 0.1,
        center, center, radius, '#151515', '#030303'),
      rim: gradient(center - radius * 0.4, center - radius * 0.45, radius * 0.2,
        center - radius * 0.18, center - radius * 0.2, radius * 1.05, '#fff2', '#fff0')};
    draw(reduced.matches ? 8.3 : elapsed);
  }

  function tick(now) {
    if (!previousFrame || now - previousFrame >= 32) {
      elapsed += previousFrame ? Math.min(72, now - previousFrame) / 1000 : 0;
      previousFrame = now;
      draw(elapsed);
    }
    frame = requestAnimationFrame(tick);
  }

  function sync() {
    if (reduced.matches || document.hidden || !visible) {
      cancelAnimationFrame(frame);
      previousFrame = undefined;
      frame = 0;
      if (reduced.matches) {
        gsap?.killTweensOf(tilt);
        Object.assign(tilt, {x: 0, y: 0});
        draw(8.3);
      }
    } else if (!frame) frame = requestAnimationFrame(tick);
  }

  const parent = stage.parentElement;
  parent?.addEventListener('pointermove', event => {
    if (!finePointer.matches || reduced.matches) return;
    const area = parent.getBoundingClientRect();
    moveX?.(((event.clientX - area.left) / area.width - 0.5) * 2);
    moveY?.(((event.clientY - area.top) / area.height - 0.5) * 2);
  }, {passive: true});
  parent?.addEventListener('pointerleave', () => { moveX?.(0); moveY?.(0); });
  new ResizeObserver(resize).observe(stage);
  new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting;
    sync();
  }).observe(stage);
  reduced.addEventListener('change', sync);
  document.addEventListener('visibilitychange', sync);
  window.addEventListener('pagehide', () => {
    cancelAnimationFrame(frame);
    previousFrame = undefined;
    frame = 0;
  });
  window.addEventListener('pageshow', sync);
  resize();
  sync();
}
