import { CATEGORIES, CREATOR_INFO, GIF_CATALOG, PACKS } from './catalog.js';
import { decodeGifFrames, encodeGifFrames } from './gif-codec.js';

const state = {
  category: 'all',
  tag: '',
  search: '',
  gridBg: 'bg-paper',
  stageIndex: 0,
  studioGifId: 'orange-cat-dj',
  studioBgColor: 'transparent',
  studioSpeed: 1,
  studioCaptionStyle: 'impact',
  studioTopText: 'DJ MEOWMIX',
  studioBottomText: 'DROPPING THE BEAT',
};

const decodedCache = new Map();
let studioFrames = null;
let studioFrameIdx = 0;
let studioTimer = null;

// Elements
const toastEl = document.getElementById('toast');
const statsRow = document.getElementById('statsRow');
const stagePreview = document.getElementById('stagePreview');
const stageImg = document.getElementById('stageImg');
const stageCaption = document.getElementById('stageCaption');
const stageDots = document.getElementById('stageDots');
const stageCopyBtn = document.getElementById('stageCopyBtn');
const stageDownloadBtn = document.getElementById('stageDownloadBtn');
const categoryTabs = document.getElementById('categoryTabs');
const tagChips = document.getElementById('tagChips');
const searchInput = document.getElementById('searchInput');
const gifGrid = document.getElementById('gifGrid');
const resultCount = document.getElementById('resultCount');
const packsGrid = document.getElementById('packsGrid');

// Studio elements
const studioCanvas = document.getElementById('studioCanvas');
const studioCtx = studioCanvas.getContext('2d');
const studioPane = document.getElementById('studioPane');
const studioFrame = document.getElementById('studioFrame');
const studioGifSelect = document.getElementById('studioGifSelect');
const topTextInput = document.getElementById('topTextInput');
const bottomTextInput = document.getElementById('bottomTextInput');
const captionStyleSelect = document.getElementById('captionStyleSelect');
const speedSelect = document.getElementById('speedSelect');
const exportGifBtn = document.getElementById('exportGifBtn');
const resetStudioBtn = document.getElementById('resetStudioBtn');
const exportStatus = document.getElementById('exportStatus');

let toastTimer = null;
function showToast(msg) {
  toastEl.textContent = msg;
  toastEl.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toastEl.classList.remove('show'), 2400);
}

async function copyText(text, successMsg) {
  try {
    await navigator.clipboard.writeText(text);
    showToast(successMsg);
  } catch {
    const ta = document.createElement('textarea');
    ta.value = text;
    document.body.appendChild(ta);
    ta.select();
    document.execCommand('copy');
    ta.remove();
    showToast(successMsg);
  }
}

function getGifSrc(item) {
  return `gifs/${encodeURIComponent(item.file)}`;
}

function getGifUrl(item) {
  return new URL(getGifSrc(item), window.location.href).href;
}

// ============================================================
// Stats & Hero Live Stage
// ============================================================

function renderStats() {
  statsRow.innerHTML = CREATOR_INFO.stats
    .map(
      (s) => `
      <div class="stat-chip">
        <strong>${s.value}</strong>
        <span>${s.label}</span>
      </div>
    `
    )
    .join('');
}

const featuredList = GIF_CATALOG.filter((g) => g.featured);

function updateStage(index) {
  state.stageIndex = (index + featuredList.length) % featuredList.length;
  const item = featuredList[state.stageIndex];
  const src = getGifSrc(item);
  stageImg.src = src;
  stageImg.alt = item.title;
  stageCaption.textContent = `${item.title} — "${item.vibe}"`;
  stageDownloadBtn.href = src;
  stageDownloadBtn.setAttribute('download', item.file);

  stageDots.innerHTML = featuredList
    .map(
      (f, idx) => `
      <button class="stage-dot ${idx === state.stageIndex ? 'active' : ''}" data-idx="${idx}" title="${f.title}" type="button">
        <img src="${getGifSrc(f)}" alt="${f.title}" />
      </button>
    `
    )
    .join('');

  stageDots.querySelectorAll('.stage-dot').forEach((btn) => {
    btn.addEventListener('click', () => updateStage(Number(btn.dataset.idx)));
  });
}

