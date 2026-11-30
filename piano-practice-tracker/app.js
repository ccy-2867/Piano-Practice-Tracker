import {
  COMPOSERS,
  BUILTIN_PIECES,
  GENRE_ORDER,
  loadBuiltinCatalog,
  inferGenre,
  comparePiecesByOpNo,
  estimatePieceHours,
  getImslpUrl
} from './catalog.js';

const STORAGE_KEY = 'clavier_state_v1';

const DEFAULT_STATE = {
  userPieces: {},
  practicingIds: [],
  customPieces: [],
  loadedComposers: [],
  sessions: [],
  goals: {
    dailyMinutes: 45,
    pieceGoals: []
  },
  darkMode: false
};

let state = loadState();
let currentTab = 'practice';
let repStatusFilter = 'all';
const collapsedGenres = new Set();
const collapsedRepGroups = new Set();
const expandedOpusGroups = new Set();

function loadState() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return structuredClone(DEFAULT_STATE);
    const parsed = JSON.parse(raw);
    const cleanedCustom = Array.isArray(parsed.customPieces)
      ? parsed.customPieces.filter((p) => p && !p.fromOpenOpus && !(p.id && p.id.startsWith('oo-')))
      : [];
    const userPieces = { ...(parsed.userPieces || {}) };
    for (const [id, rec] of Object.entries(userPieces)) {
      if (rec && rec.status === 'wishlist') {
        userPieces[id] = { ...rec, status: 'none' };
      }
    }
    return {
      ...structuredClone(DEFAULT_STATE),
      ...parsed,
      userPieces,
      practicingIds: Array.isArray(parsed.practicingIds) ? parsed.practicingIds : [],
      customPieces: cleanedCustom,
      loadedComposers: [],
      goals: {
        ...DEFAULT_STATE.goals,
        ...(parsed.goals || {}),
        dailyMinutes: parsed.goals?.dailyMinutes || (parsed.goals?.weeklyMinutes ? Math.max(15, Math.round(parsed.goals.weeklyMinutes / 7)) : DEFAULT_STATE.goals.dailyMinutes)
      }
    };
  } catch {
    return structuredClone(DEFAULT_STATE);
  }
}

function saveState() {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
}

function getAllPieces() {
  const byId = new Map();
  for (const p of BUILTIN_PIECES) byId.set(p.id, p);
  for (const p of state.customPieces) byId.set(p.id, p);
  return Array.from(byId.values());
}

function getPieceRecord(pieceId) {
  return state.userPieces[pieceId] || {
    status: 'none',
    currentBpm: 0,
    targetBpm: null,
    notes: ''
  };
}

function showToast(msg) {
  const el = document.getElementById('toast');
  el.textContent = msg;
  el.classList.remove('hidden');
  clearTimeout(showToast._t);
  showToast._t = setTimeout(() => el.classList.add('hidden'), 2600);
}

// --- Level & Progress Calculation ---

function estimateLevel() {
  const pieces = getAllPieces();
  const mastered = [];
  const polishing = [];
  const learning = [];

  for (const p of pieces) {
    const rec = state.userPieces[p.id];
    if (!rec) continue;
    if (rec.status === 'mastered') mastered.push(p.grade);
    else if (rec.status === 'polishing') polishing.push(p.grade);
    else if (rec.status === 'learning') learning.push(p.grade);
  }

  let score = null;
  let basis = '';

  if (mastered.length > 0 || polishing.length > 0) {
    const topMastered = mastered.sort((a, b) => b - a).slice(0, 3);
    const topPolishing = polishing.sort((a, b) => b - a).slice(0, 2).map((g) => g - 0.5);
    const combined = [...topMastered, ...topPolishing];
    score = combined.reduce((a, b) => a + b, 0) / combined.length;
    basis = `Based on ${mastered.length} mastered & ${polishing.length} polishing`;
  } else if (learning.length > 0) {
    score = Math.max(...learning);
    basis = `Exploring Grade ${score} repertoire`;
  } else {
    return { label: 'Not Yet Rated', gradeText: '—', basis: 'Mark pieces in Library to estimate' };
  }

  const rounded = Math.max(1, Math.min(9, Math.round(score)));
  const tiers = {
    1: 'Early Beginner',
    2: 'Beginner',
    3: 'Late Beginner',
    4: 'Early Intermediate',
    5: 'Intermediate',
    6: 'Upper Intermediate',
    7: 'Advanced',
    8: 'Upper Advanced',
    9: 'Concert / Diploma'
  };

  return {
    label: tiers[rounded],
    gradeText: `Grade ${rounded} / 9`,
    basis
  };
}

function getTodayMinutes() {
  const today = new Date();
  today.setHours(0, 0, 0, 0);

  return state.sessions
    .filter((s) => new Date(s.date) >= today)
    .reduce((sum, s) => sum + (Number(s.durationMin) || 0), 0);
}

function getLoggedMinutesForPiece(pieceId) {
  return state.sessions
    .filter((s) => s.pieceId === pieceId)
    .reduce((sum, s) => sum + (Number(s.durationMin) || 0), 0);
}

