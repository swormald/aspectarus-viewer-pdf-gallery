// Shows publications as sheets on a wall. People pan across it and zoom from the whole library to one page.
// Each viewer's stylesheet names the shape of its wall in --shape.
const format = 'aspectarus.publications.v1';
const pdfjsUrl = 'https://cdn.jsdelivr.net/npm/pdfjs-dist@6.5.438/';
const marks = ['Library', 'Titles', 'Page']; // the zoom, from one end to the other
const sheet = { width: 1, height: 1.35, gap: 0.08 }; // the wall is measured in widths of a sheet
const step = { x: sheet.width + sheet.gap, y: sheet.height + sheet.gap };
const focusZoom = 0.75; // how close a flight to a paper gets
const atEnd = 0.98;
const flightDuration = 650;
const design = 200; // a sheet's text is laid out as if the sheet were this wide
const css = `
.publication-wall { position: relative; height: 100%; overflow: hidden; background: var(--canvas); font-family: var(--font); }
.publication-wall canvas { display: block; width: 100%; height: 100%; cursor: grab; touch-action: none; }
.publication-wall canvas:active { cursor: grabbing; }
.publication-wall canvas:focus-visible { outline: 3px solid var(--focus); outline-offset: -3px; }
.publication-wall__shade { position: absolute; inset: 0; background: var(--shade, none); pointer-events: none; }
.publication-wall p { position: absolute; margin: 0; pointer-events: none; }
.publication-wall__name {
  width: max-content;
  max-width: min(20rem, 80%);
  padding: 0.2rem 0.45rem 0.25rem;
  translate: -50%;
  border: 2px solid var(--mark);
  background: #FFF;
  font-size: 0.75rem;
  font-weight: 600;
  line-height: 1.3;
}
.publication-wall__count { bottom: 0; left: 0; padding: 0.2rem 0.5rem; background: rgb(255 255 255 / 0.88); font-size: 0.7rem; }
.publication-wall [hidden] { display: none; }
`;
const maximumPages = 24; // drawn PDF pages to keep
const chunk = 2 ** 18; // bytes of a PDF to fetch at a time

// warp bends the flat wall. It takes a point and the size of the page in pixels, both from the middle of the page, and
// returns undefined for what is out of sight.
const shapes = {
  // A dome that shows the whole library.
  wall: {
    stretch: 1,
    warp(x, y, page) {
      const radius = 1.5 * Math.max(page.width, page.height);
      const angle = Math.hypot(x, y) / radius;
      if (angle > 1.4) return;
      const closer = (angle ? Math.sin(angle) / angle : 1) / (1 + (1 - Math.cos(angle)) / 2);
      return [x * closer, y * closer];
    },
  },
  // Flat, and endless in every direction. Every other column is half a sheet lower, and they trail behind.
  columns: { stretch: 1, endless: { x: true, y: true }, trails: true, warp: (x, y) => [x, y] },
  // The inside of a ring, which comes closer to the left and right.
  room: {
    stretch: 3,
    endless: { x: true },
    warp(x, y, page) {
      const radius = 1.15 * page.width;
      const angle = x / radius;
      if (Math.abs(angle) > 0.9) return;
      const larger = 1 / (1 - 0.9 * (1 - Math.cos(angle)));
      return [radius * Math.sin(angle) * larger, y * larger];
    },
  },
};
const fewest = 12; // papers that an endless wall needs

const clamp = (value, low, high) => Math.min(high, Math.max(low, value));

function shortAuthors(authors = '') {
  const [first, ...others] = authors.split(',');
  return first.replace(/\.$/, '') + (others.length ? ' et al.' : '');
}

// Breaks text into lines. Every character is equally wide, so counting them is enough.
function wrap(text, length, maximum) {
  const lines = [''];
  for (const word of text.split(/\s+/)) {
    if (lines.at(-1) && lines.at(-1).length + word.length >= length) lines.push('');
    lines[lines.length - 1] += (lines.at(-1) && ' ') + word;
  }
  return lines.length > maximum ? [...lines.slice(0, maximum - 1), `${lines[maximum - 1].slice(0, length - 1)}…`] : lines;
}

