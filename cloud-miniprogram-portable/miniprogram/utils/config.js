// 部署前请填写你自己的微信云开发环境 ID 与一次性订阅模板 ID
const CLOUD_ENV_ID = 'REPLACE_WITH_YOUR_CLOUDBASE_ENV_ID';
const SUBSCRIBE_TEMPLATE_ID = 'REPLACE_WITH_YOUR_SUBSCRIBE_TEMPLATE_ID';
const CLOUD_POLL_INTERVAL_MIN = 30;

// 未配置云环境 ID 时自动启用示例数据，方便在微信开发者工具里直接预览界面
const USE_MOCK_WHEN_NO_CLOUD = true;

const CATEGORIES = [
  { id: 'all', label: '全部', color: '#0F4C5C' },
  { id: 'infographic', label: '一图流 / 海报', color: '#B8332A' },
  { id: 'medical', label: '病历 / 问诊', color: '#0F766E' },
  { id: 'meeting', label: '会议纪要 / 日报', color: '#2563EB' },
  { id: 'report', label: '文档 / 简报', color: '#9A6B1E' },
  { id: 'archive', label: '数据 / 归档', color: '#475569' },
];

function formatBytes(bytes) {
  const n = Number(bytes || 0);
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(2)} MB`;
}

function formatRelativeTime(ms) {
  if (!ms) return '未知时间';
  const diff = Date.now() - Number(ms);
  const mins = Math.floor(diff / 60000);
  if (mins < 1) return '刚刚';
  if (mins < 60) return `${mins}分钟前`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}小时前`;
  const d = new Date(Number(ms));
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  const h = String(d.getHours()).padStart(2, '0');
  const min = String(d.getMinutes()).padStart(2, '0');
  return `${m}-${day} ${h}:${min}`;
}

function formatTimeWithClock(ms) {
  if (!ms) return '尚未记录';
  const num = Number(ms);
  const d = new Date(num);
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  const h = String(d.getHours()).padStart(2, '0');
  const min = String(d.getMinutes()).padStart(2, '0');
  const diff = Date.now() - num;
  if (diff >= 0 && diff < 24 * 3600 * 1000) {
    return `${formatRelativeTime(num)} (${h}:${min})`;
  }
  return `${m}-${day} ${h}:${min}`;
}

function formatClockOnly(ms) {
  if (!ms) return '--:--';
  const d = new Date(Number(ms));
  const h = String(d.getHours()).padStart(2, '0');
  const min = String(d.getMinutes()).padStart(2, '0');
  return `${h}:${min}`;
}

module.exports = {
  CLOUD_ENV_ID,
  SUBSCRIBE_TEMPLATE_ID,
  CLOUD_POLL_INTERVAL_MIN,
  USE_MOCK_WHEN_NO_CLOUD,
  CATEGORIES,
  formatBytes,
  formatRelativeTime,
  formatTimeWithClock,
  formatClockOnly,
};
