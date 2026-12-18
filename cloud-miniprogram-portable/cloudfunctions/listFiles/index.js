const cloud = require('wx-server-sdk');

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const db = cloud.database();
const _ = db.command;

exports.main = async (event = {}) => {
  const action = event.action || 'list';

  if (action === 'stats') {
    const [totalRes, unreadRes, metaRes, hbRes, pendingRes] = await Promise.all([
      db.collection('wb_files').count(),
      db.collection('wb_files').where({ isRead: false }).count(),
      db.collection('wb_sync_meta').doc('singleton').get().catch(() => ({ data: null })),
      db.collection('wb_sync_meta').doc('worker_heartbeat').get().catch(() => ({ data: null })),
      db.collection('ai_jobs').where({ status: _.in(['queued', 'running']) }).count().catch(() => ({ total: 0 })),
    ]);

    const cats = ['infographic', 'medical', 'meeting', 'report', 'archive'];
    const catCounts = {};
    for (const c of cats) {
      const r = await db.collection('wb_files').where({ category: c }).count();
      catCounts[c] = r.total || 0;
    }

    return {
      ok: true,
      total: totalRes.total || 0,
      unread: unreadRes.total || 0,
      pendingJobs: pendingRes.total || 0,
      categories: catCounts,
      syncMeta: metaRes.data || null,
      workerHeartbeat: hbRes.data || null,
    };
  }

  if (action === 'detail') {
    const fileId = event.fileId;
    if (!fileId) return { ok: false, error: '缺少 fileId' };
    const res = await db.collection('wb_files').where({ fileId }).limit(1).get();
    const doc = res.data && res.data[0];
    if (!doc) return { ok: false, error: '文件不存在' };

    let tempFileURL = '';
    if (doc.cloudFileId) {
      try {
        const tmp = await cloud.getTempFileURL({ fileList: [doc.cloudFileId] });
        tempFileURL = (tmp.fileList && tmp.fileList[0] && tmp.fileList[0].tempFileURL) || '';
      } catch (_) {
        tempFileURL = '';
      }
    }
    return { ok: true, file: doc, tempFileURL };
  }

  if (action === 'markRead') {
    const fileId = event.fileId;
    if (!fileId) return { ok: false, error: '缺少 fileId' };
    await db.collection('wb_files').where({ fileId }).update({ data: { isRead: true } });
    return { ok: true };
  }

  // 默认 list
  const category = event.category || 'all';
  const keyword = (event.keyword || '').trim();
  const page = Math.max(1, Number(event.page || 1));
  const pageSize = Math.min(50, Math.max(1, Number(event.pageSize || 20)));

  const query = {};
  if (category !== 'all') {
    query.category = category;
  }
  if (event.onlyNew) {
    query.isRead = false;
  }
  if (keyword) {
    query.name = db.RegExp({ regexp: keyword, options: 'i' });
  }

  const res = await db
    .collection('wb_files')
    .where(query)
    .orderBy('mtimeMs', 'desc')
    .skip((page - 1) * pageSize)
    .limit(pageSize)
    .get();

  return {
    ok: true,
    page,
    pageSize,
    files: res.data || [],
  };
};
