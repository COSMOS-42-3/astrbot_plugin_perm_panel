'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.resolve(__dirname, '..');
const APP_JS_PATH = path.join(ROOT, 'views', 'permissions', 'app.js');
const HTML_PATH = path.join(ROOT, 'views', 'permissions', 'index.html');

const appSource = fs.readFileSync(APP_JS_PATH, 'utf8');
const htmlSource = fs.readFileSync(HTML_PATH, 'utf8');

// 1. Sandbox safety check: must never call native blocking dialogs inside AstrBot iframe
assert.equal(
  /\bwindow\.(confirm|alert|prompt)\s*\(/.test(appSource),
  false,
  'app.js must not call window.confirm/alert/prompt (blocked in sandboxed iframes)'
);
assert.equal(
  htmlSource.includes('id="confirm-modal"'),
  true,
  'index.html must include custom confirm-modal markup'
);

// Lightweight DOM stub to test app.js end-to-end without browser dependencies
class FakeElement {
  constructor(id) {
    this.id = id;
    this.innerHTML = '';
    this.textContent = '';
    this.value = '';
    this.hidden = false;
    this.disabled = false;
    this.className = '';
    this.dataset = {};
    this._listeners = new Map();
    this._classes = new Set();
    this._children = [];
    this.classList = {
      add: (cls) => this._classes.add(cls),
      remove: (cls) => this._classes.delete(cls),
      toggle: (cls, force) => {
        if (force) this._classes.add(cls);
        else this._classes.delete(cls);
      },
      contains: (cls) => this._classes.has(cls),
    };
  }

  addEventListener(type, fn) {
    if (!this._listeners.has(type)) this._listeners.set(type, []);
    this._listeners.get(type).push(fn);
  }

  removeEventListener(type, fn) {
    const list = this._listeners.get(type) || [];
    this._listeners.set(
      type,
      list.filter((item) => item !== fn)
    );
  }

  dispatch(type, event = {}) {
    const list = [...(this._listeners.get(type) || [])];
    for (const fn of list) fn(event);
  }

  querySelectorAll() {
    return this._children;
  }
}

function createHarness(bridge, { useViewGlobal = true, search = '' } = {}) {
  const ids = [
    'stats',
    'search',
    'plugin-filter',
    'perm-filter',
    'refresh',
    'plugin-count',
    'plugin-cards',
    'command-count',
    'batch-feedback',
    'command-rows',
    'empty',
    'toast',
    'confirm-modal',
    'confirm-message',
    'confirm-ok',
    'confirm-cancel',
  ];
  const elements = new Map(ids.map((id) => [id, new FakeElement(id)]));
  elements.get('confirm-modal').hidden = true;
  elements.get('batch-feedback').hidden = true;
  elements.get('empty').hidden = true;

  const docListeners = new Map();
  const document = {
    documentElement: { dataset: {} },
    getElementById: (id) => elements.get(id) || null,
    addEventListener: (type, fn) => {
      if (!docListeners.has(type)) docListeners.set(type, []);
      docListeners.get(type).push(fn);
    },
    removeEventListener: (type, fn) => {
      const list = docListeners.get(type) || [];
      docListeners.set(
        type,
        list.filter((item) => item !== fn)
      );
    },
    dispatch: (type, event = {}) => {
      for (const fn of [...(docListeners.get(type) || [])]) fn(event);
    },
  };

  const windowObj = {
    document,
    location: { search },
  };
  if (bridge) {
    if (useViewGlobal) windowObj.AstrBotPluginView = bridge;
    else windowObj.AstrBotPluginPage = bridge;
  }

  const scheduledTimers = [];
  const trackedSetTimeout = (fn, ms) => {
    const id = setTimeout(fn, ms);
    if (id && typeof id.unref === 'function') id.unref();
    scheduledTimers.push(id);
    return id;
  };

  const context = vm.createContext({
    window: windowObj,
    document,
    location: windowObj.location,
    URLSearchParams,
    setTimeout: trackedSetTimeout,
    clearTimeout,
    Date,
    Promise,
    Set,
    Array,
    Number,
    String,
    Boolean,
    Error,
    console,
  });

  vm.runInContext(appSource, context, { filename: APP_JS_PATH });
  return { elements, document, windowObj };
}

function flush() {
  return new Promise((resolve) => setTimeout(resolve, 20));
}

async function run() {
  const fixtureOverview = () => ({
    success: true,
    summary: { plugins: 2, commands: 4, admin: 1, everyone: 1, other: 2 },
    plugins: [
      {
        name: 'builtin_commands',
        display_name: '内置指令',
        version: '4.29.1',
        desc: 'AstrBot 自带指令',
        activated: true,
        command_count: 1,
        admin_count: 1,
      },
      {
        name: 'demo_plugin',
        display_name: 'Demo <Safe>',
        version: '1.0.0',
        desc: 'demo',
        activated: true,
        command_count: 3,
        admin_count: 0,
      },
    ],
    commands: [
      {
        handler_full_name: 'builtin.sid',
        plugin: 'builtin_commands',
        plugin_display_name: '内置指令',
        command: 'sid',
        aliases: [],
        description: '查看会话ID',
        permission: 'admin',
        enabled: true,
        plugin_activated: true,
      },
      {
        handler_full_name: 'demo.help',
        plugin: 'demo_plugin',
        plugin_display_name: 'Demo <Safe>',
        command: 'demo_help',
        aliases: ['dh'],
        description: '帮助信息',
        permission: 'member',
        enabled: true,
        plugin_activated: true,
      },
      {
        handler_full_name: 'demo.ga',
        plugin: 'demo_plugin',
        plugin_display_name: 'Demo <Safe>',
        command: 'demo_ga',
        aliases: [],
        description: '群内仅Bot管理员',
        permission: 'group_admin',
        enabled: true,
        plugin_activated: true,
      },
      {
        handler_full_name: 'demo.sga',
        plugin: 'demo_plugin',
        plugin_display_name: 'Demo <Safe>',
        command: 'demo_sga',
        aliases: [],
        description: '隔离会话成员可用',
        permission: 'shared_group_admin',
        enabled: true,
        plugin_activated: true,
      },
    ],
  });

  // 2. Test AstrBotPluginView bridge, theme context, XSS escaping, and 4-level filtering
  const posts = [];
  let overviewCalls = 0;
  const bridge = {
    getInitialContext: () => ({ isDark: true }),
    ready: async () => {},
    apiGet: async (endpoint) => {
      assert.equal(endpoint, 'overview');
      overviewCalls += 1;
      return fixtureOverview();
    },
    apiPost: async (endpoint, body) => {
      posts.push({ endpoint, body });
      if (endpoint === 'set_permission') {
        return { success: true, permission: body.permission === 'everyone' ? 'member' : body.permission };
      }
      if (endpoint === 'set_plugin_permission') {
        return {
          success: false,
          partial: true,
          total: 3,
          updated: 2,
          failed: [{ handler_full_name: 'demo.sga', error: 'locked' }],
        };
      }
      throw new Error(`Unexpected endpoint: ${endpoint}`);
    },
  };

  const { elements, document } = createHarness(bridge, { useViewGlobal: true });
  await flush();

  assert.equal(document.documentElement.dataset.theme, 'dark');
  assert.equal(overviewCalls, 1);
  assert.equal(elements.get('plugin-count').textContent, '2 个插件');
  assert.equal(elements.get('command-count').textContent, '4 / 4 条');
  assert.equal(
    elements.get('plugin-cards').innerHTML.includes('Demo &lt;Safe&gt;'),
    true,
    'Plugin display_name must be HTML-escaped'
  );

  // Filter by group_admin vs shared_group_admin independently
  elements.get('perm-filter').dispatch('change', { target: { value: 'group_admin' } });
  assert.equal(elements.get('command-count').textContent, '1 / 4 条');
  assert.equal(elements.get('command-rows').innerHTML.includes('/demo_ga'), true);
  assert.equal(elements.get('command-rows').innerHTML.includes('/demo_sga'), false);

  elements.get('perm-filter').dispatch('change', { target: { value: 'shared_group_admin' } });
  assert.equal(elements.get('command-count').textContent, '1 / 4 条');
  assert.equal(elements.get('command-rows').innerHTML.includes('/demo_sga'), true);

  elements.get('perm-filter').dispatch('change', { target: { value: '' } });
  assert.equal(elements.get('command-count').textContent, '4 / 4 条');

  // 3. Test bulk confirmation modal: cancel does NOT call API
  const bulkBtn = {
    dataset: { bulk: 'demo_plugin', perm: 'admin' },
    closest: (sel) => (sel === '[data-bulk]' ? bulkBtn : null),
  };
  elements.get('plugin-cards').dispatch('click', {
    target: bulkBtn,
    stopPropagation: () => {},
  });
  await flush();
  assert.equal(elements.get('confirm-modal').hidden, false);
  elements.get('confirm-cancel').dispatch('click', {});
  await flush();
  assert.equal(elements.get('confirm-modal').hidden, true);
  assert.equal(posts.length, 0);

  // 4. Test bulk confirmation modal: confirm calls API, reloads overview, renders partial failure details
  elements.get('plugin-cards').dispatch('click', {
    target: bulkBtn,
    stopPropagation: () => {},
  });
  await flush();
  assert.equal(elements.get('confirm-modal').hidden, false);
  elements.get('confirm-ok').dispatch('click', {});
  await flush();

  assert.equal(elements.get('confirm-modal').hidden, true);
  assert.equal(posts.length, 1);
  assert.deepEqual(JSON.parse(JSON.stringify(posts[0])), {
    endpoint: 'set_plugin_permission',
    body: { plugin: 'demo_plugin', permission: 'admin' },
  });
  assert.equal(overviewCalls, 2, 'Overview must be reloaded after bulk operation');
  assert.equal(elements.get('batch-feedback').hidden, false);
  assert.equal(elements.get('batch-feedback').textContent, 'demo.sga：locked');

  // 4b. Test single-command permission switch
  const segBtn = {
    dataset: { perm: 'group_admin' },
    closest: (sel) => (sel === '.seg-btn' ? segBtn : sel === '.seg' ? segEl : null),
  };
  const segEl = new FakeElement('seg');
  segEl.dataset.hfn = 'demo.help';
  segEl._children = [
    Object.assign(new FakeElement('b1'), { dataset: { perm: 'everyone' } }),
    Object.assign(new FakeElement('b2'), { dataset: { perm: 'group_admin' } }),
  ];
  elements.get('command-rows').dispatch('click', { target: segBtn });
  await flush();
  assert.equal(posts.length, 2);
  assert.deepEqual(JSON.parse(JSON.stringify(posts[1])), {
    endpoint: 'set_permission',
    body: { handler_full_name: 'demo.help', permission: 'group_admin' },
  });

  // 5. Test legacy window.AstrBotPluginPage bridge fallback
  let legacyLoaded = false;
  const legacyBridge = {
    ready: async () => {},
    apiGet: async () => {
      legacyLoaded = true;
      return fixtureOverview();
    },
    apiPost: async () => ({ success: true }),
  };
  createHarness(legacyBridge, { useViewGlobal: false, search: '?theme=light' });
  await flush();
  assert.equal(legacyLoaded, true, 'Legacy window.AstrBotPluginPage fallback must work');

  console.log('All frontend tests passed.');
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