function formatPieceTimeline(piece) {
  const estHours = estimatePieceHours(piece);
  const loggedMin = getLoggedMinutesForPiece(piece.id);
  const loggedHours = Math.round((loggedMin / 60) * 10) / 10;
  const remainingHours = Math.max(0, estHours - loggedMin / 60);
  const dailyMin = Math.max(10, Number(state.goals.dailyMinutes) || 45);
  const daysLeft = Math.ceil((remainingHours * 60) / dailyMin);
  const totalDays = Math.ceil((estHours * 60) / dailyMin);
  const pct = Math.min(100, Math.round(((loggedMin / 60) / estHours) * 100));

  const fmtSpan = (days) => {
    if (days <= 14) return `~${days} days`;
    const wks = Math.round(days / 7);
    if (wks <= 12) return `~${wks} wks (${days}d)`;
    const mos = Math.round((days / 30) * 10) / 10;
    return `~${mos} mos (${wks} wks)`;
  };

  return {
    estHours,
    loggedHours,
    remainingHours: Math.round(remainingHours * 10) / 10,
    pct,
    shortEst: `Est. ~${estHours} hrs (${fmtSpan(totalDays)} at ${dailyMin}m/day)`,
    remainingText: remainingHours <= 0
      ? `Target ~${estHours} hrs reached (${loggedHours} hrs logged)`
      : `${loggedHours} / ~${estHours} hrs logged · ${fmtSpan(daysLeft)} left at ${dailyMin}m/day`
  };
}

// --- Rendering ---

function renderAll() {
  document.body.classList.toggle('dark', Boolean(state.darkMode));
  const themeBtn = document.getElementById('themeToggleBtn');
  if (themeBtn) themeBtn.textContent = state.darkMode ? '☀️ Light' : '🌙 Dark';

  renderPracticeTab();
  renderRepertoireTab();
  renderLibraryTab();
  renderGoalsTab();
}

function statusBadgeHtml(status) {
  const map = {
    none: ['badge-wishlist', 'Not started'],
    learning: ['badge-learning', 'Learning'],
    polishing: ['badge-polishing', 'Polishing'],
    mastered: ['badge-mastered', 'Performance Ready']
  };
  const entry = map[status] || map.none;
  return `<span class="badge ${entry[0]}">${entry[1]}</span>`;
}

function renderPracticeTab() {
  const todayMin = getTodayMinutes();
  const dailyGoal = state.goals.dailyMinutes || 45;
  const pct = Math.min(100, Math.round((todayMin / dailyGoal) * 100));
  const level = estimateLevel();

  const statsEl = document.getElementById('statsGrid');
  statsEl.innerHTML = `
    <div class="stat-card">
      <div class="stat-label">Today</div>
      <div class="stat-value">${todayMin} <span style="font-size:1rem;font-weight:500;color:var(--text-muted)">/ ${dailyGoal} min</span></div>
      <div class="progress-track"><div class="progress-fill" style="width:${pct}%"></div></div>
      <div class="stat-sub" style="margin-top:6px">${pct}% of daily goal</div>
    </div>
    <div class="stat-card">
      <div class="stat-label">Estimated Level</div>
      <div class="stat-value" style="font-size:1.3rem">${level.label}</div>
      <div class="stat-sub">${level.gradeText} · ${level.basis}</div>
    </div>
    <div class="stat-card">
      <div class="stat-label">Total Sessions</div>
      <div class="stat-value">${state.sessions.length}</div>
      <div class="stat-sub">${state.practicingIds.length} active pieces</div>
    </div>
  `;

  // Active pieces (explicitly added to Currently Practicing)
  const pieces = getAllPieces().filter((p) => state.practicingIds.includes(p.id));

  const activeContainer = document.getElementById('activePiecesList');
  if (pieces.length === 0) {
    activeContainer.innerHTML = `
      <div class="card empty-state">
        <p style="margin:0 0 10px">No active pieces yet.</p>
        <button class="btn-primary" id="goToLibraryBtn">Browse Composers in Library</button>
      </div>
    `;
    document.getElementById('goToLibraryBtn')?.addEventListener('click', () => switchTab('library'));
    return;
  }

  activeContainer.innerHTML = pieces.map((p) => {
    const rec = getPieceRecord(p.id);
    const tl = formatPieceTimeline(p);
    const dateParts = [];
    if (rec.dateStarted) dateParts.push(`Started: ${rec.dateStarted}`);
    if (rec.dateCompleted) dateParts.push(`Performance Ready: ${rec.dateCompleted}`);
    const dateLine = dateParts.length > 0 ? ` · ${dateParts.join(' → ')}` : '';

    return `
      <div class="card">
        <div class="card-header">
          <div>
            <h3 class="piece-title">${escapeHtml(p.title)}</h3>
            <div class="piece-meta">${escapeHtml(p.composer)} · Grade ${p.grade}${dateLine}</div>
            <div class="piece-meta" style="margin-top:4px">⏱️ ${tl.remainingText}</div>
          </div>
          ${statusBadgeHtml(rec.status)}
        </div>
        <div class="progress-track"><div class="progress-fill" style="width:${tl.pct}%"></div></div>
        ${rec.notes ? `<p style="margin:10px 0 0;font-size:0.92rem;color:var(--text-muted)">📝 ${escapeHtml(rec.notes)}</p>` : ''}
        <div class="piece-actions">
          <button class="btn-primary btn-sm log-piece-btn" data-id="${p.id}">+ Log Practice</button>
          <a class="btn btn-secondary btn-sm" href="${getImslpUrl(p)}" target="_blank" rel="noopener noreferrer">📄 IMSLP</a>
          <button class="btn-secondary btn-sm edit-piece-btn" data-id="${p.id}">Edit Dates / Status</button>
          <button class="btn-ghost btn-sm remove-practice-btn" data-id="${p.id}">Remove</button>
        </div>
      </div>
    `;
  }).join('');

  activeContainer.querySelectorAll('.log-piece-btn').forEach((btn) =>
    btn.addEventListener('click', () => openLogModal(btn.dataset.id))
  );
  activeContainer.querySelectorAll('.edit-piece-btn').forEach((btn) =>
    btn.addEventListener('click', () => openPieceModal(btn.dataset.id))
  );
  activeContainer.querySelectorAll('.remove-practice-btn').forEach((btn) =>
    btn.addEventListener('click', () => {
      state.practicingIds = state.practicingIds.filter((id) => id !== btn.dataset.id);
      saveState();
      renderPracticeTab();
      showToast('Removed from Currently Practicing');
    })
  );
}