// Gives each paper a place, the first ones in the middle, on a wall with the given proportion.
function arrange(papers, proportion, staggered) {
  let columns = Math.max(1, Math.round(Math.sqrt(papers.length * proportion * step.y / step.x)));
  if (staggered) columns += columns % 2;
  const rows = Math.ceil(papers.length / columns);
  const cells = Array.from({ length: columns * rows }, (_, index) => {
    const column = index % columns;
    const x = column - (columns - 1) / 2;
    const y = Math.floor(index / columns) - (rows - 1) / 2 + (staggered && column % 2 ? 0.5 : 0);
    return { x: x * step.x, y: y * step.y, ring: Math.max(Math.abs(x) / columns, Math.abs(y) / rows), distance: Math.hypot(x * step.x, y * step.y) };
  }).sort((a, b) => a.ring - b.ring || a.distance - b.distance);
  papers.forEach((paper, index) => Object.assign(paper, { x: cells[index].x, y: cells[index].y }));
  return { width: columns * step.x, height: rows * step.y };
}

// Draws the first pages of the PDFs that the db stores. onChange is called when there is a new one.
function createPages(onChange) {
  const pages = new Map(); // paper -> { document, canvas, width, failed }
  let library;
  let active = 0;

  async function start() {
    const pdfjs = await import(`${pdfjsUrl}legacy/build/pdf.min.mjs`);
    pdfjs.GlobalWorkerOptions.workerSrc = `${pdfjsUrl}legacy/build/pdf.worker.min.mjs`;
    // Browsers refuse a module worker in a sandboxed frame, but allow a classic one that imports the module.
    const code = `import(${JSON.stringify(pdfjs.GlobalWorkerOptions.workerSrc)});`;
    const port = new Worker(URL.createObjectURL(new Blob([code], { type: 'text/javascript' })));
    await new Promise((resolve, reject) => {
      port.addEventListener('message', resolve, { once: true });
      port.addEventListener('error', reject, { once: true });
    });
    return { pdfjs, worker: new pdfjs.PDFWorker({ port }) };
  }

  async function get(url, begin, end) {
    const response = await fetch(url, { headers: { Range: `bytes=${begin}-${end - 1}` } });
    if (response.status !== 206) throw new Error(`${url} can't be read in parts (${response.status}).`);
    return new Uint8Array(await response.arrayBuffer());
  }

  // Fetches only the parts of the file that the first page needs.
  async function open({ url, size }) {
    library ??= start();
    const [{ pdfjs, worker }, bytes] = await Promise.all([library, get(url, 0, Math.min(chunk, size))]);
    const range = new pdfjs.PDFDataRangeTransport(size, bytes, true);
    const failed = new Promise((_, reject) => {
      range.requestDataRange = (begin, end) => get(url, begin, end).then(part => range.onDataRange(begin, part), reject);
    });
    const { promise } = pdfjs.getDocument({
      worker,
      range,
      rangeChunkSize: chunk,
      disableAutoFetch: true,
      cMapUrl: `${pdfjsUrl}cmaps/`,
      iccUrl: `${pdfjsUrl}iccs/`,
      standardFontDataUrl: `${pdfjsUrl}standard_fonts/`,
      wasmUrl: `${pdfjsUrl}wasm/`,
      useWorkerFetch: true,
    });
    return { document: await Promise.race([promise, failed]), failed };
  }

  async function draw(paper, entry, width) {
    active += 1;
    entry.drawing = true;
    try {
      entry.opened ??= await open(paper.pdf);
      const page = await Promise.race([entry.opened.document.getPage(1), entry.opened.failed]);
      const viewport = page.getViewport({ scale: width / page.getViewport({ scale: 1 }).width });
      const canvas = Object.assign(document.createElement('canvas'), { width, height: Math.round(viewport.height) });
      await Promise.race([page.render({ canvas, viewport }).promise, entry.opened.failed]);
      Object.assign(entry, { canvas, width });
    } catch (error) {
      // The sheet keeps its title.
      console.warn(error);
      entry.failed = true;
    }
    entry.drawing = false;
    active -= 1;
    onChange();
  }

  // The page of a paper, if it's ready. Starts to draw it at least this wide if it isn't.
  return (paper, wanted) => {
    let entry = pages.get(paper.id);
    if (!entry) {
      entry = { width: 0 };
      if (pages.size >= maximumPages) {
        const [[oldest, { opened }]] = pages;
        opened?.document.destroy();
        pages.delete(oldest);
      }
    }
    // The ones that were used last are kept.
    pages.delete(paper.id);
    pages.set(paper.id, entry);
    const width = clamp(2 ** Math.ceil(Math.log2(wanted)), 256, 2048);
    if (width > entry.width && !entry.drawing && !entry.failed && active < 2) draw(paper, entry, width);
    return entry.canvas;
  };
}

