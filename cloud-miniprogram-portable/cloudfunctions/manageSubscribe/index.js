const cloud = require('wx-server-sdk');

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const db = cloud.database();
const _ = db.command;

exports.main = async (event = {}) => {
  const { OPENID } = cloud.getWXContext();
  const action = event.action || 'getQuota';
  const templateId = event.templateId || process.env.SUBSCRIBE_TEMPLATE_ID || '';

  if (!OPENID) {
    return { ok: false, error: '未获取到用户 OPENID' };
  }

  if (action === 'addQuota') {
    if (!templateId) {
      return { ok: false, error: '未配置 SUBSCRIBE_TEMPLATE_ID' };
    }
    const count = Math.max(1, Number(event.count || 1));
    const preserveEnabled = Boolean(event.preserveEnabled);
    const res = await db
      .collection('wb_subscriptions')
      .where({ openid: OPENID, templateId })
      .limit(1)
      .get();

    if (res.data && res.data[0]) {
      const existing = res.data[0];
      const nextEnabled = preserveEnabled ? existing.enabled !== false : true;
      const updateData = {
        remaining: _.inc(count),
        updatedAt: db.serverDate(),
      };
      if (!preserveEnabled) {
        updateData.enabled = true;
      }
      await db
        .collection('wb_subscriptions')
        .doc(existing._id)
        .update({
          data: updateData,
        });
      return { ok: true, remaining: (existing.remaining || 0) + count, enabled: nextEnabled };
    }

    await db.collection('wb_subscriptions').add({
      data: {
        openid: OPENID,
        templateId,
        remaining: count,
        enabled: true,
        createdAt: db.serverDate(),
        updatedAt: db.serverDate(),
      },
    });
    return { ok: true, remaining: count, enabled: true };
  }

  if (action === 'setEnabled') {
    if (!templateId) {
      return { ok: false, error: '未配置 SUBSCRIBE_TEMPLATE_ID' };
    }
    const enabled = Boolean(event.enabled);
    const res = await db
      .collection('wb_subscriptions')
      .where({ openid: OPENID, templateId })
      .limit(1)
      .get();

    if (res.data && res.data[0]) {
      const existing = res.data[0];
      await db
        .collection('wb_subscriptions')
        .doc(existing._id)
        .update({
          data: {
            enabled,
            updatedAt: db.serverDate(),
          },
        });
      return { ok: true, enabled, remaining: existing.remaining || 0 };
    }

    await db.collection('wb_subscriptions').add({
      data: {
        openid: OPENID,
        templateId,
        remaining: 0,
        enabled,
        createdAt: db.serverDate(),
        updatedAt: db.serverDate(),
      },
    });
    return { ok: true, enabled, remaining: 0 };
  }

  // getQuota
  const query = { openid: OPENID };
  if (templateId) query.templateId = templateId;
  const res = await db.collection('wb_subscriptions').where(query).limit(1).get();
  const doc = res.data && res.data[0];
  return {
    ok: true,
    remaining: doc ? doc.remaining || 0 : 0,
    enabled: doc ? doc.enabled !== false : true,
    lastNotifiedAt: doc ? doc.lastNotifiedAt || null : null,
  };
};
