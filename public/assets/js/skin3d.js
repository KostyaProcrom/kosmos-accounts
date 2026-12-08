const SKIN_SIZE = 64;
const CAPE_WIDTH = 10;
const CAPE_HEIGHT = 16;

const imageCache = new Map();

function loadImage(url) {
  if (!imageCache.has(url)) {
    imageCache.set(
      url,
      new Promise((resolve, reject) => {
        const image = new Image();
        image.decoding = 'async';
        image.onload = () => resolve(image);
        image.onerror = () => reject(new Error(`Не удалось загрузить изображение: ${url}`));
        image.src = url;
      }),
    );
  }
  return imageCache.get(url);
}

function element(tag, className) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  return node;
}

function textureFaces(box) {
  return {
    front: { x: box.u + box.d, y: box.v + box.d, w: box.w, h: box.h },
    back: {
      x: box.u + box.w + box.d * 2,
      y: box.v + box.d,
      w: box.w,
      h: box.h,
    },
    left: { x: box.u, y: box.v + box.d, w: box.d, h: box.h },
    right: {
      x: box.u + box.w + box.d,
      y: box.v + box.d,
      w: box.d,
      h: box.h,
    },
    top: { x: box.u + box.d, y: box.v, w: box.w, h: box.d },
    bottom: { x: box.u + box.w + box.d, y: box.v, w: box.w, h: box.d },
  };
}

function uvBoxes(slim) {
  const armWidth = slim ? 3 : 4;

  return {
    base: {
      head: { u: 0, v: 0, w: 8, h: 8, d: 8 },
      body: { u: 16, v: 16, w: 8, h: 12, d: 4 },
      rightArm: { u: 40, v: 16, w: armWidth, h: 12, d: 4 },
      leftArm: { u: 32, v: 48, w: armWidth, h: 12, d: 4 },
      rightLeg: { u: 0, v: 16, w: 4, h: 12, d: 4 },
      leftLeg: { u: 16, v: 48, w: 4, h: 12, d: 4 },
    },
    overlay: {
      head: { u: 32, v: 0, w: 8, h: 8, d: 8 },
      body: { u: 16, v: 32, w: 8, h: 12, d: 4 },
      rightArm: { u: 40, v: 32, w: armWidth, h: 12, d: 4 },
      leftArm: { u: 48, v: 48, w: armWidth, h: 12, d: 4 },
      rightLeg: { u: 0, v: 32, w: 4, h: 12, d: 4 },
      leftLeg: { u: 0, v: 48, w: 4, h: 12, d: 4 },
    },
  };
}

function partLayout(slim) {
  const armWidth = slim ? 3 : 4;
  const armOffset = 4 + armWidth / 2;

  return [
    { name: 'head', x: 0, y: -10, z: 0, w: 8, h: 8, d: 8 },
    { name: 'body', x: 0, y: 0, z: 0, w: 8, h: 12, d: 4 },
    { name: 'rightArm', x: -armOffset, y: 0, z: 0, w: armWidth, h: 12, d: 4 },
    { name: 'leftArm', x: armOffset, y: 0, z: 0, w: armWidth, h: 12, d: 4 },
    { name: 'rightLeg', x: -2, y: 12, z: 0, w: 4, h: 12, d: 4 },
    { name: 'leftLeg', x: 2, y: 12, z: 0, w: 4, h: 12, d: 4 },
  ];
}

function faceTransform(face, dims, offset) {
  const halfW = dims.w / 2 + offset;
  const halfH = dims.h / 2 + offset;
  const halfD = dims.d / 2 + offset;

  switch (face) {
    case 'front':
      return `translateZ(calc(var(--u) * ${halfD}))`;
    case 'back':
      return `rotateY(180deg) translateZ(calc(var(--u) * ${halfD}))`;
    case 'right':
      return `rotateY(90deg) translateZ(calc(var(--u) * ${halfW}))`;
    case 'left':
      return `rotateY(-90deg) translateZ(calc(var(--u) * ${halfW}))`;
    case 'top':
      return `rotateX(90deg) translateZ(calc(var(--u) * ${halfH}))`;
    case 'bottom':
      return `rotateX(-90deg) translateZ(calc(var(--u) * ${halfH}))`;
    default:
      return '';
  }
}

function addLayer(partEl, box, dims, offset) {
  const faces = textureFaces(box);

  for (const [face, texture] of Object.entries(faces)) {
    let width;
    let height;
    if (face === 'front' || face === 'back') {
      width = dims.w;
      height = dims.h;
    } else if (face === 'left' || face === 'right') {
      width = dims.d;
      height = dims.h;
    } else {
      width = dims.w;
      height = dims.d;
    }

    const node = element('div', 'skin-face');
    node.style.left = `calc(var(--u) * ${(-width / 2).toFixed(2)})`;
    node.style.top = `calc(var(--u) * ${(-height / 2).toFixed(2)})`;
    node.style.width = `calc(var(--u) * ${width})`;
    node.style.height = `calc(var(--u) * ${height})`;
    node.style.backgroundPosition = `calc(var(--u) * ${-texture.x}) calc(var(--u) * ${-texture.y})`;
    node.style.transform = faceTransform(face, dims, offset);
    partEl.appendChild(node);
  }
}

