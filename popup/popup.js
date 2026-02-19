/**
 * Synergy Download Manager — Popup Script
 */

// ---------------------------------------------------------------------------
// Element refs
// ---------------------------------------------------------------------------
const $ = (id) => document.getElementById(id);

const protocolEl   = $('protocol');
const hostEl       = $('host');
const portEl       = $('port');
const usernameEl   = $('username');
const passwordEl   = $('password');
const destEl       = $('defaultDestination');
const autoMagnetEl = $('autoCaptureMagnets');
const btnSave        = $('btnSave');
const btnTest        = $('btnTest');
const btnClear       = $('btnClear');
const btnRefresh     = $('btnRefresh');
const statusDot      = $('statusDot');
const statusText     = $('statusText');
const taskListEl     = $('taskList');
const hideFinishedEl = $('hideFinished');
const hidePausedEl   = $('hidePaused');

// ---------------------------------------------------------------------------
// Settings
// ---------------------------------------------------------------------------

const DEFAULTS = {
  protocol: 'https',
  host: 'localhost',
  port: 5001,
  username: '',
  password: '',
  autoCaptureMagnets: true,
  defaultDestination: '',
};

async function loadSettings() {
  const s = await browser.storage.sync.get(DEFAULTS);
  protocolEl.value     = s.protocol;
  hostEl.value         = s.host;
  portEl.value         = s.port;
  usernameEl.value     = s.username;
  passwordEl.value     = s.password;
  destEl.value         = s.defaultDestination;
  autoMagnetEl.checked = s.autoCaptureMagnets;
}

async function loadFilterState() {
  const s = await browser.storage.local.get({ hideFinished: false, hidePaused: false });
  hideFinishedEl.checked = s.hideFinished;
  hidePausedEl.checked   = s.hidePaused;
}

function saveFilterState() {
  browser.storage.local.set({
    hideFinished: hideFinishedEl.checked,
    hidePaused:   hidePausedEl.checked,
  });
}

async function saveSettings() {
  const settings = {
    protocol:           protocolEl.value,
    host:               hostEl.value.trim() || 'localhost',
    port:               parseInt(portEl.value, 10) || 5001,
    username:           usernameEl.value.trim(),
    password:           passwordEl.value,
    autoCaptureMagnets: autoMagnetEl.checked,
    defaultDestination: destEl.value.trim(),
  };
  await browser.storage.sync.set(settings);
  await browser.runtime.sendMessage({ action: 'settingsUpdated' });
  showSavedFeedback();
}

function showSavedFeedback() {
  const orig = btnSave.textContent;
  btnSave.textContent = 'Saved!';
  btnSave.disabled = true;
  setTimeout(() => {
    btnSave.textContent = orig;
    btnSave.disabled = false;
  }, 1500);
}

// ---------------------------------------------------------------------------
// Connection status
// ---------------------------------------------------------------------------

// Tailwind classes for each dot state (full strings so scanner picks them up)
const DOT_BASE  = 'w-2 h-2 rounded-full shrink-0';
const DOT_STATE = {
  connected: 'dot-connected',
  error:     'dot-error',
  checking:  'dot-checking',
};

function setStatus(state, message) {
  statusDot.className = `${DOT_BASE} ${DOT_STATE[state] ?? 'bg-synergy-muted'}`;
  statusText.textContent = message;
}

async function testConnection() {
  setStatus('checking', 'Connecting…');
  btnTest.disabled = true;
  try {
    const result = await browser.runtime.sendMessage({ action: 'testConnection' });
    if (result.success) {
      const v = result.info?.authVersion ?? '?';
      setStatus('connected', `Connected (auth v${v})`);
      startAutoRefresh();
    } else {
      setStatus('error', result.error || 'Connection failed');
      stopAutoRefresh();
    }
  } catch (err) {
    setStatus('error', err.message || 'Extension error');
    stopAutoRefresh();
  } finally {
    btnTest.disabled = false;
  }
}

// ---------------------------------------------------------------------------
// Task list
// ---------------------------------------------------------------------------

function badgeClass(status) {
  const map = {
    downloading: 'badge-downloading',
    seeding:     'badge-finished',
    finished:    'badge-finished',
    paused:      'badge-paused',
    stopped:     'badge-paused',
    error:       'badge-error',
    waiting:     'badge-waiting',
  };
  return map[status?.toLowerCase()] ?? 'badge-waiting';
}