function renderLibraryTab() {
  const search = (document.getElementById('libSearch').value || '').toLowerCase();
  const composerFilter = document.getElementById('libComposer').value;
  const genreFilter = document.getElementById('libGenre').value;
  const statusFilter = document.getElementById('libStatus').value;
  const gradeFilter = document.getElementById('libGrade').value;

  const listEl = document.getElementById('libraryList');
  if (!composerFilter) {
    document.getElementById('libCount').textContent = 'Select a composer to view works';
    listEl.innerHTML = `<div class="card empty-state">Choose a composer above (or select <strong>All Composers</strong>) to view the catalog.</div>`;
    return;
  }

  const all = getAllPieces();
  const filtered = all.filter((p) => {
    const rec = getPieceRecord(p.id);
    const genre = p.genre || inferGenre(p.title);
    if (composerFilter !== 'all' && p.composer !== composerFilter) return false;
    if (genreFilter !== 'all' && genre !== genreFilter) return false;
    if (statusFilter !== 'all' && rec.status !== statusFilter) return false;
    if (gradeFilter === 'beginner' && p.grade > 3) return false;
    if (gradeFilter === 'intermediate' && (p.grade < 4 || p.grade > 6)) return false;
    if (gradeFilter === 'advanced' && p.grade < 7) return false;
    if (search && !(`${p.title} ${p.composer} ${p.era} ${genre}`).toLowerCase().includes(search)) return false;
    return true;
  });

  document.getElementById('libCount').textContent = `${filtered.length} pieces`;

  if (filtered.length === 0) {
    listEl.innerHTML = `<div class="card empty-state">No pieces match your filters. Try clearing filters or adding a custom piece.</div>`;
    return;
  }

  // Show every work when a composer is chosen; otherwise cap at 200 to keep DOM snappy
  const visible = composerFilter !== 'all' ? filtered : filtered.slice(0, 200);

  // Group by genre and sort each group by Op. / Catalog No. and No.
  const grouped = new Map();
  for (const g of GENRE_ORDER) grouped.set(g, []);
  for (const p of visible) {
    const g = p.genre || inferGenre(p.title);
    if (!grouped.has(g)) grouped.set(g, []);
    grouped.get(g).push(p);
  }

  let html = '';
  for (const [genre, items] of grouped.entries()) {
    if (items.length === 0) continue;
    items.sort(comparePiecesByOpNo);
    const isCollapsed = collapsedGenres.has(genre);

    html += `
      <button type="button" class="genre-header" data-genre="${escapeHtml(genre)}" aria-expanded="${!isCollapsed}">
        <span>${escapeHtml(genre)}</span>
        <span class="genre-header-right">
          <span>${items.length}</span>
          <span>${isCollapsed ? '▸ Show' : '▾ Hide'}</span>
        </span>
      </button>
    `;

    if (isCollapsed) continue;

    const renderPieceCard = (p) => {
      const rec = getPieceRecord(p.id);
      const inPractice = state.practicingIds.includes(p.id);
      const tl = formatPieceTimeline(p);
      return `
        <div class="card">
          <div class="card-header">
            <div>
              <h3 class="piece-title">${escapeHtml(p.title)}</h3>
              <div class="piece-meta">${escapeHtml(p.composer)} · ${escapeHtml(p.era)} · ⏱️ ${tl.shortEst}</div>
            </div>
            <div style="display:flex;gap:6px;flex-wrap:wrap;justify-content:flex-end">
              <span class="badge badge-grade">Grade ${p.grade}</span>
              ${statusBadgeHtml(rec.status)}
            </div>
          </div>
          <div class="piece-actions">
            <select class="quick-status-select" data-id="${p.id}" style="width:auto;min-height:36px;padding:4px 10px;font-size:0.86rem">
              <option value="none" ${rec.status === 'none' ? 'selected' : ''}>Not started</option>
              <option value="learning" ${rec.status === 'learning' ? 'selected' : ''}>Learning</option>
              <option value="polishing" ${rec.status === 'polishing' ? 'selected' : ''}>Polishing</option>
              <option value="mastered" ${rec.status === 'mastered' ? 'selected' : ''}>Performance Ready</option>
            </select>
            <button class="${inPractice ? 'btn-secondary' : 'btn-primary'} btn-sm add-lib-practice-btn" data-id="${p.id}" ${inPractice ? 'disabled' : ''}>${inPractice ? '✓ In Practice' : '+ Add Piece'}</button>
            <a class="btn btn-secondary btn-sm" href="${getImslpUrl(p)}" target="_blank" rel="noopener noreferrer">📄 IMSLP</a>
            <button class="btn-secondary btn-sm log-lib-btn" data-id="${p.id}">+ Log</button>
            <button class="btn-ghost btn-sm edit-lib-btn" data-id="${p.id}">Details</button>
          </div>
        </div>
      `;
    };

    let idx = 0;
    while (idx < items.length) {
      const p = items[idx];
      if (!p.opusGroup) {
        html += renderPieceCard(p);
        idx++;
      } else {
        const grpName = p.opusGroup;
        const grpKey = `${p.composer}::${genre}::${grpName}`;
        const grpItems = [];
        while (idx < items.length && items[idx].opusGroup === grpName) {
          grpItems.push(items[idx]);
          idx++;
        }
        const isExpanded = search.length > 0 || expandedOpusGroups.has(grpKey);
        html += `
          <button type="button" class="opus-group-header" data-opus-key="${escapeHtml(grpKey)}" aria-expanded="${isExpanded}">
            <span>${escapeHtml(grpName)}</span>
            <span class="genre-header-right">
              <span>${grpItems.length} studies</span>
              <span>${isExpanded ? '▾ Hide' : '▸ Expand'}</span>
            </span>
          </button>
        `;
        if (isExpanded) {
          html += grpItems.map(renderPieceCard).join('');
        }
      }
    }
  }

  if (composerFilter === 'all' && filtered.length > 200) {
    html += `<p class="stat-sub" style="text-align:center">Showing 200 of ${filtered.length} pieces. Select a composer to see all of their works.</p>`;
  }

  listEl.innerHTML = html;

  listEl.querySelectorAll('.genre-header').forEach((btn) => {
    btn.addEventListener('click', () => {
      const g = btn.dataset.genre;
      if (collapsedGenres.has(g)) collapsedGenres.delete(g);
      else collapsedGenres.add(g);
      renderLibraryTab();
    });
  });

  listEl.querySelectorAll('.opus-group-header').forEach((btn) => {
    btn.addEventListener('click', () => {
      const key = btn.dataset.opusKey;
      if (expandedOpusGroups.has(key)) expandedOpusGroups.delete(key);
      else expandedOpusGroups.add(key);
      renderLibraryTab();
    });
  });

  listEl.querySelectorAll('.quick-status-select').forEach((sel) => {
    sel.addEventListener('change', () => {
      const id = sel.dataset.id;
      const prev = getPieceRecord(id);
      state.userPieces[id] = { ...prev, status: sel.value, updatedAt: new Date().toISOString() };
      saveState();
      renderPracticeTab();
      renderLibraryTab();
      showToast('Repertoire updated');
    });
  });

  listEl.querySelectorAll('.add-lib-practice-btn').forEach((btn) =>
    btn.addEventListener('click', () => {
      const id = btn.dataset.id;
      if (!state.practicingIds.includes(id)) {
        state.practicingIds.push(id);
        saveState();
        renderPracticeTab();
        renderLibraryTab();
        showToast('Added to Currently Practicing');
      }
    })
  );
  listEl.querySelectorAll('.log-lib-btn').forEach((btn) =>
    btn.addEventListener('click', () => openLogModal(btn.dataset.id))
  );
  listEl.querySelectorAll('.edit-lib-btn').forEach((btn) =>
    btn.addEventListener('click', () => openPieceModal(btn.dataset.id))
  );
}

