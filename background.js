/**
 * Synergy Download Manager — Background Script
 *
 * Handles context menus, session management (Synology-compatible API),
 * and task creation. Acts as the single point of communication with
 * the local Synergy Download Manager HTTP API.
 */

// ---------------------------------------------------------------------------
// State — kept in memory AND mirrored to storage.session so it survives
// a background script restart (e.g. extension reload during development).
// storage.session is cleared automatically when the browser closes.
// ---------------------------------------------------------------------------
let cachedSid      = null;
let cachedApiPaths = null;

// Restore persisted state on startup.
// Stored as a Promise so every entry point (alarms, messages, context menus)
// can await it before touching cachedSid / cachedApiPaths, preventing a race
// between the async read and the first incoming event that wakes the script.
const stateReady = browser.storage.session
  .get({ sid: null, apiPaths: null })
  .then(({ sid, apiPaths }) => {
    if (sid)      cachedSid      = sid;
    if (apiPaths) cachedApiPaths = apiPaths;
  });

// ---------------------------------------------------------------------------
// Default settings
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

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

async function getSettings() {
  const stored = await browser.storage.sync.get(DEFAULTS);
  return { ...DEFAULTS, ...stored };
}

function buildBaseUrl(protocol, host, port) {
  return `${protocol}://${host}:${port}/webapi`;
}

// ---------------------------------------------------------------------------
// API discovery (SYNO.API.Info)
// ---------------------------------------------------------------------------

/**
 * Query the NAS's own API info endpoint to discover the correct path and
 * version for SYNO.API.Auth and SYNO.DownloadStation.Task.
 *
 * This is the officially documented first step in Synology API usage and
 * handles differences between DSM 6, DSM 7, and future firmware versions.
 * Falls back to well-known defaults if discovery fails.
 */
async function discoverApiPaths(protocol, host, port) {
  if (cachedApiPaths) return cachedApiPaths;

  const fallback = {
    authPath:    'auth.cgi',
    authVersion: 3,
    taskPath:    'DownloadStation/task.cgi',
    taskVersion: 3,
  };

  try {
    const query = encodeURIComponent('SYNO.API.Auth,SYNO.DownloadStation.Task');
    const url = `${protocol}://${host}:${port}/webapi/query.cgi` +
      `?api=SYNO.API.Info&version=1&method=query&query=${query}`;

    const resp = await fetch(url);
    if (!resp.ok) return fallback;
    const json = await resp.json();
    if (!json.success) return fallback;

    const authInfo = json.data['SYNO.API.Auth'];
    const taskInfo = json.data['SYNO.DownloadStation.Task'];

    cachedApiPaths = {
      authPath:    authInfo?.path        ?? fallback.authPath,
      authVersion: Math.max(3, authInfo?.maxVersion ?? fallback.authVersion),
      taskPath:    taskInfo?.path        ?? fallback.taskPath,
      taskVersion: taskInfo?.maxVersion  ?? fallback.taskVersion,
    };
    browser.storage.session.set({ apiPaths: cachedApiPaths });
    return cachedApiPaths;
  } catch {
    return fallback;
  }
}

// ---------------------------------------------------------------------------
// Session / Auth
// ---------------------------------------------------------------------------

/**
 * Log in and return the session ID.
 * Throws on failure with a message that includes the API error code.
 */
async function login(settings) {
  const { protocol, host, port, username, password } = settings;
  if (!username || !password) {
    throw new Error('Credentials not configured');
  }
  const apis = await discoverApiPaths(protocol, host, port);
  const base = buildBaseUrl(protocol, host, port);

  const url = `${base}/${apis.authPath}` +
    `?api=SYNO.API.Auth&version=${apis.authVersion}&method=login` +
    `&account=${encodeURIComponent(username)}` +
    `&passwd=${encodeURIComponent(password)}` +
    `&session=DownloadStation&format=sid`;

  const resp = await fetch(url);
  if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
  const json = await resp.json();
  if (!json.success) {
    throw new Error(`Login failed (code ${json.error?.code ?? 'unknown'})`);
  }
  return json.data.sid;
}

/**
 * Get a valid session ID, logging in if necessary.
 */
async function getSession(settings) {
  if (cachedSid) return cachedSid;
  cachedSid = await login(settings);
  browser.storage.session.set({ sid: cachedSid });
  return cachedSid;
}

/** Clear cached session ID (keeps API path cache — same NAS). */
function clearSession() {
  cachedSid = null;
  browser.storage.session.remove('sid');
}

