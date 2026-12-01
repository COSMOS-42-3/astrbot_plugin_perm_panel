'use strict';

(function () {
  const $ = (id) => document.getElementById(id);

  const PERM_LABELS = {
    everyone: '所有人',
    member: '所有人',
    admin: '仅管理员',
    group_admin: '群内仅Bot管理员',
    shared_group_admin: '隔离会话成员可用',
  };

  const PERM_CHOICES = [
    { value: 'everyone', label: '所有人' },
    { value: 'group_admin', label: '群内仅Bot管理员' },
    { value: 'shared_group_admin', label: '隔离会话成员可用' },
    { value: 'admin', label: '仅管理员' },
  ];

  const state = {
    data: null,
    search: '',
    plugin: '',
    perm: '',
    saving: new Set(),
    bulking: false,
  };

  let bridge = null;
  let toastTimer = null;

  function applyTheme(candidateBridge) {
    const theme = new URLSearchParams(location.search).get('theme');
    if (theme === 'dark' || theme === 'light') {
      document.documentElement.dataset.theme = theme;
      return;
    }
    if (
      candidateBridge &&
      typeof candidateBridge.getInitialContext === 'function'
    ) {
      try {
        const ctx = candidateBridge.getInitialContext();
        if (ctx && typeof ctx.isDark === 'boolean') {
          document.documentElement.dataset.theme = ctx.isDark ? 'dark' : 'light';
        }
      } catch (err) {
        /* 忽略上下文读取失败 */
      }
    }
  }

  function escapeHtml(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, (ch) => ({
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      '"': '&quot;',
      "'": '&#39;',
    }[ch]));
  }

  function normalizePerm(perm) {
    if (perm === 'member') return 'everyone';
    return perm || 'everyone';
  }

  function permLabel(perm) {
    return PERM_LABELS[perm] || perm || '所有人';
  }

  function toast(message, type) {
    const el = $('toast');
    if (!el) return;
    el.textContent = message;
    el.className = `toast show ${type || 'ok'}`;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      el.className = 'toast';
    }, 2800);
  }

  function confirmDialog(message, options) {
    const modal = $('confirm-modal');
    if (!modal) return Promise.resolve(true);
    const msg = $('confirm-message');
    const okBtn = $('confirm-ok');
    const cancelBtn = $('confirm-cancel');
    const danger = Boolean(options && options.danger);

    msg.textContent = String(message || '确定继续？');
    okBtn.className = danger ? 'btn danger' : 'btn';
    modal.hidden = false;

    return new Promise((resolve) => {
      const cleanup = (accepted) => {
        modal.hidden = true;
        okBtn.removeEventListener('click', onOk);
        cancelBtn.removeEventListener('click', onCancel);
        modal.removeEventListener('click', onBackdrop);
        document.removeEventListener('keydown', onKeydown);
        resolve(accepted);
      };
      const onOk = () => cleanup(true);
      const onCancel = () => cleanup(false);
      const onBackdrop = (event) => {
        if (event.target === modal) cleanup(false);
      };
      const onKeydown = (event) => {
        if (event.key === 'Escape') cleanup(false);
      };

      okBtn.addEventListener('click', onOk);
      cancelBtn.addEventListener('click', onCancel);
      modal.addEventListener('click', onBackdrop);
      document.addEventListener('keydown', onKeydown);
    });
  }

  function getBridge() {
    return window.AstrBotPluginView || window.AstrBotPluginPage || null;
  }

  function isUsableBridge(candidate) {
    return Boolean(
      candidate &&
        typeof candidate.apiGet === 'function' &&
        typeof candidate.apiPost === 'function'
    );
  }

  function waitBridge(timeoutMs = 4000, intervalMs = 60) {
    const startedAt = Date.now();
    return new Promise((resolve) => {
      const tick = () => {
        const candidate = getBridge();
        if (isUsableBridge(candidate)) {
          resolve(candidate);
          return;
        }
        if (Date.now() - startedAt >= timeoutMs) {
          resolve(null);
          return;
        }
        setTimeout(tick, intervalMs);
      };
      tick();
    });
  }

  function bridgeUnavailable() {
    $('stats').innerHTML = '';
    $('plugin-cards').innerHTML = '';
    $('command-rows').innerHTML = '';
    $('empty').textContent = '请从 AstrBot 面板 → 插件 → 指令权限面板 打开本页面。';
    $('empty').hidden = false;
    toast('未检测到 AstrBot 页面桥接，请在插件管理页打开', 'error');
  }

  async function boot() {
    applyTheme();
    bridge = await waitBridge();
    if (!bridge) {
      bridgeUnavailable();
      return;
    }
    applyTheme(bridge);
    try {
      if (typeof bridge.ready === 'function') {
        await bridge.ready();
      }
    } catch (err) {
      /* ready 只是通知宿主，失败不影响后续调用 */
    }
    await load();
  }

  function clearBatchFeedback() {
    const panel = $('batch-feedback');
    if (!panel) return;
    panel.hidden = true;
    panel.textContent = '';
  }

  async function load() {
    const refresh = $('refresh');
    refresh.disabled = true;
    refresh.textContent = '加载中…';
    try {
      const data = await bridge.apiGet('overview');
      if (!data || data.success === false) {
        throw new Error((data && data.error) || '加载失败');
      }
      state.data = data;
      render();
    } catch (err) {
      toast(`加载失败：${err.message || err}`, 'error');
    } finally {
      refresh.disabled = false;
      refresh.textContent = '刷新';
    }
  }

  function render() {
    renderStats();
    renderPluginSelect();
    renderPlugins();
    renderCommands();
  }

  function renderStats() {
    const summary = (state.data && state.data.summary) || {};
    $('stats').innerHTML = `
      <div class="stat"><strong>${summary.plugins || 0}</strong><span>插件</span></div>
      <div class="stat"><strong>${summary.commands || 0}</strong><span>指令</span></div>
      <div class="stat"><strong>${summary.admin || 0}</strong><span>仅管理员</span></div>
      <div class="stat"><strong>${summary.everyone || 0}</strong><span>所有人</span></div>
    `;
  }

  function renderPluginSelect() {
    const select = $('plugin-filter');
    const plugins = (state.data && state.data.plugins) || [];
    const current = state.plugin;
    select.innerHTML =
      '<option value="">全部插件</option>' +
      plugins
        .map(
          (p) =>
            `<option value="${escapeHtml(p.name)}">${escapeHtml(
              p.display_name || p.name
            )}</option>`
        )
        .join('');
    if (current && plugins.some((p) => p.name === current)) {
      select.value = current;
    } else {
      state.plugin = '';
      select.value = '';
    }
  }

  function renderPlugins() {
    const plugins = (state.data && state.data.plugins) || [];
    $('plugin-count').textContent = `${plugins.length} 个插件`;
    $('plugin-cards').innerHTML = plugins
      .map((p) => {
        const active = state.plugin === p.name;
        const desc = p.desc ? escapeHtml(p.desc) : '';
        const noCmd = !p.command_count;
        return `
          <article class="card ${active ? 'active' : ''}" data-plugin="${escapeHtml(
          p.name
        )}">
            <div class="card-top">
              <div>
                <h3>${escapeHtml(p.display_name || p.name)}</h3>
                <div class="muted">${escapeHtml(p.name)}${
          p.version ? ` · v${escapeHtml(p.version)}` : ''
        }</div>
              </div>
              <span class="badge ${p.activated ? 'on' : 'off'}">${
          p.activated ? '已启用' : '未启用'
        }</span>
            </div>
            <p class="desc">${desc}</p>
            <div class="card-foot">
              <span class="muted">${p.command_count || 0} 个指令 · ${
          p.admin_count || 0
        } 个仅管理员</span>
              <div class="card-actions">
                <button class="mini" type="button" data-bulk="${escapeHtml(
                  p.name
                )}" data-perm="everyone"${noCmd || state.bulking ? ' disabled' : ''}>全部所有人</button>
                <button class="mini danger" type="button" data-bulk="${escapeHtml(
                  p.name
                )}" data-perm="admin"${noCmd || state.bulking ? ' disabled' : ''}>全部仅管理员</button>
              </div>
            </div>
          </article>
        `;
      })
      .join('');
  }

  function filteredCommands() {
    const commands = (state.data && state.data.commands) || [];
    const query = state.search.trim().toLowerCase();
    return commands.filter((cmd) => {
      if (state.plugin && cmd.plugin !== state.plugin) return false;
      const perm = normalizePerm(cmd.permission);
      if (state.perm && perm !== state.perm) return false;
      if (!query) return true;
      const haystack = [
        cmd.command,
        cmd.description,
        cmd.plugin,
        cmd.plugin_display_name,
        ...(cmd.aliases || []),
      ]
        .join(' ')
        .toLowerCase();
      return haystack.includes(query);
    });
  }

  function segHtml(command) {
    const current = normalizePerm(command.permission);
    return `<div class="seg" data-hfn="${escapeHtml(command.handler_full_name)}">${PERM_CHOICES.map(
      (choice) => `
        <button class="seg-btn ${
          normalizePerm(choice.value) === current ? 'active' : ''
        }" type="button" data-perm="${choice.value}">${choice.label}</button>
      `
    ).join('')}</div>`;
  }

  function renderCommands() {
    const commands = filteredCommands();
    const total = ((state.data && state.data.commands) || []).length;
    $('command-count').textContent = `${commands.length} / ${total} 条`;
    $('command-rows').innerHTML = commands
      .map((cmd) => {
        const disabled = !cmd.enabled || !cmd.plugin_activated;
        const tags = [
          cmd.is_group ? '<span class="tag">指令组</span>' : '',
          cmd.is_sub_command ? '<span class="tag">子指令</span>' : '',
          cmd.has_conflict ? '<span class="tag warn">冲突</span>' : '',
          !cmd.enabled ? '<span class="tag off">已禁用</span>' : '',
          !cmd.plugin_activated ? '<span class="tag off">插件未启用</span>' : '',
        ].join('');
        const aliases = (cmd.aliases || []).length
          ? `<div class="aliases">别名：${escapeHtml(
              (cmd.aliases || []).join(' / ')
            )}</div>`
          : '';
        return `
          <tr class="${disabled ? 'muted-row' : ''}">
            <td><code>/${escapeHtml(cmd.command)}</code>${tags}</td>
            <td class="desc-cell">${escapeHtml(cmd.description || '')}${aliases}</td>
            <td>${escapeHtml(cmd.plugin_display_name || cmd.plugin)}</td>
            <td>${segHtml(cmd)}</td>
          </tr>
        `;
      })
      .join('');
    $('empty').hidden = commands.length > 0;
    if (commands.length === 0) {
      $('empty').textContent = state.data
        ? '没有匹配的指令'
        : '正在加载…';
    }
  }

  function findCommand(handlerFullName) {
    const commands = (state.data && state.data.commands) || [];
    return commands.find((cmd) => cmd.handler_full_name === handlerFullName);
  }

  async function setPermission(handlerFullName, permission, seg) {
    if (!bridge || state.saving.has(handlerFullName)) return;
    const command = findCommand(handlerFullName);
    if (!command) return;
    const previous = normalizePerm(command.permission);
    if (previous === normalizePerm(permission)) return;

    state.saving.add(handlerFullName);
    seg.classList.add('saving');
    seg.querySelectorAll('.seg-btn').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.perm === permission);
    });

    try {
      const result = await bridge.apiPost('set_permission', {
        handler_full_name: handlerFullName,
        permission,
      });
      if (!result || result.success === false) {
        throw new Error((result && result.error) || '设置失败');
      }
      command.permission =
        result.permission || (permission === 'everyone' ? 'member' : permission);
      toast(`/${command.command} 已设为${permLabel(permission)}`, 'ok');
      updateSummaryCounts();
    } catch (err) {
      command.permission = previous === 'everyone' ? 'member' : previous;
      seg.querySelectorAll('.seg-btn').forEach((btn) => {
        btn.classList.toggle('active', btn.dataset.perm === previous);
      });
      toast(err.message || '设置失败', 'error');
    } finally {
      state.saving.delete(handlerFullName);
      seg.classList.remove('saving');
    }
  }

  function updateSummaryCounts() {
    const commands = (state.data && state.data.commands) || [];
    const admin = commands.filter((cmd) => cmd.permission === 'admin').length;
    const everyone = commands.filter((cmd) =>
      ['everyone', 'member'].includes(cmd.permission)
    ).length;
    state.data.summary = {
      ...(state.data.summary || {}),
      commands: commands.length,
      admin,
      everyone,
      other: commands.length - admin - everyone,
    };
    const plugins = (state.data && state.data.plugins) || [];
    plugins.forEach((plugin) => {
      plugin.admin_count = commands.filter(
        (cmd) => cmd.plugin === plugin.name && cmd.permission === 'admin'
      ).length;
    });
    renderStats();
    renderPlugins();
    renderCommands();
  }

  function showBulkResult(result, display, permission) {
    const failures = Array.isArray(result && result.failed) ? result.failed : [];
    const updated = Number.isInteger(result && result.updated) ? result.updated : 0;
    const panel = $('batch-feedback');
    if (panel) {
      panel.hidden = failures.length === 0;
      panel.textContent = failures
        .map(
          (item) =>
            `${item.handler_full_name || '未知指令'}：${item.error || '设置失败'}`
        )
        .join('\n');
    }
    if (failures.length || !result || result.success === false) {
      toast(
        `「${display}」已更新 ${updated} 条，失败 ${failures.length} 条${
          failures.length
            ? '；详见下方明细'
            : `：${(result && result.error) || '批量设置失败'}`
        }`,
        'error'
      );
      return;
    }
    toast(`「${display}」已更新 ${updated} 个指令为${permLabel(permission)}`, 'ok');
  }

  async function bulkPlugin(pluginName, permission) {
    if (!bridge || state.bulking) return;
    const plugin = ((state.data && state.data.plugins) || []).find(
      (item) => item.name === pluginName
    );
    const display = (plugin && plugin.display_name) || pluginName;
    const count = (plugin && plugin.command_count) || 0;
    if (!count) {
      toast('该插件没有指令', 'error');
      return;
    }

    const ok = await confirmDialog(
      `确定把「${display}」的 ${count} 个指令全部设为「${permLabel(permission)}」？`,
      { danger: permission === 'admin' }
    );
    if (!ok) return;

    state.bulking = true;
    clearBatchFeedback();
    renderPlugins();

    try {
      const result = await bridge.apiPost('set_plugin_permission', {
        plugin: pluginName,
        permission,
      });
      // 核心批量操作为逐条持久化，无论全部成功还是部分失败都先重读真实状态再展示结果。
      await load();
      showBulkResult(result, display, permission);
    } catch (err) {
      await load();
      toast(err.message || '批量设置失败，已重新读取当前权限', 'error');
    } finally {
      state.bulking = false;
      renderPlugins();
    }
  }

  // ------------------------------------------------------------------
  // events
  // ------------------------------------------------------------------
  $('search').addEventListener('input', (event) => {
    state.search = event.target.value || '';
    renderCommands();
  });

  $('plugin-filter').addEventListener('change', (event) => {
    state.plugin = event.target.value || '';
    renderPlugins();
    renderCommands();
  });

  $('perm-filter').addEventListener('change', (event) => {
    state.perm = event.target.value || '';
    renderCommands();
  });

  $('refresh').addEventListener('click', () => {
    clearBatchFeedback();
    load();
  });

  $('plugin-cards').addEventListener('click', (event) => {
    const bulk = event.target.closest('[data-bulk]');
    if (bulk) {
      event.stopPropagation();
      bulkPlugin(bulk.dataset.bulk, bulk.dataset.perm);
      return;
    }
    const card = event.target.closest('[data-plugin]');
    if (!card) return;
    state.plugin = state.plugin === card.dataset.plugin ? '' : card.dataset.plugin;
    $('plugin-filter').value = state.plugin;
    renderPlugins();
    renderCommands();
  });

  $('command-rows').addEventListener('click', (event) => {
    const button = event.target.closest('.seg-btn');
    if (!button) return;
    const seg = button.closest('.seg');
    if (!seg) return;
    setPermission(seg.dataset.hfn, button.dataset.perm, seg);
  });

  boot();
})();