function formatSpeed(bps) {
  if (bps >= 1024 * 1024) return `${(bps / (1024 * 1024)).toFixed(1)} MB/s`;
  if (bps >= 1024)        return `${(bps / 1024).toFixed(1)} KB/s`;
  if (bps > 0)            return `${bps} B/s`;
  return null;
}

function calcProgress(task) {
  // Finished/seeding tasks are always 100 %
  const s = task.status?.toLowerCase();
  if (s === 'finished' || s === 'seeding') return 100;

  const total      = task.size ?? 0;
  const downloaded = task.additional?.transfer?.size_downloaded ?? 0;
  if (total === 0) return 0;
  return Math.min(100, Math.round((downloaded / total) * 100));
}

function escHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

let cachedTasks     = [];
let refreshInterval = null;

function startAutoRefresh() {
  stopAutoRefresh();
  refreshInterval = setInterval(refreshTasks, 3000);
}

function stopAutoRefresh() {
  if (refreshInterval !== null) {
    clearInterval(refreshInterval);
    refreshInterval = null;
  }
}

window.addEventListener('unload', stopAutoRefresh);

function renderTasks(tasks) {
  if (tasks) cachedTasks = tasks;

  const FINISHED_STATUSES = new Set(['finished', 'seeding']);
  const PAUSED_STATUSES   = new Set(['paused', 'stopped']);

  const visible = cachedTasks.filter(task => {
    const s = task.status?.toLowerCase();
    if (hideFinishedEl.checked && FINISHED_STATUSES.has(s)) return false;
    if (hidePausedEl.checked   && PAUSED_STATUSES.has(s))   return false;
    return true;
  });

  if (visible.length === 0) {
    taskListEl.innerHTML = '<p class="text-synergy-muted text-xs text-center py-2">No tasks yet.</p>';
    return;
  }

  taskListEl.innerHTML = visible.slice(0, 10).map((task) => {
    const badge  = badgeClass(task.status);
    const pct    = calcProgress(task);
    const name   = task.title || task.id || 'Unknown';
    const isDone = badge === 'badge-finished';
    const s      = task.status?.toLowerCase();

    const dl = formatSpeed(task.additional?.transfer?.speed_download ?? 0);
    const ul = formatSpeed(task.additional?.transfer?.speed_upload   ?? 0);
    const speedRow = (dl || ul) ? `
        <div class="flex gap-3 text-[10px] text-synergy-muted">
          ${dl ? `<span>↓ ${dl}</span>` : ''}
          ${ul ? `<span>↑ ${ul}</span>` : ''}
        </div>` : '';

    const ICON_PAUSE  = `<svg width="10" height="10" viewBox="0 0 10 10" fill="currentColor"><rect x="1" y="1" width="3" height="8" rx="0.5"/><rect x="6" y="1" width="3" height="8" rx="0.5"/></svg>`;
    const ICON_RESUME = `<svg width="10" height="10" viewBox="0 0 10 10" fill="currentColor"><polygon points="2,1 9,5 2,9"/></svg>`;

    const canPause  = s === 'downloading' || s === 'waiting';
    const canResume = s === 'paused'      || s === 'stopped';
    const actionBtn = canPause
      ? `<button class="syn-icon-btn" title="Pause" data-action="pauseTask" data-task-id="${escHtml(task.id)}">${ICON_PAUSE}</button>`
      : canResume
      ? `<button class="syn-icon-btn" title="Resume" data-action="resumeTask" data-task-id="${escHtml(task.id)}">${ICON_RESUME}</button>`
      : '';

    return `
      <div class="bg-synergy-bg border border-synergy-border rounded p-1.5 flex flex-col gap-1">
        <div class="text-xs truncate" title="${escHtml(name)}">${escHtml(name)}</div>
        <div class="flex items-center gap-2">
          <span class="${badge}">${escHtml(task.status ?? 'unknown')}</span>
          <div class="flex-1 h-1 bg-synergy-border rounded-full overflow-hidden">
            <div class="${isDone ? 'bar-done' : 'bg-synergy-accent'} h-full rounded-full transition-[width]"
                 style="width:${pct}%"></div>
          </div>
          <span class="text-[10px] text-synergy-muted whitespace-nowrap">${pct}%</span>
          ${actionBtn}
        </div>${speedRow}
      </div>`;
  }).join('');
}