function renderRepertoireTab() {
  const activeStatuses = ['learning', 'polishing', 'mastered'];
  const all = getAllPieces().filter((p) => {
    const st = getPieceRecord(p.id).status;
    if (!activeStatuses.includes(st)) return false;
    if (repStatusFilter !== 'all' && st !== repStatusFilter) return false;
    return true;
  });

  document.getElementById('repCount').textContent = `${all.length} piece${all.length === 1 ? '' : 's'}`;
  const listEl = document.getElementById('repertoireList');

  if (all.length === 0) {
    listEl.innerHTML = `<div class="card empty-state">No pieces in Learning, Polishing, or Performance Ready yet. Mark pieces in the <strong>Library</strong> tab!</div>`;
    return;
  }

  const groups = [
    ['learning', 'Learning'],
    ['polishing', 'Polishing'],
    ['mastered', 'Performance Ready']
  ];

  const genreRank = (p) => {
    const g = p.genre || inferGenre(p.title);
    const idx = GENRE_ORDER.indexOf(g);
    return idx === -1 ? 999 : idx;
  };

  let html = '';
  for (const [statusKey, label] of groups) {
    const items = all
      .filter((p) => getPieceRecord(p.id).status === statusKey)
      .sort((a, b) =>
        a.composer.localeCompare(b.composer) ||
        genreRank(a) - genreRank(b) ||
        comparePiecesByOpNo(a, b)
      );
    if (items.length === 0) continue;
    const isCollapsed = collapsedRepGroups.has(statusKey);

    html += `
      <button type="button" class="genre-header rep-group-header" data-status="${statusKey}" aria-expanded="${!isCollapsed}">
        <span>${label}</span>
        <span class="genre-header-right">
          <span>${items.length}</span>
          <span>${isCollapsed ? '▸ Show' : '▾ Hide'}</span>
        </span>
      </button>
    `;

    if (isCollapsed) continue;

    html += items.map((p) => {
      const rec = getPieceRecord(p.id);
      const inPractice = state.practicingIds.includes(p.id);
      const tl = formatPieceTimeline(p);
      const dates = [
        rec.dateStarted ? `Started: ${rec.dateStarted}` : '',
        rec.dateCompleted ? `Ready: ${rec.dateCompleted}` : ''
      ].filter(Boolean).join(' → ');

      return `
        <div class="card">
          <div class="card-header">
            <div>
              <h3 class="piece-title">${escapeHtml(p.title)}</h3>
              <div class="piece-meta">${escapeHtml(p.composer)} · Grade ${p.grade}${dates ? ` · ${dates}` : ''}</div>
              <div class="piece-meta" style="margin-top:4px">⏱️ ${rec.status === 'mastered' ? `Performance Ready (${tl.loggedHours} hrs logged · Est. ~${tl.estHours} hrs)` : tl.remainingText}</div>
            </div>
            ${statusBadgeHtml(rec.status)}
          </div>
          ${rec.status !== 'mastered' ? `<div class="progress-track"><div class="progress-fill" style="width:${tl.pct}%"></div></div>` : ''}
          ${rec.notes ? `<p style="margin:8px 0 0;font-size:0.9rem;color:var(--text-muted)">📝 ${escapeHtml(rec.notes)}</p>` : ''}
          <div class="piece-actions">
            <select class="rep-status-select" data-id="${p.id}" style="width:auto;min-height:36px;padding:4px 10px;font-size:0.86rem">
              <option value="none" ${rec.status === 'none' ? 'selected' : ''}>Not started</option>
              <option value="learning" ${rec.status === 'learning' ? 'selected' : ''}>Learning</option>
              <option value="polishing" ${rec.status === 'polishing' ? 'selected' : ''}>Polishing</option>
              <option value="mastered" ${rec.status === 'mastered' ? 'selected' : ''}>Performance Ready</option>
            </select>
            <button class="${inPractice ? 'btn-secondary' : 'btn-primary'} btn-sm rep-add-practice-btn" data-id="${p.id}" ${inPractice ? 'disabled' : ''}>${inPractice ? '✓ In Practice' : '+ Add Piece'}</button>
            <a class="btn btn-secondary btn-sm" href="${getImslpUrl(p)}" target="_blank" rel="noopener noreferrer">📄 IMSLP</a>
            <button class="btn-secondary btn-sm rep-log-btn" data-id="${p.id}">+ Log</button>
            <button class="btn-ghost btn-sm rep-edit-btn" data-id="${p.id}">Details</button>
          </div>
        </div>
      `;
    }).join('');
  }

  listEl.innerHTML = html;

  listEl.querySelectorAll('.rep-group-header').forEach((btn) => {
    btn.addEventListener('click', () => {
      const key = btn.dataset.status;
      if (collapsedRepGroups.has(key)) collapsedRepGroups.delete(key);
      else collapsedRepGroups.add(key);
      renderRepertoireTab();
    });
  });

  listEl.querySelectorAll('.rep-status-select').forEach((sel) => {
    sel.addEventListener('change', () => {
      const id = sel.dataset.id;
      const prev = getPieceRecord(id);
      state.userPieces[id] = { ...prev, status: sel.value, updatedAt: new Date().toISOString() };
      saveState();
      renderAll();
      showToast('Repertoire updated');
    });
  });

  listEl.querySelectorAll('.rep-add-practice-btn').forEach((btn) =>
    btn.addEventListener('click', () => {
      const id = btn.dataset.id;
      if (!state.practicingIds.includes(id)) {
        state.practicingIds.push(id);
        saveState();
        renderAll();
        showToast('Added to Currently Practicing');
      }
    })
  );

  listEl.querySelectorAll('.rep-log-btn').forEach((btn) =>
    btn.addEventListener('click', () => openLogModal(btn.dataset.id))
  );
  listEl.querySelectorAll('.rep-edit-btn').forEach((btn) =>
    btn.addEventListener('click', () => openPieceModal(btn.dataset.id))
  );
}