/** Clear everything (call when host/port/protocol changes). */
function clearAll() {
  cachedSid      = null;
  cachedApiPaths = null;
  browser.storage.session.remove(['sid', 'apiPaths']);
  // Badge is intentionally NOT cleared here — active downloads may still be
  // running on the NAS. Only updateBadge() clears it when count reaches 0.
}

// ---------------------------------------------------------------------------
// Badge
// ---------------------------------------------------------------------------

function updateBadge(tasks) {
  const count = tasks.filter(
    t => t.status?.toLowerCase() === 'downloading'
  ).length;

  browser.action.setBadgeText({ text: count > 0 ? String(count) : '' });
  if (count > 0) {
    browser.action.setBadgeBackgroundColor({ color: '#ef4444' });
  }
}

/** Session-expired error codes (Synology convention). */
const SESSION_ERROR_CODES = new Set([105, 106, 107]);

/**
 * Execute an API call, re-authenticating once if the session has expired.
 * `apiFn` receives `(settings, sid, apis)` and must return the parsed JSON body.
 */
async function withSession(apiFn) {
  await stateReady;
  const settings = await getSettings();
  const apis = await discoverApiPaths(settings.protocol, settings.host, settings.port);
  let sid = await getSession(settings);
  let result = await apiFn(settings, sid, apis);

  if (!result.success && SESSION_ERROR_CODES.has(result.error?.code)) {
    clearSession();
    sid = await getSession(settings);
    result = await apiFn(settings, sid, apis);
  }

  return result;
}

// ---------------------------------------------------------------------------
// API calls
// ---------------------------------------------------------------------------

async function apiAddTask(url) {
  return withSession(async (settings, sid, apis) => {
    const base = buildBaseUrl(settings.protocol, settings.host, settings.port);
    const endpoint = `${base}/${apis.taskPath}`;

    const body = new URLSearchParams({
      api:     'SYNO.DownloadStation.Task',
      version: String(apis.taskVersion),
      method:  'create',
      uri:     url,
      _sid:    sid,
    });
    if (settings.defaultDestination) {
      body.set('destination', settings.defaultDestination);
    }

    const resp = await fetch(endpoint, { method: 'POST', body });
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    return resp.json();
  });
}

async function apiDeleteTasks(ids) {
  return withSession(async (settings, sid, apis) => {
    const base = buildBaseUrl(settings.protocol, settings.host, settings.port);
    const endpoint = `${base}/${apis.taskPath}`;

    const body = new URLSearchParams({
      api:            'SYNO.DownloadStation.Task',
      version:        String(apis.taskVersion),
      method:         'delete',
      id:             ids.join(','),
      force_complete: 'false',
      _sid:           sid,
    });
    const resp = await fetch(endpoint, { method: 'POST', body });
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    return resp.json();
  });
}

async function apiPauseTask(id) {
  return withSession(async (settings, sid, apis) => {
    const base = buildBaseUrl(settings.protocol, settings.host, settings.port);
    const body = new URLSearchParams({
      api:     'SYNO.DownloadStation.Task',
      version: String(apis.taskVersion),
      method:  'pause',
      id,
      _sid:    sid,
    });
    const resp = await fetch(`${base}/${apis.taskPath}`, { method: 'POST', body });
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    return resp.json();
  });
}

async function apiResumeTask(id) {
  return withSession(async (settings, sid, apis) => {
    const base = buildBaseUrl(settings.protocol, settings.host, settings.port);
    const body = new URLSearchParams({
      api:     'SYNO.DownloadStation.Task',
      version: String(apis.taskVersion),
      method:  'resume',
      id,
      _sid:    sid,
    });
    const resp = await fetch(`${base}/${apis.taskPath}`, { method: 'POST', body });
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    return resp.json();
  });
}

async function apiListTasks() {
  return withSession(async (settings, sid, apis) => {
    const base = buildBaseUrl(settings.protocol, settings.host, settings.port);
    const url = `${base}/${apis.taskPath}` +
      `?api=SYNO.DownloadStation.Task&version=${apis.taskVersion}&method=list` +
      `&additional=detail,transfer&_sid=${encodeURIComponent(sid)}`;

    const resp = await fetch(url);
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    return resp.json();
  });
}

async function apiTestConnection() {
  await stateReady;
  const settings = await getSettings();
  clearAll(); // force fresh discovery + login
  try {
    const apis = await discoverApiPaths(settings.protocol, settings.host, settings.port);
    await getSession(settings);
    return {
      success: true,
      info: {
        authVersion: apis.authVersion,
        taskVersion: apis.taskVersion,
        authPath:    apis.authPath,
      },
    };
  } catch (err) {
    return { success: false, error: err.message };
  }
}