async function refreshTasks() {
  btnRefresh.disabled = true;
  try {
    const result = await browser.runtime.sendMessage({ action: 'listTasks' });
    if (result.success) {
      renderTasks(result.data?.tasks ?? []);
    } else {
      const code = result.error?.code ?? 'unknown';
      taskListEl.innerHTML =
        `<p class="text-synergy-error text-xs text-center py-2">Error: ${escHtml(String(code))}</p>`;
    }
  } catch {
    taskListEl.innerHTML =
      '<p class="text-synergy-muted text-xs text-center py-2">Could not reach background.</p>';
  } finally {
    btnRefresh.disabled = false;
  }
}

// ---------------------------------------------------------------------------
// Task action delegation (pause / resume)
// ---------------------------------------------------------------------------

taskListEl.addEventListener('click', async (e) => {
  const btn = e.target.closest('[data-action]');
  if (!btn) return;
  const { action, taskId } = btn.dataset;
  btn.disabled = true;
  try {
    await browser.runtime.sendMessage({ action, id: taskId });
    await refreshTasks();
  } finally {
    // btn may already be replaced by refreshTasks re-render; safe to ignore
    btn.disabled = false;
  }
});

// ---------------------------------------------------------------------------
// Wire up
// ---------------------------------------------------------------------------

btnSave.addEventListener('click', saveSettings);
btnTest.addEventListener('click', testConnection);
btnRefresh.addEventListener('click', refreshTasks);
btnClear.addEventListener('click', async () => {
  btnClear.disabled = true;
  try {
    const result = await browser.runtime.sendMessage({ action: 'clearCompleted' });
    if (result.success) await refreshTasks();
  } finally {
    btnClear.disabled = false;
  }
});
autoMagnetEl.addEventListener('change', saveSettings);
hideFinishedEl.addEventListener('change', () => { renderTasks(); saveFilterState(); });
hidePausedEl.addEventListener('change',   () => { renderTasks(); saveFilterState(); });

// ---------------------------------------------------------------------------
// Init — auto-connect and refresh when popup opens
// ---------------------------------------------------------------------------

/**
 * Send a message to the background script, retrying a few times to handle
 * the MV3 event-page wakeup delay. Without retries, the very first click
 * after the background is suspended throws immediately and the popup shows
 * an error, forcing a second click.
 */
async function sendWithRetry(action, retries = 3, delayMs = 100) {
  for (let i = 0; i < retries; i++) {
    try {
      return await browser.runtime.sendMessage({ action });
    } catch {
      if (i < retries - 1) await new Promise(r => setTimeout(r, delayMs));
    }
  }
  throw new Error('Background unavailable');
}

(async function init() {
  const overlay = document.getElementById('loadingOverlay');
  try {
    // Load all persisted state before touching the UI
    await Promise.all([loadSettings(), loadFilterState()]);

    // Don't attempt any connection if credentials aren't set
    if (!usernameEl.value.trim() || !passwordEl.value) {
      setStatus('error', 'Set credentials to connect');
      taskListEl.innerHTML =
        '<p class="text-synergy-muted text-xs text-center py-2">No tasks yet.</p>';
      return;
    }

    // Ask background if it already has a live session (instant memory check).
    // Uses retry so a suspended event page has time to wake up.
    try {
      const status = await sendWithRetry('getStatus');
      if (status.connected) {
        setStatus('connected', 'Connected');
        refreshTasks();
        startAutoRefresh();
        return;
      }
    } catch {
      // Background not ready after retries — fall through to full login
    }

    setStatus('checking', 'Connecting…');
    try {
      const result = await sendWithRetry('testConnection');
      if (result.success) {
        const v = result.info?.authVersion ?? '?';
        setStatus('connected', `Connected (auth v${v})`);
        refreshTasks();
        startAutoRefresh();
      } else {
        setStatus('error', result.error || 'Not connected');
        taskListEl.innerHTML =
          '<p class="text-synergy-muted text-xs text-center py-2">No tasks yet.</p>';
      }
    } catch {
      setStatus('error', 'Background unavailable');
      taskListEl.innerHTML =
        '<p class="text-synergy-muted text-xs text-center py-2">No tasks yet.</p>';
    }
  } finally {
    overlay.style.display = 'none';
  }
})();
