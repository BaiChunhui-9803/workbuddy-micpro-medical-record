const { formatBytes, formatRelativeTime } = require('../../utils/config');
const { MOCK_FILES } = require('../../utils/mockData');

Page({
  data: {
    file: null,
    tempFileURL: '',
    previewText: '',
    extUpper: '',
    sizeText: '',
    timeText: '',
  },

  onLoad(options) {
    const fileId = options.fileId;
    if (!fileId) return;
    this.loadDetail(fileId);
  },

  async loadDetail(fileId) {
    const app = getApp();
    const cloudReady = !!(app && app.globalData.cloudReady);

    if (!cloudReady) {
      const f = MOCK_FILES.find((x) => x.fileId === fileId) || MOCK_FILES[0];
      this.setData({
        file: f,
        tempFileURL: '',
        previewText: f.previewText || f.snippet || '',
        extUpper: (f.ext || '').replace('.', '').toUpperCase(),
        sizeText: formatBytes(f.size),
        timeText: formatRelativeTime(f.mtimeMs),
      });
      return;
    }

    wx.showLoading({ title: '加载中...' });
    try {
      const res = await wx.cloud.callFunction({
        name: 'listFiles',
        data: { action: 'detail', fileId },
      });
      const r = res.result || {};
      if (r.ok && r.file) {
        const f = r.file;
        this.setData({
          file: f,
          tempFileURL: r.tempFileURL || '',
          previewText: f.previewText || f.snippet || '',
          extUpper: (f.ext || '').replace('.', '').toUpperCase(),
          sizeText: formatBytes(f.size),
          timeText: formatRelativeTime(f.mtimeMs),
        });
        wx.cloud.callFunction({
          name: 'listFiles',
          data: { action: 'markRead', fileId },
        }).catch(() => {});
      } else {
        wx.showToast({ title: r.error || '加载失败', icon: 'none' });
      }
    } finally {
      wx.hideLoading();
    }
  },

  onPreviewImage() {
    if (!this.data.tempFileURL) return;
    wx.previewImage({
      current: this.data.tempFileURL,
      urls: [this.data.tempFileURL],
    });
  },

  onCopyText() {
    if (!this.data.previewText) return;
    wx.setClipboardData({
      data: this.data.previewText,
      success: () => wx.showToast({ title: '已复制到剪贴板', icon: 'success' }),
    });
  },

  onOpenDocument() {
    const f = this.data.file;
    if (!f || !f.cloudFileId) return;
    wx.showLoading({ title: '下载文档...' });
    wx.cloud.downloadFile({
      fileID: f.cloudFileId,
      success: (res) => {
        wx.openDocument({
          filePath: res.tempFilePath,
          showMenu: true,
          fail: () => wx.showToast({ title: '暂不支持直接打开此格式', icon: 'none' }),
        });
      },
      fail: () => wx.showToast({ title: '下载失败', icon: 'none' }),
      complete: () => wx.hideLoading(),
    });
  },

  async onTriggerMedicalSkill(e) {
    const app = getApp();
    if (!app || !app.globalData.cloudReady) {
      wx.showToast({ title: '示例模式不支持云端派单', icon: 'none' });
      return;
    }
    const f = this.data.file;
    if (!f || !f.fileId) return;
    const template = e.currentTarget.dataset.template || 'outpatient';
    wx.showLoading({ title: '派发 Skill 任务...' });
    try {
      const res = await wx.cloud.callFunction({
        name: 'pipelineHub',
        data: {
          action: 'createJob',
          fileId: f.fileId,
          skillName: 'medical-record',
          params: { template },
          force: true,
        },
      });
      const r = res.result || {};
      if (r.ok) {
        wx.showModal({
          title: '已加入云端流水线',
          content: `任务编号：${r.jobId}\n可切到「流水线」页查看云电脑处理进度。`,
          confirmText: '去流水线',
          cancelText: '留在本页',
          success: (m) => {
            if (m.confirm) wx.switchTab({ url: '/pages/pipeline/pipeline' });
          },
        });
      } else {
        wx.showToast({ title: r.error || '派发失败', icon: 'none' });
      }
    } catch (err) {
      wx.showToast({ title: '请求失败', icon: 'none' });
    } finally {
      wx.hideLoading();
    }
  },
});