document.querySelectorAll('#stageBackdrops .pill-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('#stageBackdrops .pill-btn').forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    stagePreview.className = `stage-preview ${btn.dataset.bg}`;
  });
});

stageCopyBtn.addEventListener('click', () => {
  const item = featuredList[state.stageIndex];
  copyText(getGifUrl(item), `Copied link for ${item.title}!`);
});

// ============================================================
// Catalog Filters & Grid
// ============================================================

function renderCategoryTabs() {
  categoryTabs.innerHTML = CATEGORIES.map((cat) => {
    const count =
      cat.id === 'all'
        ? GIF_CATALOG.length
        : GIF_CATALOG.filter((g) => g.category === cat.id).length;
    return `
      <button
        class="tab-btn ${state.category === cat.id ? 'active' : ''}"
        data-cat="${cat.id}"
        type="button"
      >
        ${cat.label} (${count})
      </button>
    `;
  }).join('');

  categoryTabs.querySelectorAll('.tab-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.category = btn.dataset.cat;
      renderCategoryTabs();
      renderGrid();
    });
  });
}

const POPULAR_TAGS = ['cat', 'dog', 'dance', 'vibe', 'panic', 'wholesome', 'coffee', 'bonk', 'sus'];

function renderTagChips() {
  tagChips.innerHTML =
    `<span style="font-size:0.8rem;font-weight:700;">Moods:</span>` +
    POPULAR_TAGS.map(
      (t) => `
      <button class="tag-chip ${state.tag === t ? 'active' : ''}" data-tag="${t}" type="button">
        #${t}
      </button>
    `
    ).join('') +
    (state.tag
      ? `<button class="tag-chip" data-tag="" type="button" style="background:#fef2f2;">Clear ✕</button>`
      : '');

  tagChips.querySelectorAll('.tag-chip').forEach((btn) => {
    btn.addEventListener('click', () => {
      const next = btn.dataset.tag;
      state.tag = state.tag === next ? '' : next;
      renderTagChips();
      renderGrid();
    });
  });
}

