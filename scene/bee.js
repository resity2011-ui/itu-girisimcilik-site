import {
  ACESFilmicToneMapping, AmbientLight, BoxGeometry, Color, DirectionalLight, ExtrudeGeometry, Group, Mesh,
  MeshBasicMaterial, MeshPhysicalMaterial, PerspectiveCamera, PMREMGenerator, PointLight, Scene, WebGLRenderer
} from 'three';
import { SVGLoader } from 'three/examples/jsm/loaders/SVGLoader.js';
import facets from './facets.js';

// The club's bee in 3D. Its facets assemble in the hero, drift behind the page while
// reading, and come together again next to the contact links.
// Phones and tablets get a small, sharp canvas that sits inside the page and scrolls with it,
// because a full-screen layer lags behind native touch scrolling and has to be drawn blurry.
(() => {
  const root = document.documentElement;
  const canvas = document.getElementById('scene');
  const heroSlot = document.querySelector('.hero-bee');
  const contactSlot = document.querySelector('.contact-bee');
  const giveUp = () => root.classList.remove('await-scene');
  if (!canvas || !heroSlot || !root.classList.contains('moving')) return giveUp();

  const compact = matchMedia('(max-width: 900px), (pointer: coarse)').matches;
  let renderer;
  try { renderer = new WebGLRenderer({ canvas, alpha: true, antialias: true, powerPreference: 'high-performance' }); }
  catch { return giveUp(); }
  renderer.toneMapping = ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.12;

  const scene = new Scene();
  const camera = new PerspectiveCamera(28, 1, .1, 100);
  const DISTANCE = 20;
  camera.position.z = DISTANCE;

  // Reflections: a dark navy room with a few soft blue-white panels.
  const room = new Scene(); room.background = new Color('#2a37b0');
  const panel = (color, power, x, y, z, w, h) => {
    const mesh = new Mesh(new BoxGeometry(w, h, .1), new MeshBasicMaterial({ color: new Color(color).multiplyScalar(power) }));
    mesh.position.set(x, y, z); mesh.lookAt(0, 0, 0); room.add(mesh);
  };
  panel('#ffffff', 9, 4, 6, 5, 6, 3); panel('#8ea2ff', 7, -7, 1, 3, 3, 8); panel('#ffffff', 5, 7, -2, 3, 2, 7); panel('#3a4dff', 9, 0, -7, 2, 9, 3); panel('#cdd6ff', 4, 0, 2, 9, 7, 2);
  scene.environment = new PMREMGenerator(renderer).fromScene(room, .03).texture;

  const ambient = new AmbientLight('#f4f6ff', 1.7); scene.add(ambient);
  const key = new DirectionalLight('#ffffff', 2.1); key.position.set(3, 5, 7); scene.add(key);
  const follow = new PointLight('#cdd6ff', 60, 40); scene.add(follow);

  const WHITE = new Color('#ffffff'), DEEP = new Color('#0b1364');
  const bee = new Group(); scene.add(bee);
  const loader = new SVGLoader();
  const UNIT = 1 / 1004;
  // depth: thickness, lift: distance towards the viewer, lean: resting turn around the vertical axis
  const shape = [
    { depth: 26, lift: 46, lean: .34 }, { depth: 20, lift: 30, lean: -.3 }, { depth: 20, lift: -8, lean: .2 },
    { depth: 120, lift: 0, lean: 0 }, { depth: 24, lift: -34, lean: -.28 }, { depth: 130, lift: 0, lean: 0 },
    { depth: 118, lift: 0, lean: 0 }, { depth: 96, lift: 0, lean: 0 }, { depth: 60, lift: 0, lean: 0 }
  ];
  // Resting places while reading, as fractions of the viewport, kept near its edges.
  const scatter = [[-.48, .3, -7], [.48, .42, -5], [.47, -.44, -9], [.49, -.12, -8], [-.49, -.3, -6], [-.47, .6, -11], [.48, .66, -12], [-.48, .02, -10], [.49, .16, -4]];
  const pieces = facets.map((d, index) => {
    const { paths } = loader.parse(`<svg><path fill-rule="evenodd" d="${d}"/></svg>`);
    const config = shape[index];
    const geometry = new ExtrudeGeometry(paths.flatMap(path => path.toShapes()), { depth: config.depth, bevelEnabled: true, bevelThickness: 9, bevelSize: 7, bevelOffset: -7, bevelSegments: 2, curveSegments: 24 });
    geometry.computeBoundingBox();
    const { min, max } = geometry.boundingBox;
    const cx = (min.x + max.x) / 2, cy = (min.y + max.y) / 2, cz = (min.z + max.z) / 2;
    // Hinge wings where they meet the body, spin the rest around their middle.
    const hinge = index === 0 ? [639, 304] : index === 4 ? [602, 373] : [cx, cy];
    geometry.translate(-hinge[0], -hinge[1], -cz);
    geometry.scale(UNIT, -UNIT, UNIT);
    // Mirroring y flips the winding, so turn every triangle around again.
    const position = geometry.attributes.position, normal = geometry.attributes.normal, uv = geometry.attributes.uv;
    for (const attribute of [position, normal, uv]) {
      const { array, itemSize } = attribute;
      for (let i = 0; i < attribute.count; i += 3) for (let k = 0; k < itemSize; k += 1) {
        const a = (i + 1) * itemSize + k, b = (i + 2) * itemSize + k; [array[a], array[b]] = [array[b], array[a]];
      }
    }
    geometry.computeVertexNormals();
    const material = new MeshPhysicalMaterial({ color: WHITE, metalness: .12, roughness: .24, clearcoat: compact ? 0 : 1, clearcoatRoughness: .12, envMapIntensity: .85 });
    const mesh = new Mesh(geometry, material); mesh.rotation.order = 'YXZ'; scene.add(mesh);
    return { mesh, material, home: [(hinge[0] - 502) * UNIT, (490 - hinge[1]) * UNIT, config.lift * UNIT], lean: config.lean, wing: index === 0 ? 1 : index === 4 ? -1 : 0, away: scatter[index], delay: index * .055, seed: index * 1.7 };
  });

  let width = 0, height = 0, perPixel = 1, quality = 1;
  // About 1.25 million pixels stays smooth on phones and is full sharpness for the small canvas.
  const PIXEL_BUDGET = 1.25e6;
  function resize() {
    width = compact ? canvas.clientWidth : innerWidth;
    height = compact ? canvas.clientHeight : canvas.clientHeight || innerHeight;
    if (!width || !height) return;
    const density = devicePixelRatio || 1;
    renderer.setPixelRatio(quality * (compact ? Math.min(density, 3, Math.sqrt(PIXEL_BUDGET / (width * height))) : Math.min(density, 1.75)));
    renderer.setSize(width, height, false);
    camera.aspect = width / height; camera.updateProjectionMatrix();
    perPixel = 2 * Math.tan(camera.fov * Math.PI / 360) * DISTANCE / height;
  }
  let place = null, visible = true;
  function moveTo(element) {
    if (place === element) return;
    place = element; element.append(canvas); resize();
  }
  if (compact) {
    canvas.classList.add('scene-local');
    moveTo(heroSlot);
    const watch = new IntersectionObserver(entries => {
      const shown = entries.find(entry => entry.isIntersecting);
      if (shown) { moveTo(shown.target); visible = true; } else if (entries.some(entry => entry.target === place)) visible = false;
    }, { rootMargin: '15% 0px' });
    [heroSlot, contactSlot].forEach(element => element && watch.observe(element));
  } else resize();
  // Mobile address bars change only the height while scrolling; rebuilding then would stutter.
  let lastWidth = innerWidth;
  addEventListener('resize', () => { if (compact && innerWidth === lastWidth) return; lastWidth = innerWidth; resize(); });

  // If frames stay slow, try fewer pixels once and keep them only when that really helps.
  // A phone locked to 30 fps by its battery saver gains nothing, so it stays sharp.
  let previous = 0, samples = [], before = 0, settled = false;
  function watchSpeed(now) {
    const gap = now - previous; previous = now;
    if (settled || gap > 250) return;
    samples.push(gap);
    if (samples.length < 90) return;
    const typical = samples.sort((a, b) => a - b)[45]; samples = [];
    if (before) { if (typical > before * .85) { quality = 1; resize(); } settled = true; return; }
    if (typical > 24) { before = typical; quality = .7; resize(); }
  }

  const pointer = { x: 0, y: 0, tx: 0, ty: 0 };
  addEventListener('pointermove', event => {
    if (compact) return;
    pointer.tx = event.clientX / width * 2 - 1; pointer.ty = event.clientY / height * 2 - 1;
  }, { passive: true });

  // Touch: tilting the phone turns the bee where the browser allows it, and a tap scatters it for a moment.
  let burst = 0;
  if (compact) {
    addEventListener('deviceorientation', event => {
      if (event.gamma === null) return;
      pointer.tx = Math.max(-1, Math.min(1, event.gamma / 28)); pointer.ty = Math.max(-1, Math.min(1, (event.beta - 45) / 35));
    }, { passive: true });
    canvas.addEventListener('click', () => { burst = 1; });
  }

  const clamp = value => Math.min(1, Math.max(0, value));
  const smooth = value => value * value * (3 - 2 * value);
  const mix = (a, b, t) => a + (b - a) * t;
  const slot = element => {
    const box = element.getBoundingClientRect();
    return { x: (box.left + box.width / 2 - width / 2) * perPixel, y: (height / 2 - box.top - box.height / 2) * perPixel, size: box.width * perPixel, top: box.top, height: box.height };
  };
  const centre = () => { const size = place.clientWidth * perPixel; return { x: 0, y: 0, size }; };
  const start = performance.now();
  let ready = false;

  function frame(now) {
    requestAnimationFrame(frame);
    if (!visible) { previous = now; return; }
    watchSpeed(now);
    const time = now / 1000;
    const intro = (now - start) / 1000;
    pointer.x += (pointer.tx - pointer.x) * .06; pointer.y += (pointer.ty - pointer.y) * .06;

    let target, spread, swing = 0;
    if (compact) {
      const box = place.getBoundingClientRect();
      target = centre();
      const middle = (box.top + box.height / 2) / innerHeight;
      spread = place === heroSlot ? clamp((.1 - middle) / .3) : clamp((middle - .62) / .38);
      burst *= .955; if (burst < .002) burst = 0;
      spread = Math.max(spread, Math.sin(Math.min(1, burst * 1.15) * Math.PI) * .75);
      swing = Math.sin(time * .8) * .3 + (.36 - middle) * .9;
    } else {
      const hero = slot(heroSlot);
      const contact = contactSlot ? slot(contactSlot) : hero;
      const leaving = clamp(scrollY / (height * .8));
      const arriving = contactSlot ? clamp((height * 1.02 - contact.top) / (height * .62)) : 0;
      target = arriving > 0 ? contact : hero;
      spread = arriving > 0 ? 1 - arriving : leaving;
    }

    const turnY = pointer.x * .42 + swing + Math.sin(time * .5) * .13 - .12, turnX = pointer.y * .24 + Math.sin(time * .37) * .05;
    const cosY = Math.cos(turnY), sinY = Math.sin(turnY), cosX = Math.cos(turnX), sinX = Math.sin(turnX);
    const drift = scrollY / height;

    for (const piece of pieces) {
      const entrance = 1 - Math.pow(1 - clamp((intro - .15 - piece.delay) / 1.5), 4);
      const loose = smooth(clamp(spread * 1.35 - piece.delay * .6));
      // Assembled place, turned as one body.
      const [hx, hy, hz] = piece.home;
      const x1 = hx * cosY + hz * sinY, z1 = hz * cosY - hx * sinY;
      const y1 = hy * cosX - z1 * sinX, z2 = z1 * cosX + hy * sinX;
      const bodyX = target.x + x1 * target.size, bodyY = target.y + (y1 + Math.sin(time * 1.1) * .012) * target.size, bodyZ = z2 * target.size;
      // Loose place; further pieces travel slower.
      const [sx, sy, sz] = piece.away;
      const deep = (DISTANCE - sz) / DISTANCE;
      let fy = sy + drift * .16 / deep + Math.sin(time * .25 + piece.seed) * .025; fy = ((fy + .75) % 1.5 + 1.5) % 1.5 - .75;
      // In the small canvas facets stay near the bee and shrink, so its edges never cut them.
      const reach = target.size * .62, away = Math.hypot(hx, hy) || 1;
      const awayX = compact ? hx / away * reach : (sx * (width < 1500 ? 1.09 : 1) + pointer.x * .012 * deep) * width * perPixel * deep, awayY = compact ? hy / away * reach : fy * height * perPixel * deep;
      const { mesh, material } = piece;
      const from = 1 - entrance;
      mesh.position.set(
        mix(bodyX, awayX, loose) + hx * from * (compact ? 1.1 : 26), mix(bodyY, awayY, loose) + hy * from * (compact ? 1.1 : 26), mix(bodyZ, compact ? 0 : sz, loose) + from * (compact ? 1 : 7 + piece.seed * .4));
      const spin = loose + from * 1.6;
      const flap = piece.wing * (Math.sin(time * 5.2) * .1 + piece.wing * piece.lean) * (1 - loose) + (piece.wing ? 0 : piece.lean * (1 - loose));
      mesh.rotation.set(turnX + spin * (1.1 + Math.sin(time * .21 + piece.seed) * .5), turnY + flap + spin * (piece.seed % 2.3 + time * .06 * loose), spin * Math.sin(piece.seed) * 1.4);
      mesh.scale.setScalar(mix(target.size, compact ? target.size * .5 : Math.min(width, 1200) * .46 * perPixel, loose) * (compact ? entrance : .4 + .6 * entrance));
      material.color.copy(WHITE).lerp(DEEP, compact ? loose * .5 : loose);
      material.envMapIntensity = mix(.85, .16, loose);
    }
    follow.position.set(pointer.x * width * perPixel * .5, -pointer.y * height * perPixel * .5, 5);
    ambient.intensity = mix(1.7, .5, smooth(spread));
    key.intensity = mix(2.5, .7, smooth(spread));
    follow.intensity = mix(60, 40, spread);
    renderer.render(scene, camera);
    if (!ready) { ready = true; root.classList.add('has-scene'); giveUp(); }
  }
  canvas.addEventListener('webglcontextlost', () => root.classList.remove('has-scene'));
  requestAnimationFrame(frame);
})();