function renderGoalsTab() {
  document.getElementById('dailyGoalInput').value = state.goals.dailyMinutes || 45;

  const goalsList = document.getElementById('pieceGoalsList');
  const pGoals = state.goals.pieceGoals || [];
  if (pGoals.length === 0) {
    goalsList.innerHTML = `<p class="stat-sub">No piece milestones yet. Add one above!</p>`;
  } else {
    goalsList.innerHTML = pGoals.map((g) => `
      <div class="card" style="padding:14px">
        <div class="card-header" style="margin-bottom:4px">
          <div>
            <strong>${escapeHtml(g.pieceTitle)}</strong>
            <div class="piece-meta">${escapeHtml(g.description)}${g.dueDate ? ` · By ${g.dueDate}` : ''}</div>
          </div>
          <button class="btn-secondary btn-sm toggle-goal-btn" data-id="${g.id}">
            ${g.completed ? '✅ Done' : 'Mark Done'}
          </button>
        </div>
      </div>
    `).join('');

    goalsList.querySelectorAll('.toggle-goal-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const g = state.goals.pieceGoals.find((x) => x.id === btn.dataset.id);
        if (g) {
          g.completed = !g.completed;
          saveState();
          renderGoalsTab();
        }
      });
    });
  }

  // History
  const histEl = document.getElementById('sessionHistoryList');
  if (state.sessions.length === 0) {
    histEl.innerHTML = `<div class="card empty-state">No practice sessions logged yet.</div>`;
  } else {
    const sorted = [...state.sessions].sort((a, b) => new Date(b.date) - new Date(a.date));
    histEl.innerHTML = sorted.slice(0, 50).map((s) => {
      const d = new Date(s.date).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
      const rangeParts = [];
      if (s.dateStarted) rangeParts.push(`Started: ${s.dateStarted}`);
      if (s.dateCompleted) rangeParts.push(`Performance Ready: ${s.dateCompleted}`);
      const rangeStr = rangeParts.length > 0 ? ` · ${rangeParts.join(' → ')}` : '';
      return `
        <div class="card" style="padding:14px">
          <div class="card-header" style="margin-bottom:4px">
            <div>
              <strong>${escapeHtml(s.pieceTitle)}</strong>
              <div class="piece-meta">${escapeHtml(s.composer)} · ${d} · ${s.durationMin} min${rangeStr}</div>
            </div>
          </div>
          ${s.notes ? `<p style="margin:8px 0 0;font-size:0.9rem;color:var(--text-muted)">${escapeHtml(s.notes)}</p>` : ''}
        </div>
      `;
    }).join('');
  }
}