export class SkinViewer {
  constructor(container, options = {}) {
    this.container = container;
    this.model = options.model === 'slim' ? 'slim' : 'classic';
    this.interactive = options.interactive !== false;
    this.autoRotate =
      options.autoRotate !== false &&
      !window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches;
    this.maxUnit = options.maxUnit || 11;
    this.rotation = 24;
    this.dragging = false;
    this.dragStartX = 0;
    this.dragStartRotation = 0;
    this.pauseUntil = 0;
    this.skinUrl = null;
    this.capeUrl = null;
    this.emptyTitle = options.emptyTitle || 'Скин не загружен';
    this.emptyText =
      options.emptyText || 'Загрузите PNG 64×64, и персонаж появится здесь.';

    this.build();
    this.setSkin(options.skinUrl || null, this.model);
    this.setCape(options.capeUrl || null);
    this.observe();
    this.start();
  }

  build() {
    this.container.classList.add('skin-viewer');
    this.container.innerHTML = '';

    this.stage = element('div', 'skin-stage');
    const halo = element('div', 'skin-halo');

    this.anchor = element('div', 'skin-anchor');
    this.root = element('div', 'skin-root');
    this.anchor.appendChild(this.root);

    const shadow = element('div', 'skin-shadow');

    const empty = element('div', 'skin-empty');
    const emptyInner = element('div', 'skin-empty-inner');
    const icon = element('div', 'skin-empty-icon');
    icon.innerHTML =
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M4 8.5 12 4l8 4.5v7L12 20l-8-4.5z"/><path d="M4 8.5 12 13l8-4.5M12 13v7"/></svg>';
    const emptyTitle = element('b');
    emptyTitle.textContent = this.emptyTitle;
    const emptyText = element('span');
    emptyText.textContent = this.emptyText;
    emptyInner.append(icon, emptyTitle, emptyText);
    empty.appendChild(emptyInner);

    this.stage.append(halo, this.anchor, shadow, empty);
    this.container.appendChild(this.stage);

    if (this.interactive) {
      this.bindPointer();
    }

    if (!document.getElementById('stars')) {
      // На страницах без звёздного фона сцена всё равно выглядит хорошо.
    }
  }

  observe() {
    // Первый расчёт делаем синхронно: ResizeObserver может не сработать,
    // пока вкладка не отрисована (например, в фоновом окне).
    this.fit();
    requestAnimationFrame(() => this.fit());
    window.addEventListener('resize', () => this.fit());

    if (typeof ResizeObserver === 'undefined') return;
    this.resizeObserver = new ResizeObserver(() => this.fit());
    this.resizeObserver.observe(this.stage);
  }

  bindPointer() {
    const stage = this.stage;

    stage.addEventListener('pointerdown', (event) => {
      if (event.button !== undefined && event.button !== 0) return;
      this.dragging = true;
      this.dragStartX = event.clientX;
      this.dragStartRotation = this.rotation;
      this.pauseUntil = Date.now() + 60_000;
      stage.classList.add('is-dragging');
      stage.setPointerCapture?.(event.pointerId);
    });

    stage.addEventListener('pointermove', (event) => {
      if (!this.dragging) return;
      const delta = event.clientX - this.dragStartX;
      this.rotation = this.dragStartRotation + delta * 0.5;
    });

    const stopDrag = (event) => {
      if (!this.dragging) return;
      this.dragging = false;
      this.pauseUntil = Date.now() + 2200;
      stage.classList.remove('is-dragging');
      if (event.pointerId !== undefined) stage.releasePointerCapture?.(event.pointerId);
    };

    stage.addEventListener('pointerup', stopDrag);
    stage.addEventListener('pointercancel', stopDrag);
  }

  start() {
    let lastTime = performance.now();

    const frame = (now) => {
      const delta = Math.min(64, now - lastTime) / 16.667;
      lastTime = now;

      if (!this.dragging && this.autoRotate && now > this.pauseUntil) {
        this.rotation += 0.32 * delta;
      }

      this.applyRotation();
      this.frameId = requestAnimationFrame(frame);
    };

    this.frameId = requestAnimationFrame(frame);
  }

  applyRotation() {
    const rotation = ((this.rotation % 360) + 360) % 360;
    this.root.style.transform = `rotateX(-8deg) rotateY(${rotation}deg)`;
  }

  applyEmptyState() {
    const empty = !this.skinUrl;
    this.container.classList.toggle('is-empty', empty);
  }

  setSkin(url, model) {
    this.skinUrl = url || null;

    if (model && model !== this.model) {
      this.model = model === 'slim' ? 'slim' : 'classic';
      this.renderParts();
    } else if (!this.root.childElementCount) {
      this.renderParts();
    }

    this.root.style.setProperty(
      '--skin-image',
      this.skinUrl ? `url("${this.skinUrl}")` : 'none',
    );
    this.applyEmptyState();
  }

