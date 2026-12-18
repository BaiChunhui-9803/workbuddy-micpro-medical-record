const { SUBSCRIBE_TEMPLATE_ID } = require('../../utils/config');

const PROVIDER_LABELS = {
  feishu: '飞书机器人',
  wecom: '企业微信',
  dingtalk: '钉钉机器人',
  custom: '自定义 Webhook',
  none: '未配置',
};

Page({
  data: {
    cloudReady: false,
    quota: 0,
    wechatEnabled: true,
    webhookEnabled: false,
    canSilentRenew: false,
    checkingCloud: false,
    testing: false,
    testingNotify: false,
    notifyCfg: {
      hasWeChatTemplate: false,
      hasWebhook: false,
      webhookProviderLabel: '未配置',
    },
    diagText: '',
    rules: [
      { label: '一图流 / 海报', desc: '匹配 *一图流*、*yys*、*route1*、*海报*（.png/.jpg/.webp）' },
      { label: '病历 / 问诊', desc: '匹配 *病历*、*问诊*、*随访*（.md/.docx/.txt/.pdf）' },
      { label: '会议纪要 / 日报', desc: '匹配 *纪要*、*会议*、*周报*、*日报*（.md/.docx/.pdf）' },
      { label: '文档 / 简报', desc: '匹配常规文档 .pdf、.docx、.xlsx、.html、.md' },
      { label: '数据 / 归档', desc: '匹配 .json、.csv、.zip' },
    ],
  },

  onShow() {
    const app = getApp();
    const ready = !!(app && app.globalData.cloudReady);
    this.setData({ cloudReady: ready });
    this.refreshSettingState();
    if (ready) {
      this.refreshQuota();
      this.refreshNotifyConfig();
    }
  },

  refreshSettingState() {
    if (!wx.getSetting) return;
    wx.getSetting({
      withSubscriptions: true,
      success: (res) => {
        const s = res && res.subscriptionsSetting;
        const canSilentRenew = Boolean(
          s && s.mainSwitch && s.itemSettings && s.itemSettings[SUBSCRIBE_TEMPLATE_ID] === 'accept'
        );
        this.setData({ canSilentRenew });
      },
    });
  },

  async refreshQuota() {
    try {
      const res = await wx.cloud.callFunction({
        name: 'manageSubscribe',
        data: { action: 'getQuota', templateId: SUBSCRIBE_TEMPLATE_ID },
      });
      if (res.result && res.result.ok) {
        this.setData({
          quota: res.result.remaining || 0,
          wechatEnabled: res.result.enabled !== false,
        });
      }
    } catch (_) {}
  },

  async onToggleWechatPush(e) {
    const nextVal = Boolean(e.detail.value);
    if (!this.data.cloudReady || !SUBSCRIBE_TEMPLATE_ID || SUBSCRIBE_TEMPLATE_ID === 'YOUR_SUBSCRIBE_TEMPLATE_ID') {
      this.setData({ wechatEnabled: !nextVal });
      wx.showModal({
        title: '尚未配置云环境或模板',
        content: '请按 README.md 完成 CLOUD_ENV_ID 与 SUBSCRIBE_TEMPLATE_ID 配置后再操作。',
        showCancel: false,
      });
      return;
    }

    if (nextVal) {
      wx.requestSubscribeMessage({
        tmplIds: [SUBSCRIBE_TEMPLATE_ID],
        success: async (res) => {
          try {
            if (res[SUBSCRIBE_TEMPLATE_ID] === 'accept') {
              const r = await wx.cloud.callFunction({
                name: 'manageSubscribe',
                data: { action: 'addQuota', templateId: SUBSCRIBE_TEMPLATE_ID, count: 1 },
              });
              if (r.result && r.result.ok) {
                this.setData({ quota: r.result.remaining, wechatEnabled: true });
                wx.showToast({ title: '已开启微信推送', icon: 'success' });
              }
            } else {
              const r = await wx.cloud.callFunction({
                name: 'manageSubscribe',
                data: { action: 'setEnabled', enabled: true, templateId: SUBSCRIBE_TEMPLATE_ID },
              });
              this.setData({
                wechatEnabled: true,
                quota: (r.result && r.result.remaining) || this.data.quota,
              });
              wx.showToast({ title: '已开启（未追加新额度）', icon: 'none' });
            }
          } catch (_) {
            this.setData({ wechatEnabled: false });
            wx.showToast({ title: '开启失败', icon: 'none' });
          } finally {
            this.refreshSettingState();
          }
        },
        fail: async () => {
          try {
            await wx.cloud.callFunction({
              name: 'manageSubscribe',
              data: { action: 'setEnabled', enabled: true, templateId: SUBSCRIBE_TEMPLATE_ID },
            });
            this.setData({ wechatEnabled: true });
            wx.showToast({ title: '已开启微信推送', icon: 'success' });
          } catch (_) {
            this.setData({ wechatEnabled: false });
            wx.showToast({ title: '开启失败', icon: 'none' });
          }
        },
      });
      return;
    }

    try {
      const r = await wx.cloud.callFunction({
        name: 'manageSubscribe',
        data: { action: 'setEnabled', enabled: false, templateId: SUBSCRIBE_TEMPLATE_ID },
      });
      if (r.result && r.result.ok) {
        this.setData({ wechatEnabled: false, quota: r.result.remaining });
        wx.showToast({ title: '已暂停微信推送', icon: 'none' });
      } else {
        this.setData({ wechatEnabled: true });
      }
    } catch (_) {
      this.setData({ wechatEnabled: true });
      wx.showToast({ title: '设置失败', icon: 'none' });
    }
  },

  async onToggleWebhookPush(e) {
    const nextVal = Boolean(e.detail.value);
    if (!this.data.cloudReady) {
      this.setData({ webhookEnabled: !nextVal });
      return;
    }
    if (nextVal && !this.data.notifyCfg.hasWebhook) {
      this.setData({ webhookEnabled: false });
      wx.showModal({
        title: '尚未配置 Webhook URL',
        content: '请在 CloudBase 环境变量中为 ingestWorkBuddy 与 pipelineHub 添加 FALLBACK_WEBHOOK_URL（如企业微信群机器人地址，可在微信内无限次收消息），配置后即可一键开关永久推送。',
        showCancel: false,
      });
      return;
    }

    try {
      const res = await wx.cloud.callFunction({
        name: 'pipelineHub',
        data: { action: 'setNotifyPrefs', webhookEnabled: nextVal, webhookAlways: nextVal },
      });
      if (res.result && res.result.ok) {
        this.setData({ webhookEnabled: nextVal });
        wx.showToast({
          title: nextVal ? '已开启 Webhook 永久推送' : '已暂停 Webhook 推送',
          icon: nextVal ? 'success' : 'none',
        });
      } else {
        this.setData({ webhookEnabled: !nextVal });
      }
    } catch (_) {
      this.setData({ webhookEnabled: !nextVal });
      wx.showToast({ title: '保存设置失败', icon: 'none' });
    }
  },

  onAddQuota() {
    if (!this.data.cloudReady || !SUBSCRIBE_TEMPLATE_ID || SUBSCRIBE_TEMPLATE_ID === 'YOUR_SUBSCRIBE_TEMPLATE_ID') {
      wx.showModal({
        title: '尚未配置云环境或模板',
        content: '请按 README.md 完成 CLOUD_ENV_ID 与 SUBSCRIBE_TEMPLATE_ID 配置后再订阅。',
        showCancel: false,
      });
      return;
    }

    wx.requestSubscribeMessage({
      tmplIds: [SUBSCRIBE_TEMPLATE_ID],
      success: async (res) => {
        if (res[SUBSCRIBE_TEMPLATE_ID] === 'accept') {
          const r = await wx.cloud.callFunction({
            name: 'manageSubscribe',
            data: { action: 'addQuota', templateId: SUBSCRIBE_TEMPLATE_ID, count: 1 },
          });
          if (r.result && r.result.ok) {
            this.setData({ quota: r.result.remaining, wechatEnabled: true });
            wx.showToast({ title: `当前可用额度：${r.result.remaining}`, icon: 'success' });
          }
          this.refreshSettingState();
        }
      },
      fail: () => wx.showToast({ title: '订阅调用失败', icon: 'none' }),
    });
  },

  async refreshNotifyConfig() {
    try {
      const res = await wx.cloud.callFunction({
        name: 'pipelineHub',
        data: { action: 'notifyConfig' },
      });
      const r = res.result || {};
      if (r.ok) {
        this.setData({
          webhookEnabled: Boolean(r.hasWebhook && r.webhookEnabled),
          notifyCfg: {
            hasWeChatTemplate: !!r.hasWeChatTemplate,
            hasWebhook: !!r.hasWebhook,
            webhookProviderLabel: PROVIDER_LABELS[r.webhookProvider] || 'Webhook',
          },
        });
      }
    } catch (_) {}
  },

  async onTestNotify() {
    if (this.data.testingNotify) return;
    if (!this.data.cloudReady) {
      this.setData({ diagText: '当前为示例预览模式，无法发送测试推送。' });
      return;
    }
    this.setData({ testingNotify: true, diagText: '正在发送双通道测试通知...' });
    try {
      const res = await wx.cloud.callFunction({
        name: 'pipelineHub',
        data: { action: 'testNotify' },
      });
      this.setData({ diagText: JSON.stringify(res.result, null, 2) });
    } catch (err) {
      this.setData({ diagText: `测试推送失败：${err.message}` });
    } finally {
      this.setData({ testingNotify: false });
    }
  },

  async onCheckCloudStatus() {
    if (this.data.checkingCloud) return;
    if (!this.data.cloudReady) {
      this.setData({ diagText: '当前为示例预览模式，请先配置 miniprogram/utils/config.js 中的 CLOUD_ENV_ID。' });
      return;
    }
    this.setData({ checkingCloud: true, diagText: '正在查询云端数据库同步记录...' });
    try {
      const res = await wx.cloud.callFunction({
        name: 'listFiles',
        data: { action: 'stats' },
      });
      this.setData({ diagText: JSON.stringify(res.result, null, 2) });
    } catch (err) {
      this.setData({ diagText: `查询异常：${err.message}` });
    } finally {
      this.setData({ checkingCloud: false });
    }
  },

  async onTestBridge() {
    if (this.data.testing) return;
    if (!this.data.cloudReady) {
      this.setData({ diagText: '当前为示例预览模式，请先配置 miniprogram/utils/config.js 中的 CLOUD_ENV_ID。' });
      return;
    }
    this.setData({ testing: true, diagText: '正在检测可选本机 Tailscale Funnel 网桥...' });
    try {
      const res = await wx.cloud.callFunction({
        name: 'syncWorkBuddy',
        data: { action: 'health' },
      });
      this.setData({ diagText: JSON.stringify(res.result, null, 2) });
    } catch (err) {
      this.setData({ diagText: `调用异常：${err.message}` });
    } finally {
      this.setData({ testing: false });
    }
  },
});