// --- Modals ---

function openLogModal(preselectPieceId = null) {
  const pieces = getAllPieces();
  const sel = document.getElementById('logPieceSelect');
  sel.innerHTML = pieces
    .sort((a, b) => a.composer.localeCompare(b.composer) || a.title.localeCompare(b.title))
    .map((p) => `<option value="${p.id}">${escapeHtml(p.composer)} — ${escapeHtml(p.title)}</option>`)
    .join('');

  if (preselectPieceId) sel.value = preselectPieceId;
  document.getElementById('logDuration').value = 30;
  const rec = getPieceRecord(sel.value);
  const today = new Date().toISOString().slice(0, 10);
  document.getElementById('logDateStarted').value = rec.dateStarted || today;
  document.getElementById('logDateCompleted').value = rec.dateCompleted || '';
  document.getElementById('logNotes').value = '';
  document.getElementById('logModal').classList.remove('hidden');
}

function openPieceModal(pieceId) {
  const p = getAllPieces().find((x) => x.id === pieceId);
  if (!p) return;
  const rec = getPieceRecord(pieceId);
  document.getElementById('editPieceId').value = pieceId;
  document.getElementById('editPieceTitle').textContent = `${p.composer} — ${p.title}`;
  document.getElementById('editPieceStatus').value = rec.status;
  document.getElementById('editPieceStarted').value = rec.dateStarted || '';
  document.getElementById('editPieceCompleted').value = rec.dateCompleted || '';
  document.getElementById('editPieceNotes').value = rec.notes || '';
  document.getElementById('pieceModal').classList.remove('hidden');
}

function openAddPracticeModal() {
  const compSel = document.getElementById('addPracticeComposer');
  compSel.innerHTML = COMPOSERS.map((c) => `<option value="${c.short}">${c.short}</option>`).join('') +
    `<option value="Other">Other</option>`;
  compSel.value = 'Chopin';
  populateAddPracticePieces();
  document.getElementById('addPracticeModal').classList.remove('hidden');
}

function populateAddPracticePieces() {
  const composer = document.getElementById('addPracticeComposer').value;
  const pieceSel = document.getElementById('addPracticePiece');
  const pieces = getAllPieces()
    .filter((p) => (composer === 'Other' ? !COMPOSERS.some((c) => c.short === p.composer) : p.composer === composer))
    .sort(comparePiecesByOpNo);
  pieceSel.innerHTML = pieces.map((p) => `<option value="${p.id}">${escapeHtml(p.title)}</option>`).join('');
}

function openGoalModal() {
  const pieces = getAllPieces();
  const sel = document.getElementById('goalPieceSelect');
  sel.innerHTML = pieces
    .sort((a, b) => a.composer.localeCompare(b.composer) || a.title.localeCompare(b.title))
    .map((p) => `<option value="${p.id}">${escapeHtml(p.composer)} — ${escapeHtml(p.title)}</option>`)
    .join('');
  document.getElementById('goalDesc').value = '';
  document.getElementById('goalDueDate').value = '';
  document.getElementById('goalModal').classList.remove('hidden');
}

// --- Navigation & Events ---

function switchTab(tab) {
  currentTab = tab;
  document.querySelectorAll('.tab-panel').forEach((el) => el.classList.add('hidden'));
  document.getElementById(`tab-${tab}`).classList.remove('hidden');
  document.querySelectorAll('.nav-item').forEach((btn) =>
    btn.classList.toggle('active', btn.dataset.tab === tab)
  );
}

function populateComposerDropdowns() {
  const libSel = document.getElementById('libComposer');
  const genreSel = document.getElementById('libGenre');
  const customSel = document.getElementById('customComposer');

  for (const c of COMPOSERS) {
    libSel.insertAdjacentHTML('beforeend', `<option value="${c.short}">${c.short}</option>`);
    customSel.insertAdjacentHTML('beforeend', `<option value="${c.short}">${c.short} (${c.era})</option>`);
  }
  customSel.insertAdjacentHTML('beforeend', `<option value="Other">Other Composer</option>`);

  for (const g of GENRE_ORDER) {
    genreSel.insertAdjacentHTML('beforeend', `<option value="${g}">${g}</option>`);
  }
}