export function mount(container, { data, selected, view: startView, onSelect, onView }) {
  const root = document.createElement('section');
  root.className = 'publication-wall';
  root.setAttribute('aria-label', 'Publications');
  root.innerHTML = `
    <style>${css}</style>
    <canvas tabindex="0" role="application" aria-label="Wall of publications. Use the arrow keys to go from one to the next."></canvas>
    <div class="publication-wall__shade"></div>
    <p class="publication-wall__name" hidden></p>
    <p class="publication-wall__count" role="status"></p>`;
  container.replaceChildren(root);
  const canvas = root.querySelector('canvas');
  const shade = root.querySelector('.publication-wall__shade');
  const name = root.querySelector('.publication-wall__name');
  const count = root.querySelector('.publication-wall__count');
  const context = canvas.getContext('2d');
  const styles = getComputedStyle(root);
  const color = key => styles.getPropertyValue(`--${key}`);
  const shape = shapes[styles.getPropertyValue('--shape').trim()];
  const pageOf = createPages(() => schedule());

  let papers = [];
  let wall = { width: 1, height: 1 };
  let page = { width: 0, height: 0 };
  let scales = { least: 1, most: 2 }; // pixels for the width of a sheet, at both ends of the zoom
  let view = { x: 0, y: 0, zoom: 0 };
  let hovered;
  let flight;
  let flightEnd = 0;
  let frame;
  let settling;
  let endless = {}; // the directions in which the wall repeats
  let glide; // how fast the wall still moves after a drag
  const trail = Array(8).fill(0); // where columns still are, by how far they are from the middle

  const scaleAt = zoom => scales.least * (scales.most / scales.least) ** zoom;
  const paperOf = id => papers.find(paper => paper.id === id);

  // How far a paper is from the middle of the view. On an endless wall that's its nearest copy.
  function offsetOf({ x, y }) {
    const nearest = (distance, size, repeats) => repeats ? distance - Math.round(distance / size) * size : distance;
    return { x: nearest(x - view.x, wall.width, endless.x), y: nearest(y - view.y, wall.height, endless.y) };
  }
  const distanceTo = paper => {
    const { x, y } = offsetOf(paper);
    return Math.hypot(x, y);
  };
  const middlePaper = () => papers.reduce((best, paper) => distanceTo(paper) < distanceTo(best) ? paper : best);

  // From an offset on the wall to the page, and back.
  function project(x, y, scale = scaleAt(view.zoom)) {
    const point = shape.warp(x * scale, y * scale, page);
    return point && [page.width / 2 + point[0], page.height / 2 + point[1]];
  }
  function unwarp(x, y) {
    let point = [x, y];
    for (let i = 0; i < 16; i++) {
      const warped = shape.warp(...point, page);
      if (!warped) break;
      point = [point[0] + x - warped[0], point[1] + y - warped[1]];
    }
    return point;
  }
  function unproject(left, top, zoom = view.zoom) {
    const [x, y] = unwarp(left - page.width / 2, top - page.height / 2);
    return { x: x / scaleAt(zoom), y: y / scaleAt(zoom) };
  }

  function drawText({ lines, year, journal, pdf }) {
    const margin = 14;
    const bottom = design * sheet.height - margin;
    context.fillStyle = color('ink');
    context.font = `400 8px ${styles.fontFamily}`;
    context.fillText(journal, margin, margin + 7);
    context.fillRect(margin, margin + 12, design - 2 * margin, 0.75);
    context.font = `600 14px ${styles.fontFamily}`;
    lines.title.forEach((line, index) => context.fillText(line, margin, margin + 32 + index * 18));
    context.font = `400 9px ${styles.fontFamily}`;
    lines.authors.forEach((line, index) => context.fillText(line, margin, margin + 38 + lines.title.length * 18 + index * 12));
    context.fillRect(margin, bottom - 13, design - 2 * margin, 0.75);
    context.font = `600 9px ${styles.fontFamily}`;
    context.fillText(year, margin, bottom);
    context.textAlign = 'right';
    context.fillText(pdf ? 'READ HERE' : 'LINK', design - margin, bottom);
    context.textAlign = 'left';
  }

  function drawSheet(paper, scale, density) {
    const { x: middle, y } = offsetOf(paper);
    const level = Math.abs(middle) / step.x * 0.8;
    const behind = shape.trails && trail[Math.min(trail.length - 1, Math.floor(level))] * scales.least / scale;
    const centre = y + (behind || 0);
    const corners = [[-1, 0], [1, 0], [0, -1], [0, 1]].map(([across, along]) =>
      project(middle + across * sheet.width / 2, centre + along * sheet.height / 2, scale));
    if (corners.includes(undefined)) return;
    const [[left, leftY], [right, rightY], [topX, top], [bottomX, bottom]] = corners;
    const width = Math.hypot(right - left, rightY - leftY);
    const height = Math.hypot(bottomX - topX, bottom - top);
    const [x, over] = [(left + right) / 2, (leftY + rightY) / 2];
    if (x + width < 0 || x - width > page.width || over + height < 0 || over - height > page.height) return;

    // From here on the sheet is flat, and design units wide.
    const across = [(right - left) / design, (rightY - leftY) / design];
    const down = [(bottomX - topX) / design / sheet.height, (bottom - top) / design / sheet.height];
    context.setTransform(
      density * across[0], density * across[1], density * down[0], density * down[1],
      density * (x - (across[0] + down[0] * sheet.height) * design / 2), density * (over - (across[1] + down[1] * sheet.height) * design / 2),
    );
    const tall = design * sheet.height;
    const unit = design / width; // one pixel
    context.fillStyle = paper.pdf ? '#FFF' : color('paper');
    context.fillRect(0, 0, design, tall);
    const picture = paper.pdf && width > 60 && pageOf(paper, width * density);
    if (picture) {
      const fit = Math.min(design / picture.width, tall / picture.height);
      context.drawImage(picture, (design - picture.width * fit) / 2, (tall - picture.height * fit) / 2, picture.width * fit, picture.height * fit);
    } else if (width > 75) {
      drawText(paper);
    } else if (width > 8) {
      // Too small to read, so bars stand for the lines of the title.
      context.fillStyle = color('ink');
      context.globalAlpha = 0.55;
      for (const [index, line] of paper.lines.title.entries()) context.fillRect(20, 30 + index * 26, line.length * 8.4, 12);
      context.globalAlpha = 1;
    }
    const marked = paper.id === selected || paper === hovered;
    context.lineWidth = unit * (paper.id === selected ? 3 : marked ? 2 : width > 40 ? 1.25 : 0.75);
    context.strokeStyle = color(marked ? 'mark' : 'ink');
    context.strokeRect(0, 0, design, tall);
  }

  function render() {
    frame = undefined;
    if (!page.width || !page.height) return;
    if (flight) advance();
    if (glide) slide();
    if (shape.trails) follow();
    const density = canvas.width / page.width;
    const scale = scaleAt(view.zoom);
    context.setTransform(1, 0, 0, 1, 0, 0);
    context.clearRect(0, 0, canvas.width, canvas.height);
    context.imageSmoothingQuality = 'high';
    const front = [];
    for (const paper of papers) {
      if (paper.id === selected || paper === hovered) front.push(paper);
      else drawSheet(paper, scale, density);
    }
    for (const paper of front) drawSheet(paper, scale, density);
    // The edges clear when one page fills the view.
    shade.style.opacity = clamp((1 - view.zoom) * 4, 0, 1);
    showName(scale);
  }

  function schedule() {
    frame ??= requestAnimationFrame(render);
  }

  // The title of the sheet under the pointer, while it's too small to read.
  function showName(scale) {
    name.hidden = !hovered || scale > 140;
    if (name.hidden) return;
    const { x: middle, y: over } = offsetOf(hovered);
    const [x, bottom] = project(middle, over + sheet.height / 2, scale) ?? [0, 0];
    const [, top] = project(middle, over - sheet.height / 2, scale) ?? [0, 0];
    name.textContent = hovered.title;
    name.style.left = `${clamp(x, name.offsetWidth / 2 + 8, page.width - name.offsetWidth / 2 - 8)}px`;
    name.style.top = `${bottom + name.offsetHeight + 24 > page.height ? top - name.offsetHeight - 8 : bottom + 8}px`;
  }

  function moveTo(next) {
    const zoom = clamp(next.zoom, 0, 1);
    // All the way out a wall that ends stays in the middle. Closer, any sheet can come to the middle.
    const room = 1 - scales.least / scaleAt(zoom);
    const limit = size => Math.max(0, (size - 1) / 2) * room;
    const within = (value, size, repeats) => repeats ? value : clamp(value, -limit(size), limit(size));
    const before = view;
    view = { zoom, x: within(next.x, wall.width, endless.x), y: within(next.y, wall.height, endless.y) };
    // Columns keep some of the distance that the wall moved, more of it far from the middle.
    if (shape.trails) trail.forEach((behind, level) => { trail[level] = clamp(behind + (view.y - before.y) * scaleAt(zoom) / scales.least * Math.min(0.8, level * 0.13), -limitOfTrail(), limitOfTrail()); });
    onView?.({ ...view, marks });
    schedule();
    clearTimeout(settling);
    if (zoom >= atEnd && !flight && !glide) settling = setTimeout(settle, 250);
  }

  const limitOfTrail = () => 90 / scales.least; // pixels

  // Brings the trailing columns back into place.
  function follow() {
    let still = true;
    trail.forEach((behind, level) => {
      trail[level] = behind * 0.88;
      if (Math.abs(trail[level]) * scales.least > 0.3) still = false;
      else trail[level] = 0;
    });
    if (!still) schedule();
  }

  // Lets the wall move on for a moment after a drag.
  function slide() {
    const { x, y } = glide;
    glide = Math.hypot(x, y) > 0.4 ? { x: x * 0.93, y: y * 0.93 } : undefined;
    const scale = scaleAt(view.zoom);
    moveTo({ zoom: view.zoom, x: view.x - x / scale, y: view.y - y / scale });
  }

  // All the way in, the nearest paper comes to the middle, and is the one to go on to.
  function settle() {
    if (pointers.size || !papers.length) return;
    const nearest = middlePaper();
    const fresh = nearest.id !== selected;
    selected = nearest.id;
    if (distanceTo(nearest) > 0.01) flyTo(nearest, view.zoom);
    else flightEnd = performance.now() + flightDuration;
    if (fresh) onSelect?.(selected);
  }

  function flyTo(paper, zoom) {
    const { x, y } = offsetOf(paper);
    const target = { x: view.x + x, y: view.y + y, zoom };
    glide = undefined;
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return moveTo(target);
    flight = { from: view, to: target, start: performance.now() };
    flightEnd = flight.start + flightDuration;
    schedule();
  }
  function advance() {
    const { from, to, start } = flight;
    const time = clamp((performance.now() - start) / flightDuration, 0, 1);
    const part = time * time * (3 - 2 * time);
    if (time === 1) flight = undefined;
    moveTo({ x: from.x + (to.x - from.x) * part, y: from.y + (to.y - from.y) * part, zoom: from.zoom + (to.zoom - from.zoom) * part });
  }

  // Zooms while the wall stays put under one point of the page.
  function zoomAt(left, top, zoom) {
    flight = undefined;
    glide = undefined;
    const next = clamp(zoom, 0, 1);
    const before = unproject(left, top);
    const after = unproject(left, top, next);
    moveTo({ zoom: next, x: view.x + before.x - after.x, y: view.y + before.y - after.y });
  }

  function go(id) {
    // A host sends the user's pick back through update(); don't restart that flight.
    if (id === selected && performance.now() < flightEnd) return;
    selected = id;
    const paper = paperOf(id);
    if (paper) flyTo(paper, Math.max(view.zoom, focusZoom));
    schedule();
  }

  function choose(paper) {
    go(paper.id);
    onSelect?.(paper.id);
  }

  function sheetAt(left, top) {
    const point = unproject(left, top);
    return papers.find(paper => {
      const { x, y } = offsetOf(paper);
      // Half of the gap around a sheet belongs to it.
      return Math.abs(x - point.x) <= step.x / 2 && Math.abs(y - point.y) <= step.y / 2;
    });
  }

  function resize() {
    const { clientWidth: width, clientHeight: height } = root;
    if (!width || !height) return;
    const middle = papers.length && page.width ? middlePaper() : undefined;
    const offset = middle && offsetOf(middle);
    page = { width, height };
    const density = Math.min(2, devicePixelRatio);
    canvas.width = width * density;
    canvas.height = height * density;
    // Room for the ruler and the callouts at the sides of a wall that ends.
    const free = { width: Math.max(width * 0.7, width - 176), height: height - 64 };
    endless = papers.length < fewest ? {} : shape.endless ?? {};
    wall = arrange(papers, (endless.x ? width / height : free.width / free.height) * (endless.x ? shape.stretch : 1), endless.y);
    const most = Math.min(free.width, free.height / sheet.height);
    const [flatWidth] = unwarp(free.width / 2, 0);
    const [, flatHeight] = unwarp(0, free.height / 2);
    // An endless wall always fills the page, without showing any paper twice.
    const fits = endless.x
      ? Math.max(unwarp(width / 2, 0)[0] * 2 / wall.width, (endless.y ? height : free.height) / wall.height)
      : Math.min(flatWidth * 2 / wall.width, flatHeight * 2 / wall.height);
    scales = { most, least: Math.min(most / 2, fits) };
    // The sheets can have new places, so the view stays with the one in the middle.
    moveTo(middle ? { zoom: view.zoom, x: middle.x - offset.x, y: middle.y - offset.y } : view);
  }

  function showData() {
    papers = data.filter(set => set.format === format).flatMap(({ url, records }) => records.map(record => {
      const { id, title, author_citation: authors, journal, year, pdf_asset: asset } = record;
      const lines = { title: wrap(title, 20, 8), authors: wrap(shortAuthors(authors), 31, 2) };
      return { id, title, year: year ?? '', journal: wrap(journal ?? '', 35, 1)[0], lines, pdf: asset && { url: new URL(asset.path, url).href, size: asset.bytes } };
    }));
    // Papers that can be read here come first, so they are in the middle.
    papers.sort((a, b) => Boolean(b.pdf) - Boolean(a.pdf));
    hovered = undefined;
    const readable = papers.filter(({ pdf }) => pdf).length;
    count.textContent = papers.length
      ? `${papers.length.toLocaleString('en')} ${papers.length === 1 ? 'publication' : 'publications'}${readable ? `, ${readable.toLocaleString('en')} to read here` : ''}`
      : 'No publications found.';
  }

  const pointers = new Map(); // pointer id -> { left, top }
  let moved = 0;
  let speed;
  const at = event => {
    const { left, top } = canvas.getBoundingClientRect();
    return { left: event.clientX - left, top: event.clientY - top };
  };
  canvas.addEventListener('pointerdown', event => {
    if (event.button) return;
    canvas.setPointerCapture(event.pointerId);
    if (!pointers.size) {
      moved = 0;
      speed = { x: 0, y: 0, time: 0 };
    }
    glide = undefined;
    pointers.set(event.pointerId, at(event));
    flight = undefined;
  });
  canvas.addEventListener('pointermove', event => {
    const now = at(event);
    const before = pointers.get(event.pointerId);
    if (!before) {
      const paper = event.pointerType === 'mouse' ? sheetAt(now.left, now.top) : undefined;
      if (paper !== hovered) {
        hovered = paper;
        canvas.style.cursor = paper ? 'pointer' : '';
        schedule();
      }
      return;
    }
    moved += Math.hypot(now.left - before.left, now.top - before.top);
    if (moved >= 6) hovered = undefined;
    if (pointers.size === 1) {
      const from = unproject(before.left, before.top);
      const to = unproject(now.left, now.top);
      moveTo({ zoom: view.zoom, x: view.x + from.x - to.x, y: view.y + from.y - to.y });
      speed = { x: speed.x * 0.5 + (now.left - before.left) * 0.5, y: speed.y * 0.5 + (now.top - before.top) * 0.5, time: performance.now() };
    } else {
      const other = [...pointers].find(([id]) => id !== event.pointerId)[1];
      const spread = point => Math.max(20, Math.hypot(point.left - other.left, point.top - other.top));
      zoomAt((now.left + other.left) / 2, (now.top + other.top) / 2, view.zoom + Math.log(spread(now) / spread(before)) / Math.log(scales.most / scales.least));
    }
    pointers.set(event.pointerId, now);
  });
  const release = event => {
    if (!pointers.delete(event.pointerId) || pointers.size) return;
    if (event.type === 'pointerup' && moved < 6) {
      const { left, top } = at(event);
      const paper = sheetAt(left, top);
      if (paper) return choose(paper);
    }
    if (performance.now() - speed.time < 60 && !matchMedia('(prefers-reduced-motion: reduce)').matches) glide = speed;
    moveTo(view);
  };
  canvas.addEventListener('pointerup', release);
  canvas.addEventListener('pointercancel', release);
  canvas.addEventListener('pointerleave', () => {
    hovered = undefined;
    schedule();
  });
  canvas.addEventListener('wheel', event => {
    event.preventDefault();
    const { left, top } = at(event);
    const distance = event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? page.height : 1) * (event.ctrlKey ? 8 : 1);
    // Sideways scrolling pans.
    if (Math.abs(event.deltaX) > Math.abs(event.deltaY)) {
      flight = undefined;
      moveTo({ ...view, x: view.x + event.deltaX / scaleAt(view.zoom) });
    } else {
      zoomAt(left, top, view.zoom - distance * 0.0014 / Math.log(scales.most / scales.least));
    }
  }, { passive: false });
  canvas.addEventListener('keydown', event => {
    const direction = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[event.key];
    if (!direction || !papers.length) return;
    event.preventDefault();
    const from = paperOf(selected) ?? papers[0];
    const start = offsetOf(from);
    // The nearest sheet in that direction. In a staggered column it's half a sheet higher or lower.
    const next = !selected ? from : papers.find(paper => {
      const { x, y } = offsetOf(paper);
      const across = x - start.x - direction[0] * step.x;
      const along = y - start.y - direction[1] * step.y;
      return Math.abs(across) < 0.1 && along > -0.1 - step.y / 2 * Math.abs(direction[0]) && along < 0.1;
    });
    if (next) choose(next);
  });

  showData();
  resize();
  const start = paperOf(selected);
  moveTo({ zoom: startView?.zoom ?? (start ? focusZoom : 0), x: start?.x ?? startView?.x ?? 0, y: start?.y ?? startView?.y ?? 0 });
  new ResizeObserver(() => {
    if (root.clientWidth !== page.width || root.clientHeight !== page.height) resize();
  }).observe(root);
  trail.fill(0);
  for (const weight of [400, 600]) document.fonts.load(`${weight} 12px ${styles.fontFamily}`).then(schedule);

  return {
    update(changes) {
      if ('data' in changes) {
        ({ data } = changes);
        showData();
        page = { width: 0, height: 0 };
        flight = undefined;
        view = { x: 0, y: 0, zoom: Math.min(view.zoom, focusZoom) };
        resize();
      }
      if ('selected' in changes) go(changes.selected);
      if (changes.view) {
        flight = undefined;
        moveTo({ ...view, ...changes.view });
      }
    },
  };
}
