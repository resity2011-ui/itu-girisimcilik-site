/* Sayfa hareketleri. İçerik bu dosya olmadan da tam görünür; hareketi azalt ayarında hepsi kapanır. */
(() => {
  const root = document.documentElement;
  const $ = (selector, scope = document) => scope.querySelector(selector);
  const $$ = (selector, scope = document) => [...scope.querySelectorAll(selector)];
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const finePointer = matchMedia('(hover: hover) and (pointer: fine)').matches;
  const compact = matchMedia('(max-width: 900px), (pointer: coarse)').matches;
  const clamp = (value, min = 0, max = 1) => Math.min(max, Math.max(min, value));

  /* Active menu item, with a marker that slides between items. */
  const navLinks = $$('#main-nav a');
  const marker = $('.nav-marker');
  const sections = navLinks.map(link => $(link.getAttribute('href'))).filter(Boolean);
  let activeLink = null;
  function placeMarker(link) {
    if (!marker) return;
    marker.style.opacity = link ? '1' : '0';
    if (!link) return;
    marker.style.width = `${link.offsetWidth}px`;
    marker.style.transform = `translateX(${link.offsetLeft}px)`;
  }
  function updateActive() {
    const line = innerHeight * .4;
    const current = sections.filter(section => section.getBoundingClientRect().top <= line).at(-1);
    const link = current ? navLinks.find(item => item.getAttribute('href') === `#${current.id}`) : null;
    if (link === activeLink) return;
    activeLink?.removeAttribute('aria-current');
    link?.setAttribute('aria-current', 'true');
    activeLink = link; placeMarker(link);
  }
  navLinks.forEach(link => link.addEventListener('pointerenter', () => placeMarker(link)));
  $('#main-nav')?.addEventListener('pointerleave', () => placeMarker(activeLink));

  /* Card light follows the pointer. Delegated, so cards added later are covered. */
  if (finePointer) document.addEventListener('pointermove', event => {
    const card = event.target.closest?.('.glow');
    if (!card) return;
    const box = card.getBoundingClientRect();
    card.style.setProperty('--mx', `${event.clientX - box.left}px`);
    card.style.setProperty('--my', `${event.clientY - box.top}px`);
  }, { passive: true });

  if (still) {
    root.classList.add('still');
    addEventListener('scroll', updateActive, { passive: true });
    document.fonts.ready.then(updateActive);
    return;
  }

  /* Reveal once when a block comes into view. */
  const reveal = new IntersectionObserver(entries => entries.forEach(entry => {
    if (!entry.isIntersecting) return;
    entry.target.classList.add('is-in'); reveal.unobserve(entry.target);
  }), { rootMargin: '0px 0px -12% 0px' });
  $$('[data-reveal]').forEach(element => reveal.observe(element));

  /* Headline words, then the supporting lines. */
  $$('.hero [data-word]').forEach((word, index) => word.style.setProperty('--delay', `${150 + index * 130}ms`));
  $$('.hero [data-rise]').forEach((line, index) => line.style.setProperty('--delay', `${520 + index * 110}ms`));

  /* Club statement: words light up with scroll. */
  const scrub = $('[data-scrub]');
  let scrubWords = [];
  if (scrub) {
    const words = scrub.textContent.trim().split(/\s+/);
    scrub.replaceChildren(...words.flatMap((word, index) => {
      const span = document.createElement('span'); span.textContent = word;
      return index ? [' ', span] : [span];
    }));
    scrubWords = [...scrub.children];
  }

  const pointer = { x: 0, y: 0, tx: 0, ty: 0 };
  if (finePointer) addEventListener('pointermove', event => {
    pointer.tx = event.clientX / innerWidth * 2 - 1; pointer.ty = event.clientY / innerHeight * 2 - 1;
  }, { passive: true });

  /* The drawn bee stays hidden while the 3D one (scene.js) loads and returns if that never arrives. */
  root.classList.add('await-scene');
  setTimeout(() => root.classList.remove('await-scene'), 5000);

  /* Posters tilt under the pointer. */
  if (finePointer) $$('[data-tilt]').forEach(poster => {
    poster.addEventListener('pointermove', event => {
      const box = poster.getBoundingClientRect();
      poster.style.setProperty('--ry', `${((event.clientX - box.left) / box.width - .5) * 14}deg`);
      poster.style.setProperty('--rx', `${(.5 - (event.clientY - box.top) / box.height) * 12}deg`);
    });
    poster.addEventListener('pointerleave', () => { poster.style.setProperty('--rx', '0deg'); poster.style.setProperty('--ry', '0deg'); });
  });

  /* Phones: motion that the browser can run apart from page scripts, so touch scrolling stays smooth. */
  if (compact) {
    root.classList.add('compact');
    // Without scroll-driven animations these blocks enter once instead of following the finger.
    if (!CSS.supports('animation-timeline: view()')) $$(`${innerWidth > 700 ? '' : '.campus-hero, '}.event, .campus-pair .frame`).forEach(element => { element.classList.add('enter'); reveal.observe(element); });
    // Cards light up as they pass the middle of the screen, in place of the pointer light.
    const lit = new IntersectionObserver(entries => entries.forEach(entry => entry.target.classList.toggle('is-lit', entry.isIntersecting)), { rootMargin: '-38% 0px -38% 0px' });
    $$('.event, .social .glow').forEach(card => lit.observe(card));
    // Facets of the bee drift along the edges of the open sections.
    const outlines = $$('.bee path').map(path => ({ d: path.getAttribute('d'), box: path.getBBox() }));
    const spots = [['#kulup', [[0, 'right:-22px;top:5%', 96, 9], [5, 'right:-24px;bottom:4%', 62, 11]]], ['#kampus', [[4, 'left:-30px;bottom:-7%', 84, 10], [3, 'right:-14px;top:52%', 56, 12]]], ['#etkinlikler', [[6, 'right:-14px;top:3%', 70, 10], [0, 'right:-30px;bottom:1%', 92, 12]]], ['#iletisim', [[8, 'left:10px;top:7%', 40, 9], [4, 'right:-26px;bottom:1%', 86, 11]]]];
    spots.forEach(([selector, list]) => {
      const section = $(selector);
      list.forEach(([index, position, size, seconds], order) => {
        const { d, box } = outlines[index];
        const holder = document.createElement('div'); holder.className = 'shard'; holder.setAttribute('aria-hidden', 'true');
        holder.style.cssText = `${position};width:${size}px;--time:${seconds}s;--turn:${order ? -1 : 1}`;
        holder.innerHTML = `<svg viewBox="${box.x} ${box.y} ${box.width} ${box.height}" fill-rule="evenodd"><path d="${d}"/></svg>`;
        section?.append(holder);
      });
    });
  }

  /* Scroll-linked pieces. */
  const stage = $('[data-stage]');
  const covered = $('.event-mindon'), cover = $('.event-beeyond');
  const drifting = $$('[data-drift]');
  function onScroll() {
    updateActive();
    root.classList.toggle('is-scrolled', scrollY > 24);
    if (scrubWords.length) {
      const box = scrub.getBoundingClientRect();
      const progress = clamp((innerHeight * .86 - box.top) / (innerHeight * .42 + box.height));
      scrubWords.forEach((word, index) => { word.style.opacity = .22 + .78 * clamp(progress * (scrubWords.length + 3) - index); });
    }
    if (stage && innerWidth > 700) {
      const box = stage.getBoundingClientRect();
      stage.style.setProperty('--open', clamp(-box.top / Math.max(1, box.height - innerHeight) * 1.35 + .0).toFixed(4));
    }
    if (covered && cover) {
      const under = clamp(1 - (cover.getBoundingClientRect().top - 120) / (innerHeight * .8));
      covered.style.setProperty('--under', getComputedStyle(covered).position === 'sticky' ? under.toFixed(3) : 0);
    }
    if (!compact) drifting.forEach(image => {
      const box = image.parentElement.getBoundingClientRect();
      if (box.bottom < 0 || box.top > innerHeight) return;
      image.style.transform = `translateY(${((box.top + box.height / 2) / innerHeight - .5) * -11}%)`;
    });
  }

  /* Slow light in the club navy, the same soft folds as behind the logo. */
  function createAurora() {
    const canvas = $('#aurora');
    const gl = canvas?.getContext('webgl', { antialias: false, alpha: false, powerPreference: 'low-power' });
    if (!gl) return null;
    const compile = (type, source) => { const shader = gl.createShader(type); gl.shaderSource(shader, source); gl.compileShader(shader); return shader; };
    const program = gl.createProgram();
    gl.attachShader(program, compile(gl.VERTEX_SHADER, 'attribute vec2 p;void main(){gl_Position=vec4(p,0.,1.);}'));
    gl.attachShader(program, compile(gl.FRAGMENT_SHADER, `
      precision highp float;
      #define GRAIN ${compact ? '.003' : '.012'}
      uniform vec2 size; uniform float time; uniform float power; uniform vec2 mouse;
      float hash(vec2 p){p=fract(p*vec2(123.34,456.21));p+=dot(p,p+45.32);return fract(p.x*p.y);}
      float noise(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*f*(f*(f*6.-15.)+10.);
        return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),mix(hash(i+vec2(0,1)),hash(i+vec2(1,1)),f.x),f.y);}
      float folds(vec2 p){return noise(p)*.62+noise(p*2.03+7.)*.27+noise(p*4.1+3.)*.11;}
      void main(){
        vec2 uv=gl_FragCoord.xy/size; vec2 p=(uv-.5)*vec2(size.x/size.y,1.);
        p+=mouse*.05;
        float t=time*.055;
        vec2 bend=vec2(folds(p*1.3+vec2(t,-t*.6)),folds(p*1.3+vec2(-t*.7,t)+4.));
        float a=folds(p*1.5+bend*2.1+vec2(0.,t));
        float ridge=pow(1.-abs(a*2.-1.),3.2);
        float fall=smoothstep(1.15,.05,distance(uv,vec2(.74,.66)));
        vec3 color=vec3(.0118,.0235,.2235);
        color+=vec3(.01,.02,.30)*smoothstep(.35,.8,bend.x)*(.35+fall)*power;
        color+=vec3(.09,.17,.80)*ridge*fall*.5*power;
        color+=vec3(.22,.32,.9)*pow(ridge,4.)*fall*.16*power;
        color+=(hash(gl_FragCoord.xy)-.5)*GRAIN;
        gl_FragColor=vec4(color,1.);
      }`));
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return null;
    gl.useProgram(program);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0); gl.bindAttribLocation(program, 0, 'p');
    gl.vertexAttribPointer(gl.getAttribLocation(program, 'p'), 2, gl.FLOAT, false, 0, 0);
    const uniform = name => gl.getUniformLocation(program, name);
    const at = { size: uniform('size'), time: uniform('time'), power: uniform('power'), mouse: uniform('mouse') };
    const resize = () => {
      // Soft light has no detail to lose, so phones draw it small and let the browser smooth it.
      const scale = compact ? Math.min(.5, 220 / innerWidth) : .5;
      canvas.width = Math.max(1, Math.round(canvas.clientWidth * scale)); canvas.height = Math.max(1, Math.round(canvas.clientHeight * scale));
      gl.viewport(0, 0, canvas.width, canvas.height);
    };
    let lastWidth = innerWidth;
    resize(); addEventListener('resize', () => { if (compact && innerWidth === lastWidth) return; lastWidth = innerWidth; resize(); });
    canvas.classList.add('is-on');
    return now => {
      gl.uniform2f(at.size, canvas.width, canvas.height); gl.uniform1f(at.time, now / 1000 + 20);
      gl.uniform1f(at.power, 1 - clamp(scrollY / innerHeight) * .5); gl.uniform2f(at.mouse, pointer.x, -pointer.y);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    };
  }
  const drawAurora = createAurora();

  /* One loop for everything; the background runs at half rate. Browsers pause it in hidden tabs. */
  let lastScroll = -1, turn = 0;
  function frame(now) {
    if (scrollY !== lastScroll) { lastScroll = scrollY; onScroll(); }
    pointer.x += (pointer.tx - pointer.x) * .05; pointer.y += (pointer.ty - pointer.y) * .05;
    turn = (turn + 1) % (compact ? 3 : 2); if (!turn) drawAurora?.(now);
    requestAnimationFrame(frame);
  }
  addEventListener('resize', () => { lastScroll = -1; placeMarker(activeLink); });
  root.classList.add('moving');
  requestAnimationFrame(frame);
})();
