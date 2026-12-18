const cloud = require('wx-server-sdk');
const http = require('http');
const https = require('https');
const { URL } = require('url');

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const db = cloud.database();
const _ = db.command;

const MAX_CLOUD_UPLOAD_BYTES = 8 * 1024 * 1024; // 云函数单次转存上限 8MB

function httpRequest(targetUrl, options = {}, bodyStr = null) {
  return new Promise((resolve, reject) => {
    const parsed = new URL(targetUrl);
    const lib = parsed.protocol === 'https:' ? https : http;
    const req = lib.request(
      parsed,
      {
        method: options.method || 'GET',
        headers: options.headers || {},
        timeout: options.timeout || 15000,
      },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          resolve({
            status: res.statusCode,
            headers: res.headers,
            body: Buffer.concat(chunks),
          });
        });
      }
    );
    req.on('timeout', () => {
      req.destroy(new Error(`请求超时: ${targetUrl}`));
    });
    req.on('error', reject);
    if (bodyStr) req.write(bodyStr);
    req.end();
  });
}

function safeFileName(name) {
  return String(name || 'file').replace(/[\\/:*?"<>|\s]+/g, '_');
}

function formatTimeCN(isoOrMs) {
  const d = new Date(isoOrMs || Date.now());
  const pad = (n) => String(n).padStart(2, '0');
  const utc8 = new Date(d.getTime() + 8 * 3600 * 1000);
  return `${utc8.getUTCFullYear()}-${pad(utc8.getUTCMonth() + 1)}-${pad(utc8.getUTCDate())} ${pad(utc8.getUTCHours())}:${pad(utc8.getUTCMinutes())}`;
}

async function notifyNewFiles(newFiles) {
  if (!newFiles.length) return { sentWeChat: 0, webhookSent: false };

  const templateId = process.env.SUBSCRIBE_TEMPLATE_ID || '';
  const webhookUrl = process.env.FALLBACK_WEBHOOK_URL || '';
  const webhookAlways = process.env.WEBHOOK_ALWAYS === 'true';
  const latest = newFiles[0];
  const summaryTitle =
    newFiles.length === 1
      ? latest.name.slice(0, 20)
      : `${latest.name.slice(0, 14)} 等${newFiles.length}个文件`;

  let sentWeChat = 0;

  if (templateId) {
    const subs = await db
      .collection('wb_subscriptions')
      .where({ templateId, remaining: _.gt(0) })
      .limit(20)
      .get();

    for (const sub of subs.data) {
      try {
        await cloud.openapi.subscribeMessage.send({
          touser: sub.openid,
          templateId,
          page: `pages/detail/detail?fileId=${latest.fileId}`,
          data: {
            thing3: { value: summaryTitle },
            thing11: { value: (latest.categoryLabel || '资料更新').slice(0, 20) },
            time5: { value: formatTimeCN(latest.mtimeMs) },
          },
        });
        sentWeChat += 1;
        await db.collection('wb_subscriptions').doc(sub._id).update({
          data: {
            remaining: _.inc(-1),
            lastNotifiedAt: db.serverDate(),
          },
        });
      } catch (err) {
        const errCode = err && (err.errCode || err.code);
        if (errCode === 43101) {
          await db.collection('wb_subscriptions').doc(sub._id).update({
            data: { remaining: 0, lastError: '43101_refused' },
          });
        }
      }
    }
  }

  let webhookSent = false;
  if (webhookUrl && (webhookAlways || sentWeChat === 0)) {
    try {
      const payload = JSON.stringify({
        msgtype: 'text',
        text: {
          content: `[WorkBuddy 资料库更新] 新增 ${newFiles.length} 个文件\n最新：${latest.categoryLabel} | ${latest.name}\n时间：${formatTimeCN(latest.mtimeMs)}`,
        },
        files: newFiles.slice(0, 5).map((f) => ({
          name: f.name,
          category: f.categoryLabel,
          mtime: f.mtime,
        })),
      });
      await httpRequest(
        webhookUrl,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json; charset=utf-8' },
          timeout: 8000,
        },
        payload
      );
      webhookSent = true;
    } catch (_) {
      webhookSent = false;
    }
  }

  return { sentWeChat, webhookSent };
}

exports.main = async (event = {}) => {
  const bridgeBase = (process.env.BRIDGE_BASE_URL || '').replace(/\/+$/, '');
  const bridgeToken = process.env.BRIDGE_TOKEN || '';

  if (!bridgeBase || !bridgeToken) {
    return {
      ok: false,
      error: '缺少云函数环境变量 BRIDGE_BASE_URL 或 BRIDGE_TOKEN（请先在微信云开发控制台配置）',
    };
  }

  if (event.action === 'health') {
    try {
      const res = await httpRequest(`${bridgeBase}/health`, { timeout: 8000 });
      const info = JSON.parse(res.body.toString('utf8'));
      return { ok: res.status === 200 && info.ok, bridgeBase, bridgeHealth: info };
    } catch (err) {
      return { ok: false, bridgeBase, error: err.message };
    }
  }

  const startedAt = Date.now();
  try {
    const listRes = await httpRequest(`${bridgeBase}/api/files?limit=60`, {
      headers: { Authorization: `Bearer ${bridgeToken}` },
      timeout: 15000,
    });

    if (listRes.status !== 200) {
      throw new Error(`网桥返回异常状态码 ${listRes.status}: ${listRes.body.toString('utf8').slice(0, 200)}`);
    }

    const parsed = JSON.parse(listRes.body.toString('utf8'));
    const remoteFiles = Array.isArray(parsed.files) ? parsed.files : [];
    const newFiles = [];
    let updatedCount = 0;

    for (const f of remoteFiles) {
      const existing = await db.collection('wb_files').where({ fileId: f.fileId }).limit(1).get();
      const oldDoc = existing.data && existing.data[0];

      if (oldDoc && oldDoc.versionHash === f.versionHash) {
        continue;
      }

      let cloudFileId = oldDoc ? oldDoc.cloudFileId || '' : '';
      let previewText = f.snippet || '';

      if (f.size <= MAX_CLOUD_UPLOAD_BYTES) {
        try {
          const binRes = await httpRequest(`${bridgeBase}/api/file/${f.fileId}`, {
            headers: { Authorization: `Bearer ${bridgeToken}` },
            timeout: 20000,
          });
          if (binRes.status === 200) {
            const cloudPath = `wb_vault/${f.category}/${f.fileId}_${safeFileName(f.name)}`;
            const up = await cloud.uploadFile({
              cloudPath,
              fileContent: binRes.body,
            });
            cloudFileId = up.fileID;

            if (['.md', '.txt', '.json', '.csv'].includes(f.ext) && binRes.body.length <= 256 * 1024) {
              previewText = binRes.body.toString('utf8').slice(0, 12000);
            }
          }
        } catch (_) {
          // 下载单文件失败不阻断其它文件元信息入库
        }
      }

      const docData = {
        fileId: f.fileId,
        versionHash: f.versionHash,
        name: f.name,
        category: f.category,
        categoryLabel: f.categoryLabel,
        ext: f.ext,
        size: f.size,
        mtime: f.mtime,
        mtimeMs: f.mtimeMs,
        session: f.session,
        isImage: !!f.isImage,
        snippet: f.snippet || '',
        previewText,
        cloudFileId,
        isRead: false,
        syncedAt: db.serverDate(),
      };

      if (oldDoc) {
        await db.collection('wb_files').doc(oldDoc._id).update({ data: docData });
        updatedCount += 1;
      } else {
        docData.createdAt = db.serverDate();
        await db.collection('wb_files').add({ data: docData });
        newFiles.push(docData);
      }
    }

    const notifyRes = await notifyNewFiles(newFiles);

    await db.collection('wb_sync_meta').doc('singleton').set({
      data: {
        status: 'ok',
        lastSyncAt: db.serverDate(),
        lastSyncMs: Date.now(),
        durationMs: Date.now() - startedAt,
        scannedCount: remoteFiles.length,
        newCount: newFiles.length,
        updatedCount,
        lastError: '',
      },
    });

    return {
      ok: true,
      scanned: remoteFiles.length,
      newCount: newFiles.length,
      updatedCount,
      notify: notifyRes,
    };
  } catch (err) {
    await db.collection('wb_sync_meta').doc('singleton').set({
      data: {
        status: 'error',
        lastSyncAt: db.serverDate(),
        lastSyncMs: Date.now(),
        lastError: err.message,
      },
    }).catch(() => {});

    return { ok: false, error: err.message };
  }
};