  setModel(model) {
    const next = model === 'slim' ? 'slim' : 'classic';
    if (next === this.model) return;
    this.model = next;
    this.renderParts();
  }

  setCape(url) {
    this.capeUrl = url || null;
    this.container.classList.toggle('has-cape', Boolean(this.capeUrl));
    if (this.capeEl) {
      this.capeEl.style.setProperty(
        '--cape-image',
        this.capeUrl ? `url("${this.capeUrl}")` : 'none',
      );
    }
  }

  updateEmpty(title, text) {
    if (title) this.emptyTitle = title;
    if (text) this.emptyText = text;
    const titleNode = this.stage?.querySelector('.skin-empty-inner b');
    const textNode = this.stage?.querySelector('.skin-empty-inner span');
    if (titleNode) titleNode.textContent = this.emptyTitle;
    if (textNode) textNode.textContent = this.emptyText;
  }

  renderParts() {
    this.root.innerHTML = '';

    this.capeEl = element('div', 'skin-cape');
    this.capeEl.style.width = 'calc(var(--u) * 10)';
    this.capeEl.style.height = 'calc(var(--u) * 16)';
    this.capeEl.style.transformOrigin = '50% 0';
    // rotateY(180deg) разворачивает внешнюю сторону плаща к зрителю,
    // когда персонаж стоит спиной: иначе рисунок был бы зеркальным.
    // Верх плаща крепится к линии плеч: центр тела находится в y = 0,
    // его верхняя грань — на y = -6.
    this.capeEl.style.transform =
      'translate3d(calc(var(--u) * -5), calc(var(--u) * -6), calc(var(--u) * -2.35)) rotateX(-10.8deg) rotateY(180deg)';
    this.capeEl.style.backgroundSize = 'calc(var(--u) * 64) calc(var(--u) * 32)';
    this.capeEl.style.backgroundPosition = 'calc(var(--u) * -1) calc(var(--u) * -1)';
    this.root.appendChild(this.capeEl);

    const slim = this.model === 'slim';
    const boxes = uvBoxes(slim);

    for (const part of partLayout(slim)) {
      const partEl = element('div', 'skin-part');
      partEl.style.transform = `translate3d(calc(var(--u) * ${part.x}), calc(var(--u) * ${part.y}), calc(var(--u) * ${part.z}))`;

      const dims = { w: part.w, h: part.h, d: part.d };
      addLayer(partEl, boxes.base[part.name], dims, 0);
      addLayer(partEl, boxes.overlay[part.name], dims, 0.22);

      this.root.appendChild(partEl);
    }

    if (this.capeEl) {
      this.capeEl.style.setProperty(
        '--cape-image',
        this.capeUrl ? `url("${this.capeUrl}")` : 'none',
      );
    }
  }

  fit() {
    const rect = this.stage.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const unit = Math.max(2.4, Math.min(rect.width / 24, rect.height / 37, this.maxUnit));
    this.stage.style.setProperty('--u', `${unit.toFixed(2)}px`);
  }
}

export function drawAvatar(canvas, skinUrl, cssSize = 64) {
  if (!canvas) return;
  const context = canvas.getContext('2d');
  if (!context) return;

  canvas.width = 64;
  canvas.height = 64;
  canvas.style.width = `${cssSize}px`;
  canvas.style.height = `${cssSize}px`;
  context.imageSmoothingEnabled = false;
  context.clearRect(0, 0, 64, 64);

  const placeholder = () => {
    context.clearRect(0, 0, 64, 64);
    const gradient = context.createLinearGradient(0, 0, 64, 64);
    gradient.addColorStop(0, '#2a2158');
    gradient.addColorStop(0.55, '#14112e');
    gradient.addColorStop(1, '#0a0918');
    context.fillStyle = gradient;
    context.fillRect(0, 0, 64, 64);

    context.fillStyle = '#0b0a1c';
    context.fillRect(14, 12, 36, 40);
    context.fillStyle = '#171331';
    context.fillRect(10, 8, 44, 12);
    context.fillStyle = '#22d3ee';
    context.globalAlpha = 0.75;
    context.fillRect(20, 24, 8, 4);
    context.fillRect(36, 24, 8, 4);
    context.globalAlpha = 1;
    context.fillStyle = '#8b5cf6';
    context.fillRect(26, 42, 12, 3);
  };

  if (!skinUrl) {
    placeholder();
    return;
  }

  loadImage(skinUrl)
    .then((image) => {
      context.imageSmoothingEnabled = false;
      context.clearRect(0, 0, 64, 64);
      context.drawImage(image, 8, 8, 8, 8, 0, 0, 64, 64);
      context.drawImage(image, 40, 8, 8, 8, 0, 0, 64, 64);
    })
    .catch(placeholder);
}

export { SKIN_SIZE };
