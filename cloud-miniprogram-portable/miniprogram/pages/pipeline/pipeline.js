const { formatRelativeTime } = require('../../utils/config');

const STATUS_META = {
  queued: { label: '排队中', cls: 'queued' },
  running: { label: '加工中', cls: 'running' },
  done: { label: '已完成', cls: 'done' },
  failed: { label: '失败', cls: 'failed' },
};

Page({
  data: {
    cloudReady: false,
    loading: false,
    worker: {
      online: false,
      workerId: '',
      host: '尚未接入云电脑 / Worker',
      lastSeenText: '从未心跳',
    },
    counts: {
      queued: 0,
      running: 0,
      done: 0,
      failed: 0,
    },
    routes: [
      {
        skillName: 'medical-record',
        label: '问诊 / 录音 → 标准纯文本病历',
        triggerDesc: '匹配 *录音*、*转写*、*问诊*、*口述*、*病史*、*micpro*；自动跳过模板与已完成病历产物',
        enabled: true,
      },
    ],
    jobs: [],
  },

  onLoad() {
    const app = getApp();
    this.setData({ cloudReady: !!(app && app.globalData.cloudReady) });
  },

  onShow() {
    this.loadJobs();
  },

  onPullDownRefresh() {
    this.loadJobs().finally(() => wx.stopPullDownRefresh());
  },

  async loadJobs() {
    if (!this.data.cloudReady) {
      return;
    }
    this.setData({ loading: true });
    try {
      const res = await wx.cloud.callFunction({
        name: 'pipelineHub',
        data: { action: 'listJobs', limit: 25 },
      });
      const r = res.result || {};
      if (!r.ok) return;

      const w = r.worker || {};
      const jobs = (r.jobs || []).map((j) => {
        const meta = STATUS_META[j.status] || STATUS_META.queued;
        return {
          ...j,
          statusLabel: meta.label,
          statusCls: meta.cls,
          timeText: formatRelativeTime(j.finishedAtMs || j.createdAtMs),
          tplLabel: j.params && j.params.template === 'inpatient' ? '住院病历' : '门诊病历',
        };
      });

      this.setData({
        worker: {
          online: !!w.online,
          workerId: w.workerId || '',
          host: w.host || '尚未接入云电脑 / Worker',
          os: w.os || '',
          lastSeenText: w.lastSeenMs ? formatRelativeTime(w.lastSeenMs) : '从未心跳',
        },
        counts: r.counts || { queued: 0, running: 0, done: 0, failed: 0 },
        routes: r.routes && r.routes.length ? r.routes : this.data.routes,
        jobs,
      });
    } catch (err) {
      wx.showToast({ title: '加载流水线失败', icon: 'none' });
    } finally {
      this.setData({ loading: false });
    }
  },

  onOpenArtifact(e) {
    const fileId = e.currentTarget.dataset.fileid;
    if (!fileId) return;
    wx.navigateTo({ url: `/pages/detail/detail?fileId=${fileId}` });
  },

  onOpenSource(e) {
    const fileId = e.currentTarget.dataset.fileid;
    if (!fileId) return;
    wx.navigateTo({ url: `/pages/detail/detail?fileId=${fileId}` });
  },

  async onRetryJob(e) {
    const jobId = e.currentTarget.dataset.jobid;
    if (!jobId) return;
    wx.showLoading({ title: '重新入队...' });
    try {
      const res = await wx.cloud.callFunction({
        name: 'pipelineHub',
        data: { action: 'retryJob', jobId },
      });
      if (res.result && res.result.ok) {
        wx.showToast({ title: '已重新入队', icon: 'success' });
        this.loadJobs();
      } else {
        wx.showToast({ title: '重试失败', icon: 'none' });
      }
    } finally {
      wx.hideLoading();
    }
  },
});
