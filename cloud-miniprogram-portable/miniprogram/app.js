const { CLOUD_ENV_ID } = require('./utils/config');

App({
  globalData: {
    cloudReady: false,
  },

  onLaunch() {
    if (!wx.cloud) {
      console.warn('当前基础库版本过低，暂不支持 wx.cloud');
      return;
    }
    if (CLOUD_ENV_ID && CLOUD_ENV_ID !== 'YOUR_CLOUDBASE_ENV_ID') {
      wx.cloud.init({
        env: CLOUD_ENV_ID,
        traceUser: true,
      });
      this.globalData.cloudReady = true;
    } else {
      console.info('尚未填写 CLOUD_ENV_ID，当前以本地示例预览模式运行');
    }
  },
});