// ---------------------------------------------------------------------------
// Download task helper
// ---------------------------------------------------------------------------

async function addDownloadTask(url) {
  try {
    const result = await apiAddTask(url);
    if (result.success) {
      browser.notifications.create({
        type:    'basic',
        iconUrl: 'icons/icon-48.png',
        title:   'Download Station',
        message: 'Download added successfully',
      });
      // Refresh badge immediately after adding
      apiListTasks().then(r => {
        if (r.success) updateBadge(r.data?.tasks ?? []);
      }).catch(() => {});
    } else {
      const code = result.error?.code ?? 'unknown';
      browser.notifications.create({
        type:    'basic',
        iconUrl: 'icons/icon-48.png',
        title:   'Download Station — Failed',
        message: `API error code: ${code}`,
      });
    }
    return result;
  } catch (err) {
    browser.notifications.create({
      type:    'basic',
      iconUrl: 'icons/icon-48.png',
      title:   'Download Station — Error',
      message: err.message,
    });
    return { success: false, error: err.message };
  }
}

// ---------------------------------------------------------------------------
// Keepalive worker
// ---------------------------------------------------------------------------

/**
 * Create a repeating alarm that pings the NAS every 4 minutes.
 * Synology sessions expire after ~5 minutes of inactivity; this keeps
 * the cached SID valid so the popup shows "Connected" instantly on open.
 */
function setupKeepalive() {
  browser.alarms.create('synergy-keepalive', { periodInMinutes: 3 });
}

browser.alarms.onAlarm.addListener(async (alarm) => {
  if (alarm.name !== 'synergy-keepalive') return;
  await stateReady;
  if (!cachedSid) return; // No active session — nothing to keep alive

  try {
    const result = await apiListTasks();
    if (result.success) {
      updateBadge(result.data?.tasks ?? []);
    } else if (SESSION_ERROR_CODES.has(result.error?.code)) {
      clearSession();
      // Badge preserved — session will be re-established on next wake
    }
  } catch {
    clearSession();
    // Badge preserved — transient network error, downloads still running
  }
});

// ---------------------------------------------------------------------------
// Context menus
// ---------------------------------------------------------------------------

function setupContextMenus() {
  browser.contextMenus.removeAll(() => {
    browser.contextMenus.create({
      id:       'synergy-download',
      title:    'Download with Download Station',
      contexts: ['link'],
      icons:    { '16': 'icons/icon-16.png' },
    });
  });
}

browser.contextMenus.onClicked.addListener((info) => {
  if (info.linkUrl) addDownloadTask(info.linkUrl);
});

// ---------------------------------------------------------------------------
// Message handler (content.js + popup.js)
// ---------------------------------------------------------------------------

browser.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  switch (message.action) {
    case 'magnetClicked':
      addDownloadTask(message.url).then(sendResponse);
      return true;

    case 'addTask':
      addDownloadTask(message.url).then(sendResponse);
      return true;

    case 'listTasks':
      apiListTasks().then(sendResponse);
      return true;

    case 'testConnection':
      apiTestConnection().then(sendResponse);
      return true;

    case 'pauseTask':
      apiPauseTask(message.id).then(sendResponse);
      return true;

    case 'resumeTask':
      apiResumeTask(message.id).then(sendResponse);
      return true;

    case 'clearCompleted':
      apiListTasks()
        .then(r => {
          if (!r.success) return { success: false, error: r.error };
          const ids = (r.data?.tasks ?? [])
            .filter(t => ['finished', 'seeding'].includes(t.status?.toLowerCase()))
            .map(t => t.id);
          if (ids.length === 0) return { success: true, removed: 0 };
          return apiDeleteTasks(ids).then(d => ({ ...d, removed: ids.length }));
        })
        .then(sendResponse);
      return true;

    case 'getStatus':
      // Wait for cachedSid to be restored from storage.session before replying
      stateReady.then(() => {
        sendResponse({ connected: cachedSid !== null });
      });
      return true; // keep message channel open for async response

    case 'settingsUpdated':
      clearAll(); // host/port/protocol may have changed
      sendResponse({ ok: true });
      break;

    default:
      break;
  }
});

// ---------------------------------------------------------------------------
// Extension install / startup
// ---------------------------------------------------------------------------

browser.runtime.onInstalled.addListener(() => {
  setupContextMenus();
  setupKeepalive();
});

browser.runtime.onStartup?.addListener(() => {
  setupContextMenus();
  setupKeepalive();
});
