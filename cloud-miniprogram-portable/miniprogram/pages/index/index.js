const {
  CATEGORIES,
  SUBSCRIBE_TEMPLATE_ID,
  CLOUD_POLL_INTERVAL_MIN,
  USE_MOCK_WHEN_NO_CLOUD,
  formatBytes,
  formatRelativeTime,
  formatTimeWithClock,
  formatClockOnly,
} = require('../../utils/config');
const { MOCK_FILES } = require('../../utils/mockData');

const CAT_COLOR_MAP = CATEGORIES.reduce((acc, c) => {
  acc[c.id] = c.color;
  return acc;
}, {});

Page({
  data: {
    cloudReady: false,
    syncMode: 'cloud_push',
    refreshing: false,
    activeCategory: 'all',
    keyword: '',
    categories: CATEGORIES.map((c) => ({ ...c, count: 0 })),
    files: [],
    totalCount: 0,
    unreadCount: 0,
    lastCheckText: '等待云端心跳',
    lastIngestText: '等待首次入库',
    pushSummaryText: '待检测',
    nextPollText: '等待云端心跳',
    countdownBadge: '待接入',
    countdownLevel: 'yellow',
    countdownPct: 0,
    subQuota: 0,
    wechatEnabled: true,
    webhookEnabled: false,
  },

  onLoad() {
    this._canSilentRenew = false;
    this._renewing = false;
    this._lastHeartbeatMs = 0;
    this._countdownTimer = null;
    const app = getApp();
    this.setData({ cloudReady: !!(app && app.globalData.cloudReady) });
    this.refreshAll();
  },

  onShow() {
    this._syncSettingState();
    this.refreshPushSummary();
    this._startCountdownTimer();
  },

  onHide() {
    this._stopCountdownTimer();
  },

  onUnload() {
    this._stopCountdownTimer();
  },

  _startCountdownTimer() {
    this._stopCountdownTimer();
    this._updateCountdown(this._lastHeartbeatMs);
    this._countdownTimer = setInterval(() => {
      this._updateCountdown(this._lastHeartbeatMs);
    }, 15000);
  },

  _stopCountdownTimer() {
    if (this._countdownTimer) {
      clearInterval(this._countdownTimer);
      this._countdownTimer = null;
    }
  },

  _updateCountdown(lastSeenMs) {
    if (!this.data.cloudReady) {
      this.setData({
        nextPollText: '约 12 分钟后 (示例)',
        countdownBadge: '正常等待',
        countdownLevel: 'blue',
        countdownPct: 60,
      });
      return;
    }

    const intervalMs = CLOUD_POLL_INTERVAL_MIN * 60 * 1000;
    if (!lastSeenMs) {
      this.setData({
        nextPollText: '未检测到云端心跳',
        countdownBadge: '待接入',
        countdownLevel: 'red',
        countdownPct: 0,
      });
      return;
    }

    const now = Date.now();
    const elapsedMs = Math.max(0, now - lastSeenMs);
    const nextMs = lastSeenMs + intervalMs;
    const remainingMs = nextMs - now;
    const clockStr = formatClockOnly(nextMs);

    if (remainingMs <= -2 * 60 * 1000) {
      const overdueMin = Math.ceil((-remainingMs) / 60000);
      this.setData({
        nextPollText: `已超时 ${overdueMin} 分钟未回报`,
        countdownBadge: '巡检超时',
        countdownLevel: 'red',
        countdownPct: 100,
      });
    } else if (remainingMs <= 5 * 60 * 1000) {
      if (remainingMs <= 0) {
        this.setData({
          nextPollText: '正在触发本轮巡检...',
          countdownBadge: '触发中',
          countdownLevel: 'green',
          countdownPct: 100,
        });
      } else {
        const remMin = Math.max(1, Math.ceil(remainingMs / 60000));
        this.setData({
          nextPollText: `约 ${remMin} 分钟后 (${clockStr})`,
          countdownBadge: '即将巡检',
          countdownLevel: 'green',
          countdownPct: Math.min(100, Math.round((elapsedMs / intervalMs) * 100)),
        });
      }
    } else if (remainingMs <= 15 * 60 * 1000) {
      const remMin = Math.ceil(remainingMs / 60000);
      this.setData({
        nextPollText: `约 ${remMin} 分钟后 (${clockStr})`,
        countdownBadge: '正常等待',
        countdownLevel: 'blue',
        countdownPct: Math.round((elapsedMs / intervalMs) * 100),
      });
    } else {
      const remMin = Math.ceil(remainingMs / 60000);
      this.setData({
        nextPollText: `约 ${remMin} 分钟后 (${clockStr})`,
        countdownBadge: '距下次较久',
        countdownLevel: 'yellow',
        countdownPct: Math.max(4, Math.round((elapsedMs / intervalMs) * 100)),
      });
    }
  },

  onPullDownRefresh() {
    this.refreshAll().finally(() => wx.stopPullDownRefresh());
  },

  _syncSettingState() {
    if (!wx.getSetting) return;
    wx.getSetting({
      withSubscriptions: true,
      success: (res) => {
        const s = res && res.subscriptionsSetting;
        this._canSilentRenew = Boolean(
          s && s.mainSwitch && s.itemSettings && s.itemSettings[SUBSCRIBE_TEMPLATE_ID] === 'accept'
        );
      },
    });
  },

  _trySilentRenew() {
    if (
      !this.data.cloudReady ||
      !this.data.wechatEnabled ||
      !this._canSilentRenew ||
      this.data.subQuota >= 50 ||
      this._renewing ||
      !SUBSCRIBE_TEMPLATE_ID ||
      SUBSCRIBE_TEMPLATE_ID === 'YOUR_SUBSCRIBE_TEMPLATE_ID'
    ) {
      return;
    }
    this._renewing = true;
    wx.requestSubscribeMessage({
      tmplIds: [SUBSCRIBE_TEMPLATE_ID],
      success: async (res) => {
        if (res[SUBSCRIBE_TEMPLATE_ID] === 'accept') {
          try {
            const r = await wx.cloud.callFunction({
              name: 'manageSubscribe',
              data: { action: 'addQuota', templateId: SUBSCRIBE_TEMPLATE_ID, count: 1 },
            });
            if (r.result && r.result.ok) {
              this.setData({ subQuota: r.result.remaining });
              this._updatePushSummaryText(this.data.wechatEnabled, r.result.remaining, this.data.webhookEnabled);
            }
          } catch (_) {}
        }
      },
      complete: () => {
        this._renewing = false;
      },
    });
  },

  _updatePushSummaryText(wechatEnabled, subQuota, webhookEnabled) {
    if (webhookEnabled || (wechatEnabled && subQuota > 0)) {
      this.setData({ pushSummaryText: '已开启' });
    } else if (wechatEnabled && subQuota <= 0) {
      this.setData({ pushSummaryText: '待续期' });
    } else {
      this.setData({ pushSummaryText: '已关闭' });
    }
  },

  _decorateFile(f) {
    return {
      ...f,
      catColor: CAT_COLOR_MAP[f.category] || '#0F4C5C',
      extUpper: (f.ext || '.file').replace('.', '').toUpperCase(),
      sizeText: formatBytes(f.size),
      timeText: formatRelativeTime(f.mtimeMs),
    };
  },

  async refreshAll() {
    await Promise.all([this.loadStats(), this.loadList(), this.refreshPushSummary()]);
  },

  async loadStats() {
    if (!this.data.cloudReady) {
      if (!USE_MOCK_WHEN_NO_CLOUD) return;
      const cats = CATEGORIES.map((c) => ({
        ...c,
        count: c.id === 'all' ? MOCK_FILES.length : MOCK_FILES.filter((f) => f.category === c.id).length,
      }));
      this.setData({
        categories: cats,
        totalCount: MOCK_FILES.length,
        unreadCount: MOCK_FILES.filter((f) => !f.isRead).length,
        lastCheckText: '示例预览',
        lastIngestText: '示例数据',
        pushSummaryText: '示例模式',
      });
      return;
    }

    try {
      const res = await wx.cloud.callFunction({
        name: 'listFiles',
        data: { action: 'stats' },
      });
      const r = res.result || {};
      if (!r.ok) return;
      const counts = r.categories || {};
      const cats = CATEGORIES.map((c) => ({
        ...c,
        count: c.id === 'all' ? r.total || 0 : counts[c.id] || 0,
      }));
      const meta = r.syncMeta;
      const hb = r.workerHeartbeat;
      const hbMs = hb && hb.lastSeenMs ? Number(hb.lastSeenMs) : 0;
      this._lastHeartbeatMs = hbMs;
      this.setData({
        categories: cats,
        totalCount: r.total || 0,
        unreadCount: r.unread || 0,
        syncMode: (meta && meta.mode) || 'cloud_push',
        lastCheckText: hbMs ? formatTimeWithClock(hbMs) : '等待云端心跳',
        lastIngestText: meta && meta.lastSyncMs ? formatTimeWithClock(meta.lastSyncMs) : '等待首次入库',
      });
      this._updateCountdown(hbMs);
    } catch (err) {
      console.error('loadStats fail:', err);
    }
  },

  async loadList() {
    const { cloudReady, activeCategory, keyword } = this.data;
    if (!cloudReady) {
      if (!USE_MOCK_WHEN_NO_CLOUD) return;
      let list = MOCK_FILES;
      if (activeCategory !== 'all') {
        list = list.filter((f) => f.category === activeCategory);
      }
      if (keyword.trim()) {
        const kw = keyword.trim().toLowerCase();
        list = list.filter(
          (f) => f.name.toLowerCase().includes(kw) || (f.snippet || '').toLowerCase().includes(kw)
        );
      }
      this.setData({ files: list.map((f) => this._decorateFile(f)) });
      return;
    }

    try {
      const res = await wx.cloud.callFunction({
        name: 'listFiles',
        data: {
          action: 'list',
          category: activeCategory,
          keyword,
          page: 1,
          pageSize: 30,
        },
      });
      const r = res.result || {};
      if (r.ok) {
        this.setData({ files: (r.files || []).map((f) => this._decorateFile(f)) });
      }
    } catch (err) {
      wx.showToast({ title: '加载列表失败', icon: 'none' });
    }
  },

  async refreshPushSummary() {
    if (!this.data.cloudReady) return;
    try {
      const [quotaRes, cfgRes] = await Promise.all([
        wx.cloud.callFunction({
          name: 'manageSubscribe',
          data: { action: 'getQuota', templateId: SUBSCRIBE_TEMPLATE_ID },
        }).catch(() => null),
        wx.cloud.callFunction({
          name: 'pipelineHub',
          data: { action: 'notifyConfig' },
        }).catch(() => null),
      ]);
      const q = (quotaRes && quotaRes.result) || {};
      const c = (cfgRes && cfgRes.result) || {};
      const wechatEnabled = q.ok ? q.enabled !== false : this.data.wechatEnabled;
      const subQuota = q.ok ? Number(q.remaining || 0) : this.data.subQuota;
      const webhookEnabled = c.ok ? Boolean(c.hasWebhook && c.webhookEnabled) : this.data.webhookEnabled;
      this.setData({ wechatEnabled, subQuota, webhookEnabled });
      this._updatePushSummaryText(wechatEnabled, subQuota, webhookEnabled);
    } catch (_) {}
  },

  onSelectCategory(e) {
    const id = e.currentTarget.dataset.id;
    if (id === this.data.activeCategory) return;
    this.setData({ activeCategory: id }, () => this.loadList());
  },

  onSearchInput(e) {
    this.setData({ keyword: e.detail.value });
  },

  onClearSearch() {
    this.setData({ keyword: '' }, () => this.loadList());
  },

  async onRefreshCloud() {
    if (this.data.refreshing) return;
    if (!this.data.cloudReady) {
      wx.showModal({
        title: '当前为示例预览模式',
        content: '请在 miniprogram/utils/config.js 填写 CLOUD_ENV_ID 并部署云函数。',
        showCancel: false,
      });
      return;
    }
    this._trySilentRenew();
    this.setData({ refreshing: true });
    try {
      await this.refreshAll();
      wx.showToast({ title: '已刷新云端最新资料', icon: 'success' });
    } catch (_) {
      wx.showToast({ title: '刷新云端缓存失败', icon: 'none' });
    } finally {
      this.setData({ refreshing: false });
    }
  },

  onGoPipeline() {
    wx.switchTab({ url: '/pages/pipeline/pipeline' });
  },

  onGoSettings() {
    wx.switchTab({ url: '/pages/settings/settings' });
  },

  onOpenDetail(e) {
    this._trySilentRenew();
    const fileId = e.currentTarget.dataset.id;
    wx.navigateTo({ url: `/pages/detail/detail?fileId=${fileId}` });
  },
});