function buildProgressSummaryText() {
  const level = estimateLevel();
  const todayMin = getTodayMinutes();
  const dailyGoal = state.goals.dailyMinutes || 45;
  const active = getAllPieces().filter((p) => state.practicingIds.includes(p.id));

  const lines = [
    `🎹 PIANO PRACTICE SUMMARY (${new Date().toLocaleDateString()})`,
    `Estimated Level: ${level.label} (${level.gradeText}) — ${level.basis}`,
    `Daily Practice: ${todayMin} / ${dailyGoal} min today`,
    ``,
    `ACTIVE PIECES (${active.length}):`
  ];

  for (const p of active) {
    const rec = getPieceRecord(p.id);
    const tl = formatPieceTimeline(p);
    const dates = [rec.dateStarted ? `Started ${rec.dateStarted}` : '', rec.dateCompleted ? `Ready ${rec.dateCompleted}` : ''].filter(Boolean).join(', ');
    lines.push(`- ${p.composer}: ${p.title} [Grade ${p.grade}, ${rec.status}, ${tl.loggedHours}/~${tl.estHours} hrs${dates ? `, ${dates}` : ''}]${rec.notes ? ` — Notes: ${rec.notes}` : ''}`);
  }

  const recent = [...state.sessions].sort((a, b) => new Date(b.date) - new Date(a.date)).slice(0, 7);
  lines.push('', `RECENT SESSIONS (${recent.length}):`);
  for (const s of recent) {
    lines.push(`- ${new Date(s.date).toLocaleDateString()}: ${s.pieceTitle} (${s.durationMin} min)${s.notes ? ` — ${s.notes}` : ''}`);
  }

  return lines.join('\n');
}

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

// --- Init ---

