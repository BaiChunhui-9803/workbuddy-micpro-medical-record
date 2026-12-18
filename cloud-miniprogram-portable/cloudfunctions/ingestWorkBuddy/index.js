const cloud = require('wx-server-sdk');
const crypto = require('crypto');
const http = require('http');
const https = require('https');
const { URL } = require('url');

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const db = cloud.database();
const _ = db.command;

const MAX_UPLOAD_BYTES = 8 * 1024 * 1024;
const CATEGORY_LABELS = {
  infographic: '一图流 / 海报',
  medical: '病历 / 问诊',
  meeting: '会议纪要 / 日报',
  report: '文档 / 简报',
  archive: '数据 / 归档',
};

function safeFileName(name) {
  return String(name || 'file').replace(/[\\/:*?"<>|\s]+/g, '_');
}

function formatTimeCN(ms) {
  const d = new Date(ms || Date.now());
  const pad = (n) => String(n).padStart(2, '0');
  const utc8 = new Date(d.getTime() + 8 * 3600 * 1000);
  return `${utc8.getUTCFullYear()}-${pad(utc8.getUTCMonth() + 1)}-${pad(utc8.getUTCDate())} ${pad(utc8.getUTCHours())}:${pad(utc8.getUTCMinutes())}`;
}

function timingSafeMatch(provided, expected) {
  if (!provided || !expected) return false;
  const a = Buffer.from(String(provided), 'utf8');
  const b = Buffer.from(String(expected), 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function httpRequest(targetUrl, options = {}, bodyStr = null) {
  return new Promise((resolve, reject) => {
    const parsed = new URL(targetUrl);
    const lib = parsed.protocol === 'https:' ? https : http;
    const bodyBuf = bodyStr !== null && bodyStr !== undefined ? Buffer.from(String(bodyStr), 'utf8') : null;
    const headers = { ...(options.headers || {}) };
    if (bodyBuf && !headers['Content-Length'] && !headers['content-length']) {
      headers['Content-Length'] = bodyBuf.length;
    }
    const req = lib.request(
      parsed,
      {
        method: options.method || 'GET',
        headers,
        timeout: options.timeout || 15000,
      },
      (res) => {
        const chunks = [];
        let total = 0;
        res.on('data', (c) => {
          total += c.length;
          if (total <= MAX_UPLOAD_BYTES + 1024) {
            chunks.push(c);
          }
        });
        res.on('end', () => {
          if (total > MAX_UPLOAD_BYTES + 1024) {
            reject(new Error('文件超出 8MB 转存上限'));
            return;
          }
          resolve({ status: res.statusCode, body: Buffer.concat(chunks) });
        });
      }
    );
    req.on('timeout', () => req.destroy(new Error(`请求超时: ${targetUrl}`)));
    req.on('error', reject);
    if (bodyBuf) req.write(bodyBuf);
    req.end();
  });
}

function makeResponse(isHttp, statusCode, payload) {
  if (!isHttp) return payload;
  return {
    isBase64Encoded: false,
    statusCode,
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
    body: JSON.stringify(payload),
  };
}

function detectWebhookProvider(webhookUrl) {
  if (!webhookUrl) return 'none';
  try {
    const host = new URL(webhookUrl).hostname.toLowerCase();
    if (host.includes('feishu.cn') || host.includes('larksuite.com')) return 'feishu';
    if (host.includes('qyapi.weixin.qq.com')) return 'wecom';
    if (host.includes('oapi.dingtalk.com')) return 'dingtalk';
    return 'custom';
  } catch (_) {
    return 'custom';
  }
}

function buildWebhookPayload(webhookUrl, textContent, extraFiles = []) {
  const provider = detectWebhookProvider(webhookUrl);
  if (provider === 'feishu') {
    return {
      provider,
      body: JSON.stringify({
        msg_type: 'text',
        content: { text: textContent },
      }),
    };
  }
  return {
    provider,
    body: JSON.stringify({
      msgtype: 'text',
      text: { content: textContent },
      files: extraFiles,
    }),
  };
}

let cachedWxToken = { token: '', expiresAtMs: 0 };

async function getWxStableAccessToken(appid, secret) {
  if (cachedWxToken.token && Date.now() < cachedWxToken.expiresAtMs - 120000) {
    return cachedWxToken.token;
  }
  const res = await httpRequest(
    'https://api.weixin.qq.com/cgi-bin/stable_token',
    { method: 'POST', headers: { 'Content-Type': 'application/json; charset=utf-8' }, timeout: 8000 },
    JSON.stringify({ grant_type: 'client_credential', appid, secret, force_refresh: false })
  );
  const json = JSON.parse(res.body.toString('utf8'));
  if (!json.access_token) {
    const err = new Error(json.errmsg || 'stable_token failed');
    err.errCode = json.errcode;
    throw err;
  }
  cachedWxToken = {
    token: json.access_token,
    expiresAtMs: Date.now() + Number(json.expires_in || 7200) * 1000,
  };
  return cachedWxToken.token;
}

async function sendWeChatSubscribeMessage({ touser, templateId, page, data }) {
  const appid = process.env.WX_APPID || '';
  const secret = process.env.WX_APPSECRET || '';
  if (appid && secret) {
    const token = await getWxStableAccessToken(appid, secret);
    const res = await httpRequest(
      `https://api.weixin.qq.com/cgi-bin/message/subscribe/send?access_token=${encodeURIComponent(token)}`,
      { method: 'POST', headers: { 'Content-Type': 'application/json; charset=utf-8' }, timeout: 8000 },
      JSON.stringify({
        touser,
        template_id: templateId,
        page,
        data,
        miniprogram_state: process.env.WX_MP_STATE || 'developer',
      })
    );
    const json = JSON.parse(res.body.toString('utf8'));
    if (json.errcode && json.errcode !== 0) {
      const err = new Error(json.errmsg || 'subscribe send failed');
      err.errCode = json.errcode;
      throw err;
    }
    return json;
  }
  return cloud.openapi.subscribeMessage.send({ touser, templateId, page, data });
}

async function notifyNewFiles(newFiles) {
  if (!newFiles.length) return { sentWeChat: 0, webhookSent: false, webhookProvider: 'none' };

  const templateId = process.env.SUBSCRIBE_TEMPLATE_ID || '';
  const webhookUrl = process.env.FALLBACK_WEBHOOK_URL || '';
  const prefsRef = db.collection('wb_sync_meta').doc('notify_prefs');
  const prefsRes =
    prefsRef && typeof prefsRef.get === 'function'
      ? await prefsRef.get().catch(() => ({ data: null }))
      : { data: null };
  const prefs = prefsRes.data || null;
  const webhookEnabled = prefs ? prefs.webhookEnabled !== false : true;
  const webhookAlways =
    prefs && typeof prefs.webhookAlways === 'boolean'
      ? prefs.webhookAlways
      : process.env.WEBHOOK_ALWAYS === 'true';
  const latest = newFiles[0];
  const summaryTitle =
    newFiles.length === 1
      ? latest.name.slice(0, 20)
      : `${latest.name.slice(0, 14)} 等${newFiles.length}个文件`;

  let sentWeChat = 0;
  const wxErrors = [];
  if (templateId) {
    const subs = await db
      .collection('wb_subscriptions')
      .where({ templateId, remaining: _.gt(0) })
      .limit(20)
      .get();

    for (const sub of subs.data || []) {
      if (sub.enabled === false) continue;
      try {
        await sendWeChatSubscribeMessage({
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
          data: { remaining: _.inc(-1), lastNotifiedAt: db.serverDate() },
        });
      } catch (err) {
        const errCode = (err && (err.errCode || err.code)) || 'UNKNOWN';
        const errMsg = err ? String(err.message || err).slice(0, 200) : 'unknown';
        console.error('[wx_subscribe_err]', errCode, errMsg);
        wxErrors.push({ errCode, errMsg });
        if (errCode === 43101) {
          await db.collection('wb_subscriptions').doc(sub._id).update({
            data: { remaining: 0, lastError: '43101_refused' },
          });
        }
      }
    }
  }

  let webhookSent = false;
  const webhookProvider = detectWebhookProvider(webhookUrl);
  if (webhookUrl && webhookEnabled && (webhookAlways || sentWeChat === 0)) {
    try {
      const badge = latest.isArtifact
        ? `Skill 产物 · ${latest.skillName || 'AI'}`
        : 'WorkBuddy 云端资料库更新';
      const snippetLine = latest.snippet ? `\n摘要：${latest.snippet.slice(0, 90)}` : '';
      const textContent = `[${badge}] 新增 ${newFiles.length} 份文件\n最新：${latest.categoryLabel} | ${latest.name}\n时间：${formatTimeCN(latest.mtimeMs)}${snippetLine}`;
      const extraFiles = newFiles.slice(0, 5).map((f) => ({
        name: f.name,
        category: f.categoryLabel,
        mtime: f.mtime,
      }));
      const built = buildWebhookPayload(webhookUrl, textContent, extraFiles);
      const res = await httpRequest(
        webhookUrl,
        { method: 'POST', headers: { 'Content-Type': 'application/json; charset=utf-8' }, timeout: 8000 },
        built.body
      );
      webhookSent = res.status >= 200 && res.status < 300;
    } catch (_) {
      webhookSent = false;
    }
  }

  return { sentWeChat, wxErrors, webhookSent, webhookProvider };
}

const MEDICAL_SOURCE_RE = /(录音|转写|问诊|口述|病史|micpro|初诊录音)/i;
const MEDICAL_EXCLUDE_RE = /(模板|已生成病历|门诊病历_|住院病历_|_病历草稿)/i;
const TEXT_EXTS = new Set(['.md', '.txt', '.docx', '.json', 'md', 'txt', 'docx', 'json']);

async function triggerWorkerWake(reason, jobId) {
  const wakeUrl = process.env.WORKER_WAKE_URL || '';
  const token = process.env.INGEST_TOKEN || '';
  if (!wakeUrl) return { attempted: false, ok: false };
  try {
    const payload = JSON.stringify({ reason, jobId, ts: Date.now() });
    const res = await httpRequest(
      wakeUrl,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        timeout: 3000,
      },
      payload
    );
    return { attempted: true, ok: res.status >= 200 && res.status < 300, status: res.status };
  } catch (err) {
    return { attempted: true, ok: false, error: String(err.message || err).slice(0, 120) };
  }
}

async function maybeAutoEnqueueJob(docData) {
  if (process.env.AUTO_ENQUEUE_SKILLS === 'false') return null;
  if (!docData || docData.isArtifact || docData.artifactOfJobId) return null;
  if (MEDICAL_EXCLUDE_RE.test(docData.name)) return null;
  if (!MEDICAL_SOURCE_RE.test(docData.name)) return null;
  if (!TEXT_EXTS.has((docData.ext || '').toLowerCase())) return null;

  const skillName = 'medical-record';
  const dedupKey = `${docData.fileId}:${docData.versionHash}:${skillName}`;
  const existed = await db.collection('ai_jobs').where({ dedupKey }).limit(1).get();
  if (existed.data && existed.data.length > 0) return null;

  const jobId = `job_${crypto.randomBytes(8).toString('hex')}`;
  const template = /(住院|入院)/.test(docData.name) ? 'inpatient' : 'outpatient';
  await db.collection('ai_jobs').add({
    data: {
      jobId,
      dedupKey,
      skillName,
      skillLabel: '病历自动生成 (medical-record)',
      status: 'queued',
      trigger: 'auto_ingest',
      params: { template },
      sourceFileId: docData.fileId,
      sourceName: docData.name,
      sourceExt: docData.ext,
      sourceCloudFileId: docData.cloudFileId || '',
      sourcePreviewText: (docData.previewText || '').slice(0, 12000),
      workerId: '',
      artifactFileId: '',
      artifactName: '',
      error: '',
      createdAtMs: Date.now(),
      createdAt: db.serverDate(),
      claimedAtMs: 0,
      finishedAtMs: 0,
    },
  });
  return jobId;
}

exports.main = async (event = {}) => {
  const isHttp = typeof event.httpMethod === 'string' || typeof event.headers === 'object';
  const method = String(event.httpMethod || 'POST').toUpperCase();
  const qs = event.queryStringParameters || {};
  const headers = event.headers || {};

  const expected = process.env.INGEST_TOKEN || '';
  const authHeader = headers.authorization || headers.Authorization || '';
  const provided = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : (event.token || '');

  if (!timingSafeMatch(provided, expected)) {
    return makeResponse(isHttp, 401, { ok: false, error: 'Unauthorized' });
  }

  // GET: 健康检查或获取云端已入库文件指纹（供无状态 WorkBuddy 云端沙箱去重）
  if (method === 'GET') {
    const action = qs.action || event.action || 'knownIds';
    if (action === 'health') {
      return makeResponse(isHttp, 200, {
        ok: true,
        mode: 'cloud_push',
        now: new Date().toISOString(),
      });
    }

    const res = await db
      .collection('wb_files')
      .orderBy('mtimeMs', 'desc')
      .limit(200)
      .get();
    const known = {};
    for (const doc of res.data || []) {
      if (doc.fileId) known[doc.fileId] = doc.versionHash || '';
    }
    return makeResponse(isHttp, 200, {
      ok: true,
      count: Object.keys(known).length,
      known,
      categories: Object.entries(CATEGORY_LABELS).map(([id, label]) => ({ id, label })),
    });
  }

  // POST: 接收单个 file 或批量 files
  let bodyObj = event;
  if (typeof event.body === 'string') {
    try {
      const raw = event.isBase64Encoded ? Buffer.from(event.body, 'base64').toString('utf8') : event.body;
      bodyObj = JSON.parse(raw);
    } catch (_) {
      return makeResponse(isHttp, 400, { ok: false, error: 'Invalid JSON body' });
    }
  }

  const incoming = Array.isArray(bodyObj.files)
    ? bodyObj.files
    : bodyObj.file
      ? [bodyObj.file]
      : [];

  if (incoming.length === 0) {
    return makeResponse(isHttp, 400, { ok: false, error: 'Missing file or files payload' });
  }

  const newFiles = [];
  let updatedCount = 0;
  let skippedCount = 0;
  let enqueuedJobs = 0;

  for (const rawFile of incoming) {
    if (!rawFile || !rawFile.name) continue;
    const name = String(rawFile.name);
    const session = String(rawFile.session || 'WorkBuddy/Cloud');
    const ext = String(rawFile.ext || (name.includes('.') ? '.' + name.split('.').pop() : '')).toLowerCase();
    const category = CATEGORY_LABELS[rawFile.category] ? rawFile.category : 'report';
    const categoryLabel = rawFile.categoryLabel || CATEGORY_LABELS[category];

    const fileId =
      rawFile.fileId ||
      crypto.createHash('sha256').update(`${session}/${name}`).digest('hex').slice(0, 20);

    const previewTextInput = rawFile.previewText || rawFile.content || '';
    const contentB64 = rawFile.contentBase64 || '';
    const mtimeMs = Number(rawFile.mtimeMs || (rawFile.mtime ? Date.parse(rawFile.mtime) : Date.now())) || Date.now();
    const size = Number(rawFile.size || (contentB64 ? Buffer.byteLength(contentB64, 'base64') : Buffer.byteLength(previewTextInput, 'utf8')));

    const versionHash =
      rawFile.versionHash ||
      crypto
        .createHash('sha1')
        .update(`${fileId}:${size}:${Math.floor(mtimeMs / 1000)}:${previewTextInput.slice(0, 128)}`)
        .digest('hex')
        .slice(0, 16);

    const existing = await db.collection('wb_files').where({ fileId }).limit(1).get();
    const oldDoc = existing.data && existing.data[0];
    if (oldDoc && oldDoc.versionHash === versionHash) {
      skippedCount += 1;
      continue;
    }

    let cloudFileId = oldDoc ? oldDoc.cloudFileId || '' : '';
    let previewText = previewTextInput || rawFile.snippet || '';

    if (contentB64) {
      const buf = Buffer.from(contentB64, 'base64');
      if (buf.length <= MAX_UPLOAD_BYTES) {
        const cloudPath = `wb_vault/${category}/${fileId}_${safeFileName(name)}`;
        const up = await cloud.uploadFile({ cloudPath, fileContent: buf });
        cloudFileId = up.fileID;
        if (!previewText && ['.md', '.txt', '.json', '.csv'].includes(ext) && buf.length <= 256 * 1024) {
          previewText = buf.toString('utf8').slice(0, 12000);
        }
      }
    } else if (rawFile.sourceUrl && String(rawFile.sourceUrl).startsWith('https://')) {
      try {
        const dl = await httpRequest(rawFile.sourceUrl, { timeout: 20000 });
        if (dl.status === 200 && dl.body.length <= MAX_UPLOAD_BYTES) {
          const cloudPath = `wb_vault/${category}/${fileId}_${safeFileName(name)}`;
          const up = await cloud.uploadFile({ cloudPath, fileContent: dl.body });
          cloudFileId = up.fileID;
          if (!previewText && ['.md', '.txt', '.json', '.csv'].includes(ext) && dl.body.length <= 256 * 1024) {
            previewText = dl.body.toString('utf8').slice(0, 12000);
          }
        }
      } catch (_) {}
    }

    const isImage =
      typeof rawFile.isImage === 'boolean'
        ? rawFile.isImage
        : ['.png', '.jpg', '.jpeg', '.webp', '.gif'].includes(ext);

    const snippet =
      rawFile.snippet ||
      (previewText ? previewText.replace(/\s+/g, ' ').trim().slice(0, 220) : '');

    const isArtifact = Boolean(rawFile.isArtifact);
    const skillName = String(rawFile.skillName || '');
    const artifactOfJobId = String(rawFile.artifactOfJobId || '');
    const sourceFileId = String(rawFile.sourceFileId || '');

    const docData = {
      fileId,
      versionHash,
      name,
      category,
      categoryLabel,
      ext,
      size,
      mtime: rawFile.mtime || new Date(mtimeMs).toISOString(),
      mtimeMs,
      session,
      isImage,
      isArtifact,
      skillName,
      artifactOfJobId,
      sourceFileId,
      snippet,
      previewText: previewText.slice(0, 12000),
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

    const jobId = await maybeAutoEnqueueJob(docData);
    if (jobId) {
      enqueuedJobs += 1;
      await triggerWorkerWake('auto_enqueue', jobId);
    }
  }

  const notify = await notifyNewFiles(newFiles);

  await db.collection('wb_sync_meta').doc('singleton').set({
    data: {
      mode: 'cloud_push',
      status: 'ok',
      lastSyncAt: db.serverDate(),
      lastSyncMs: Date.now(),
      newCount: newFiles.length,
      updatedCount,
      skippedCount,
      enqueuedJobs,
      lastError: '',
    },
  });

  return makeResponse(isHttp, 200, {
    ok: true,
    newCount: newFiles.length,
    updatedCount,
    skippedCount,
    enqueuedJobs,
    notify,
  });
};

exports._test = { detectWebhookProvider, buildWebhookPayload };