function getFilteredGifs() {
  const q = state.search.trim().toLowerCase();
  return GIF_CATALOG.filter((item) => {
    if (state.category !== 'all' && item.category !== state.category) return false;
    if (state.tag && !item.tags.includes(state.tag)) return false;
    if (q) {
      const hay = `${item.title} ${item.vibe} ${item.tags.join(' ')} ${item.category}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}

function renderGrid() {
  const list = getFilteredGifs();
  resultCount.textContent = `Showing ${list.length} of ${GIF_CATALOG.length} loops`;

  if (list.length === 0) {
    gifGrid.innerHTML = `
      <div class="empty-state">
        <h3>No matching animal loops found</h3>
        <p>Try clearing your mood tag or searching "cat", "frog", "corgi", or "tea".</p>
        <button id="clearFiltersBtn" class="btn btn-yellow" type="button">Reset Filters</button>
      </div>
    `;
    document.getElementById('clearFiltersBtn')?.addEventListener('click', () => {
      state.category = 'all';
      state.tag = '';
      state.search = '';
      searchInput.value = '';
      renderCategoryTabs();
      renderTagChips();
      renderGrid();
    });
    return;
  }

  gifGrid.innerHTML = list
    .map((item) => {
      const dur = (item.frames / item.fps).toFixed(1);
      const src = getGifSrc(item);
      return `
        <article class="gif-card ${item.isNew ? 'is-new' : ''}">
          <div class="gif-stage ${state.gridBg}">
            <div class="gif-badge-row">
              <span class="mini-pill">${item.isNew ? 'NEW · ' : ''}${item.fps} FPS · ${dur}s</span>
              <span class="mini-pill" style="background:${item.accent};">${item.category.replace('-', ' ')}</span>
            </div>
            <img src="${src}" alt="${item.title}" loading="lazy" />
          </div>
          <div class="gif-body">
            <div class="gif-title-row">
              <h3>${item.title}</h3>
            </div>
            <p class="gif-vibe">${item.vibe}</p>
            <div class="gif-tags">
              ${item.tags.slice(0, 4).map((t) => `<span>#${t}</span>`).join('')}
            </div>
            <div class="gif-actions">
              <button class="btn btn-sm copy-gif-btn" data-id="${item.id}" type="button">Copy Link</button>
              <a class="btn btn-lime btn-sm" href="${src}" download="${item.file}">Save .GIF</a>
              <button class="btn btn-yellow btn-sm remix-btn" data-id="${item.id}" type="button">Remix</button>
            </div>
          </div>
        </article>
      `;
    })
    .join('');

  gifGrid.querySelectorAll('.copy-gif-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const item = GIF_CATALOG.find((g) => g.id === btn.dataset.id);
      copyText(getGifUrl(item), `Copied share link for "${item.title}"!`);
    });
  });

  gifGrid.querySelectorAll('.remix-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      loadStudioGif(btn.dataset.id, true);
      document.getElementById('studio').scrollIntoView({ behavior: 'smooth' });
    });
  });
}

searchInput.addEventListener('input', (e) => {
  state.search = e.target.value;
  renderGrid();
});

document.querySelectorAll('[data-grid-bg]').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('[data-grid-bg]').forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    state.gridBg = btn.dataset.gridBg;
    renderGrid();
  });
});

// ============================================================
// Curated Sticker Packs
// ============================================================

function renderPacks() {
  packsGrid.innerHTML = PACKS.map((pack) => {
    const items = pack.ids.map((id) => GIF_CATALOG.find((g) => g.id === id)).filter(Boolean);
    return `
      <article class="pack-card">
        <div class="pack-header" style="background:${pack.color};">
          <h3>${pack.name}</h3>
          <span class="mini-pill">${pack.badge}</span>
        </div>
        <div class="pack-thumbs" style="grid-template-columns: repeat(${Math.min(5, items.length)}, 1fr);">
          ${items
            .map(
              (item) => `
              <button class="pack-thumb" data-id="${item.id}" title="Remix ${item.title}" type="button">
                <img src="${getGifSrc(item)}" alt="${item.title}" />
              </button>
            `
            )
            .join('')}
        </div>
        <div class="pack-foot">
          <p>${pack.description}</p>
          <div style="display:flex; gap:8px; flex-wrap:wrap;">
            <button class="btn btn-sm btn-yellow pack-copy-btn" data-pack="${pack.id}" type="button">
              Copy Pack Links
            </button>
            <button class="btn btn-sm pack-remix-btn" data-id="${items[0].id}" type="button">
              Open in Studio
            </button>
          </div>
        </div>
      </article>
    `;
  }).join('');

  packsGrid.querySelectorAll('.pack-thumb, .pack-remix-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      loadStudioGif(btn.dataset.id, true);
      document.getElementById('studio').scrollIntoView({ behavior: 'smooth' });
    });
  });

  packsGrid.querySelectorAll('.pack-copy-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const pack = PACKS.find((p) => p.id === btn.dataset.pack);
      const links = pack.ids
        .map((id) => GIF_CATALOG.find((g) => g.id === id))
        .filter(Boolean)
        .map((item) => getGifUrl(item))
        .join('\n');
      copyText(links, `Copied all ${pack.ids.length} links from "${pack.name}"!`);
    });
  });
}

// ============================================================
// Remix & Meme Caption Studio (Real Client-Side GIF Export)
// ============================================================

function drawWrappedCaption(ctx, text, isTop, style, width, height) {
  const clean = text.trim();
  if (!clean) return;

  if (style === 'pill') {
    ctx.save();
    const fontSize = Math.max(15, Math.round(height * 0.055));
    ctx.font = `700 ${fontSize}px "Fredoka", "Plus Jakarta Sans", system-ui, sans-serif`;
    const metrics = ctx.measureText(clean);
    const padX = 14;
    const boxW = Math.min(width - 20, metrics.width + padX * 2);
    const boxH = fontSize + 12;
    const bx = (width - boxW) / 2;
    const by = isTop ? 10 : height - boxH - 10;

    ctx.fillStyle = '#FFD60A';
    ctx.strokeStyle = '#18181B';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.roundRect(bx, by, boxW, boxH, 999);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = '#18181B';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(clean, width / 2, by + boxH / 2 + 1, width - 36);
    ctx.restore();
    return;
  }

  // Classic Meme Impact Stroke
  ctx.save();
  const fontSize = Math.max(20, Math.round(height * 0.075));
  ctx.font = `800 ${fontSize}px Impact, "Fredoka", "Arial Black", sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = isTop ? 'top' : 'bottom';
  ctx.lineJoin = 'round';
  ctx.lineWidth = Math.max(5, Math.round(fontSize * 0.24));
  ctx.strokeStyle = '#18181B';
  ctx.fillStyle = '#FFFFFF';
  const py = isTop ? 12 : height - 12;
  ctx.strokeText(clean.toUpperCase(), width / 2, py, width - 24);
  ctx.fillText(clean.toUpperCase(), width / 2, py, width - 24);
  ctx.restore();
}

function renderCompositeFrame(ctx, frameImageData, width, height) {
  ctx.clearRect(0, 0, width, height);
  if (state.studioBgColor !== 'transparent') {
    ctx.fillStyle = state.studioBgColor;
    ctx.fillRect(0, 0, width, height);
  }

  // Draw decoded GIF frame via temp canvas so alpha composites cleanly
  if (
    !renderCompositeFrame.tmp ||
    renderCompositeFrame.tmp.width !== width ||
    renderCompositeFrame.tmp.height !== height
  ) {
    renderCompositeFrame.tmp = document.createElement('canvas');
    renderCompositeFrame.tmp.width = width;
    renderCompositeFrame.tmp.height = height;
    renderCompositeFrame.tctx = renderCompositeFrame.tmp.getContext('2d');
  }
  renderCompositeFrame.tctx.putImageData(frameImageData, 0, 0);
  ctx.drawImage(renderCompositeFrame.tmp, 0, 0);

  drawWrappedCaption(ctx, state.studioTopText, true, state.studioCaptionStyle, width, height);
  drawWrappedCaption(ctx, state.studioBottomText, false, state.studioCaptionStyle, width, height);
}

function playStudioLoop() {
  clearTimeout(studioTimer);
  if (!studioFrames || studioFrames.length === 0) return;

  const frame = studioFrames[studioFrameIdx % studioFrames.length];
  renderCompositeFrame(studioCtx, frame.imageData, studioCanvas.width, studioCanvas.height);

  studioFrameIdx = (studioFrameIdx + 1) % studioFrames.length;
  const delay = Math.max(20, Math.round(frame.delayMs / state.studioSpeed));
  studioTimer = setTimeout(playStudioLoop, delay);
}

async function loadStudioGif(id, applyDefaultCaptions = false) {
  state.studioGifId = id;
  studioGifSelect.value = id;

  const item = GIF_CATALOG.find((g) => g.id === id);
  if (applyDefaultCaptions && item) {
    state.studioTopText = item.defaultTop;
    state.studioBottomText = item.defaultBottom;
    topTextInput.value = item.defaultTop;
    bottomTextInput.value = item.defaultBottom;
  }

  let decoded = decodedCache.get(id);
  if (!decoded) {
    const res = await fetch(getGifSrc(item));
    const buf = await res.arrayBuffer();
    decoded = decodeGifFrames(buf);
    decodedCache.set(id, decoded);
  }

  studioCanvas.width = decoded.width;
  studioCanvas.height = decoded.height;
  studioFrame.style.aspectRatio = `${decoded.width} / ${decoded.height}`;
  studioFrames = decoded.frames;
  studioFrameIdx = 0;
  playStudioLoop();
}

function initStudio() {
  studioGifSelect.innerHTML = GIF_CATALOG.map(
    (g) => `<option value="${g.id}">${g.title} (${g.category.replace('-', ' ')})</option>`
  ).join('');

  studioGifSelect.addEventListener('change', (e) => loadStudioGif(e.target.value, true));
  topTextInput.addEventListener('input', (e) => {
    state.studioTopText = e.target.value;
  });
  bottomTextInput.addEventListener('input', (e) => {
    state.studioBottomText = e.target.value;
  });
  captionStyleSelect.addEventListener('change', (e) => {
    state.studioCaptionStyle = e.target.value;
  });
  speedSelect.addEventListener('change', (e) => {
    state.studioSpeed = Number(e.target.value);
  });

  document.querySelectorAll('#studioSwatches .swatch').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('#studioSwatches .swatch').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      state.studioBgColor = btn.dataset.color;
    });
  });

  resetStudioBtn.addEventListener('click', () => {
    const item = GIF_CATALOG.find((g) => g.id === state.studioGifId);
    state.studioTopText = item ? item.defaultTop : '';
    state.studioBottomText = item ? item.defaultBottom : '';
    topTextInput.value = state.studioTopText;
    bottomTextInput.value = state.studioBottomText;
  });

  exportGifBtn.addEventListener('click', async () => {
    if (!studioFrames) return;
    exportGifBtn.disabled = true;
    exportStatus.style.display = 'inline-block';
    exportStatus.textContent = 'Encoding custom GIF89a...';

    // Allow UI paint before encoding
    await new Promise((r) => setTimeout(r, 20));

    const off = document.createElement('canvas');
    off.width = studioCanvas.width;
    off.height = studioCanvas.height;
    const octx = off.getContext('2d');

    const composited = studioFrames.map((f) => {
      renderCompositeFrame(octx, f.imageData, off.width, off.height);
      return {
        imageData: octx.getImageData(0, 0, off.width, off.height),
        delayMs: Math.max(20, Math.round(f.delayMs / state.studioSpeed)),
      };
    });

    const blob = encodeGifFrames(composited, off.width, off.height, {
      transparent: state.studioBgColor === 'transparent',
    });

    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${state.studioGifId}-remix.gif`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);

    const kb = (blob.size / 1024).toFixed(1);
    exportStatus.textContent = `Downloaded ${state.studioGifId}-remix.gif (${kb} KB)!`;
    exportGifBtn.disabled = false;
    showToast(`Exported ${state.studioGifId}-remix.gif (${kb} KB)!`);
  });

  loadStudioGif(state.studioGifId, true);
}

// ============================================================
// Header & Creator Misc Controls
// ============================================================

document.getElementById('randomReactionBtn').addEventListener('click', () => {
  const rand = GIF_CATALOG[Math.floor(Math.random() * GIF_CATALOG.length)];
  const featIdx = featuredList.findIndex((f) => f.id === rand.id);
  if (featIdx >= 0) updateStage(featIdx);
  loadStudioGif(rand.id, true);
  searchInput.value = '';
  state.search = '';
  state.category = 'all';
  state.tag = '';
  renderCategoryTabs();
  renderTagChips();
  renderGrid();
  showToast(`Pulled random reaction: ${rand.title}!`);
});

document.getElementById('copyAllLinksBtn').addEventListener('click', () => {
  copyText(window.location.href, 'Copied PAWLOOP showcase link!');
});

document.getElementById('copyBioHandleBtn').addEventListener('click', () => {
  copyText(CREATOR_INFO.handle, `Copied username: ${CREATOR_INFO.handle}`);
});

document.getElementById('copyEmailBtn').addEventListener('click', () => {
  copyText(CREATOR_INFO.email, `Copied email: ${CREATOR_INFO.email}`);
});

document.getElementById('commissionForm').addEventListener('submit', (e) => {
  e.preventDefault();
  const animal = document.getElementById('reqAnimal').value.trim();
  const platform = document.getElementById('reqPlatform').value;
  const action = document.getElementById('reqAction').value.trim();
  const brief = `PAWLOOP Custom GIF Request\nPet/Character: ${animal}\nPlatform: ${platform}\nLoop Idea: ${action}\nCreator: ${CREATOR_INFO.handle} (${CREATOR_INFO.email})`;
  copyText(brief, `Brief copied! Opening email to ${CREATOR_INFO.email}`);
  const subject = encodeURIComponent(`Custom GIF Request: ${animal}`);
  const body = encodeURIComponent(brief);
  window.location.href = `mailto:${CREATOR_INFO.email}?subject=${subject}&body=${body}`;
});

// Boot
renderStats();
updateStage(0);
renderCategoryTabs();
renderTagChips();
renderGrid();
renderPacks();
initStudio();