async function init() {
  try {
    await loadBuiltinCatalog();
  } catch (err) {
    console.error(err);
    showToast('Error loading local catalog');
  }

  populateComposerDropdowns();

  // Tabs
  document.querySelectorAll('.nav-item').forEach((btn) =>
    btn.addEventListener('click', () => switchTab(btn.dataset.tab))
  );

  // Repertoire filter chips
  document.querySelectorAll('#repFilterChips .chip').forEach((chip) => {
    chip.addEventListener('click', () => {
      repStatusFilter = chip.dataset.repStatus;
      document.querySelectorAll('#repFilterChips .chip').forEach((c) =>
        c.classList.toggle('selected', c === chip)
      );
      renderRepertoireTab();
    });
  });

  // Theme toggle
  document.getElementById('themeToggleBtn').addEventListener('click', () => {
    state.darkMode = !state.darkMode;
    saveState();
    renderAll();
  });

  // Open Log Modal
  document.getElementById('quickLogBtn').addEventListener('click', () => openLogModal());

  // Save Session
  document.getElementById('saveLogBtn').addEventListener('click', () => {
    const pieceId = document.getElementById('logPieceSelect').value;
    const p = getAllPieces().find((x) => x.id === pieceId);
    if (!p) return;

    const durationMin = Number(document.getElementById('logDuration').value) || 30;
    const dateStarted = document.getElementById('logDateStarted').value || '';
    const dateCompleted = document.getElementById('logDateCompleted').value || '';
    const notes = document.getElementById('logNotes').value.trim();

    state.sessions.push({
      id: `sess-${Date.now()}`,
      pieceId: p.id,
      pieceTitle: p.title,
      composer: p.composer,
      date: new Date().toISOString(),
      durationMin,
      dateStarted,
      dateCompleted,
      notes
    });

    // Save started/completed dates without auto-adding to Currently Practicing
    const prev = getPieceRecord(p.id);
    state.userPieces[p.id] = {
      ...prev,
      dateStarted: dateStarted || prev.dateStarted || '',
      dateCompleted: dateCompleted || prev.dateCompleted || '',
      status: dateCompleted ? 'mastered' : prev.status,
      updatedAt: new Date().toISOString()
    };

    saveState();
    document.getElementById('logModal').classList.add('hidden');
    renderAll();
    showToast('Practice session logged!');
  });

  // Save Piece Details
  document.getElementById('savePieceBtn').addEventListener('click', () => {
    const id = document.getElementById('editPieceId').value;
    const prev = getPieceRecord(id);
    state.userPieces[id] = {
      ...prev,
      status: document.getElementById('editPieceStatus').value,
      dateStarted: document.getElementById('editPieceStarted').value || '',
      dateCompleted: document.getElementById('editPieceCompleted').value || '',
      notes: document.getElementById('editPieceNotes').value.trim(),
      updatedAt: new Date().toISOString()
    };
    saveState();
    document.getElementById('pieceModal').classList.add('hidden');
    renderAll();
    showToast('Piece updated');
  });

  // Library Filters
  ['libSearch', 'libComposer', 'libGenre', 'libStatus', 'libGrade'].forEach((id) => {
    document.getElementById(id).addEventListener('input', renderLibraryTab);
    document.getElementById(id).addEventListener('change', renderLibraryTab);
  });

  // Library Expand All / Collapse All
  document.getElementById('libExpandAllBtn').addEventListener('click', () => {
    collapsedGenres.clear();
    const composerFilter = document.getElementById('libComposer').value;
    for (const p of getAllPieces()) {
      if (p.opusGroup && (composerFilter === 'all' || p.composer === composerFilter)) {
        const g = p.genre || inferGenre(p.title);
        expandedOpusGroups.add(`${p.composer}::${g}::${p.opusGroup}`);
      }
    }
    renderLibraryTab();
  });

  document.getElementById('libCollapseAllBtn').addEventListener('click', () => {
    expandedOpusGroups.clear();
    for (const g of GENRE_ORDER) collapsedGenres.add(g);
    renderLibraryTab();
  });

  // Repertoire Expand All / Collapse All
  document.getElementById('repExpandAllBtn').addEventListener('click', () => {
    collapsedRepGroups.clear();
    renderRepertoireTab();
  });

  document.getElementById('repCollapseAllBtn').addEventListener('click', () => {
    ['learning', 'polishing', 'mastered'].forEach((k) => collapsedRepGroups.add(k));
    renderRepertoireTab();
  });

  // Add Custom Piece
  document.getElementById('openCustomPieceBtn').addEventListener('click', () => {
    document.getElementById('customTitle').value = '';
    document.getElementById('customModal').classList.remove('hidden');
  });

  document.getElementById('saveCustomBtn').addEventListener('click', () => {
    const title = document.getElementById('customTitle').value.trim();
    if (!title) return showToast('Please enter a piece title');
    const composer = document.getElementById('customComposer').value;
    const compObj = COMPOSERS.find((c) => c.short === composer);
    const grade = Number(document.getElementById('customGrade').value) || 5;

    const newPiece = {
      id: `custom-${Date.now()}`,
      composer,
      era: compObj ? compObj.era : 'Custom',
      title,
      grade
    };
    state.customPieces.push(newPiece);
    state.userPieces[newPiece.id] = { status: 'none', dateStarted: '', dateCompleted: '', notes: '' };
    saveState();
    document.getElementById('customModal').classList.add('hidden');
    renderAll();
    showToast('Custom piece added to Library!');
  });

  // Manually Add Piece to Currently Practicing
  document.getElementById('addPracticePieceBtn').addEventListener('click', openAddPracticeModal);
  document.getElementById('addPracticeComposer').addEventListener('change', populateAddPracticePieces);
  document.getElementById('saveAddPracticeBtn').addEventListener('click', () => {
    const pieceId = document.getElementById('addPracticePiece').value;
    const status = document.getElementById('addPracticeStatus').value;
    if (!pieceId) return;
    if (!state.practicingIds.includes(pieceId)) {
      state.practicingIds.push(pieceId);
    }
    const prev = getPieceRecord(pieceId);
    state.userPieces[pieceId] = { ...prev, status, updatedAt: new Date().toISOString() };
    saveState();
    document.getElementById('addPracticeModal').classList.add('hidden');
    renderAll();
    showToast('Added to Currently Practicing');
  });

  // Goals
  document.getElementById('saveDailyGoalBtn').addEventListener('click', () => {
    state.goals.dailyMinutes = Number(document.getElementById('dailyGoalInput').value) || 45;
    saveState();
    renderAll();
    showToast('Daily goal saved');
  });

  document.getElementById('openGoalModalBtn').addEventListener('click', openGoalModal);
  document.getElementById('saveGoalBtn').addEventListener('click', () => {
    const pieceId = document.getElementById('goalPieceSelect').value;
    const p = getAllPieces().find((x) => x.id === pieceId);
    const desc = document.getElementById('goalDesc').value.trim();
    if (!p || !desc) return showToast('Enter a milestone description');

    state.goals.pieceGoals.push({
      id: `goal-${Date.now()}`,
      pieceId: p.id,
      pieceTitle: `${p.composer}: ${p.title}`,
      description: desc,
      dueDate: document.getElementById('goalDueDate').value || '',
      completed: false
    });
    saveState();
    document.getElementById('goalModal').classList.add('hidden');
    renderGoalsTab();
    showToast('Milestone added');
  });

  // Copy Summary for AI Coach
  document.getElementById('copySummaryBtn').addEventListener('click', async () => {
    const text = buildProgressSummaryText();
    try {
      await navigator.clipboard.writeText(text);
      showToast('Progress summary copied! Paste it in chat.');
    } catch {
      alert(text);
    }
  });

  // Export / Import JSON Backup
  document.getElementById('exportBackupBtn').addEventListener('click', () => {
    const blob = new Blob([JSON.stringify(state, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `clavier-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  });

  document.getElementById('importBackupInput').addEventListener('change', (e) => {
    const file = e.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(reader.result);
        state = { ...structuredClone(DEFAULT_STATE), ...parsed };
        saveState();
        renderAll();
        showToast('Backup restored!');
      } catch {
        showToast('Invalid backup file');
      }
    };
    reader.readAsText(file);
  });

  // Modal Close Buttons
  document.querySelectorAll('[data-close-modal]').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.getElementById(btn.dataset.closeModal).classList.add('hidden');
    });
  });

  // Back to Top Floating Button
  const backToTopBtn = document.getElementById('backToTopBtn');
  const toggleBackToTop = () => {
    backToTopBtn.classList.toggle('hidden', window.scrollY < 200);
  };
  window.addEventListener('scroll', toggleBackToTop, { passive: true });
  backToTopBtn.addEventListener('click', () => {
    window.scrollTo({ top: 0, behavior: 'smooth' });
  });
  toggleBackToTop();

  // Register Service Worker for offline iOS PWA
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  }

  renderAll();
}

init();
