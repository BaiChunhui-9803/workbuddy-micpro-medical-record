const cloud = require('wx-server-sdk');
const crypto = require('crypto');
const http = require('http');
const https = require('https');
const { URL } = require('url');

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const db = cloud.database();
const _ = db.command;

const MAX_UPLOAD_BYTES = 8 * 1024 * 1024;
const STALE_CLAIM_MS = 15 * 60 * 1000;
const WORKER_ONLINE_TTL_MS = 5 * 60 * 1000;
const CLOUD_WORKER_ONLINE_TTL_MS = 45 * 60 * 1000;

const MEDICAL_SOURCE_RE = /(录音|转写|问诊|口述|病史|micpro|初诊录音)/i;
const MEDICAL_EXCLUDE_RE = /(模板|已生成病历|门诊病历_|住院病历_|_病历草稿|提示词|hub_sync|medical-record)/i;
const TEXT_EXTS = new Set(['', '.md', '.txt', '.docx', '.json']);

const SKILL_SPECS = {
  'medical-record': [
    '【病历生成规范 (medical-record)】',
    '1. 输出格式：纯文本，严格使用中文方括号小节，严禁使用 **、###、``` 代码块等 Markdown 符号。',
    '2. 门诊病历固定 8 小节：【接诊编号 / 时间】【主诉】【现病史】【既往史】【过敏史】【体格检查 / 辅助检查】【初步诊断】【处理意见】。',
    '3. 若文件名或派单参数指定住院/入院（template=inpatient），额外追加 3 小节：【入院诊断】【住院诊疗计划】【病情告知与风险提示】。',
    '4. 内容要求：严格区分医生与患者表述，剔除寒暄口语；禁止编造原文未提及的检查数值或结论，缺失项标注「未提及/待完善」。',
    '5. 文末固定附一行：说明：本病历由AI根据问诊录音逐字稿整理，仅供医生核对后录入病历系统。',
  ].join('\n'),
};

const CATEGORY_LABELS = {
  infographic: '一图流 / 海报',
  medical: '病历 / 问诊',
  meeting: '会议纪要 / 日报',
  report: '文档 / 简报',
  archive: '数据 / 归档',
};

const BUILTIN_ROUTES = [
  {
    skillName: 'medical-record',
    label: '问诊 / 录音 → 标准纯文本病历',
    triggerDesc: '匹配 *录音*、*转写*、*问诊*、*口述*、*病史*、*micpro*；自动跳过模板与已完成病历产物',
    outputCategory: 'medical',
    enabled: true,
  },
];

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

function httpPostJson(targetUrl, bodyStr) {
  return new Promise((resolve, reject) => {
    const parsed = new URL(targetUrl);
    const lib = parsed.protocol === 'https:' ? https : http;
    const bodyBuf = Buffer.from(String(bodyStr || ''), 'utf8');
    const req = lib.request(
      parsed,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          'Content-Length': bodyBuf.length,
        },
        timeout: 8000,
      },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          resolve({ status: res.statusCode, body: Buffer.concat(chunks).toString('utf8') });
        });
      }
    );
    req.on('timeout', () => req.destroy(new Error(`请求超时: ${targetUrl}`)));
    req.on('error', reject);
    req.write(bodyBuf);
    req.end();
  });
}

let cachedWxToken = { token: '', expiresAtMs: 0 };

async function getWxStableAccessToken(appid, secret) {
  if (cachedWxToken.token && Date.now() < cachedWxToken.expiresAtMs - 120000) {
    return cachedWxToken.token;
  }
  const res = await httpPostJson(
    'https://api.weixin.qq.com/cgi-bin/stable_token',
    JSON.stringify({ grant_type: 'client_credential', appid, secret, force_refresh: false })
  );
  const json = JSON.parse(res.body);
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
    const res = await httpPostJson(
      `https://api.weixin.qq.com/cgi-bin/message/subscribe/send?access_token=${encodeURIComponent(token)}`,
      JSON.stringify({
        touser,
        template_id: templateId,
        page,
        data,
        miniprogram_state: process.env.WX_MP_STATE || 'developer',
      })
    );
    const json = JSON.parse(res.body);
    if (json.errcode && json.errcode !== 0) {
      const err = new Error(json.errmsg || 'subscribe send failed');
      err.errCode = json.errcode;
      throw err;
    }
    return json;
  }
  return cloud.openapi.subscribeMessage.send({ touser, templateId, page, data });
}

async function sendDualNotification({ title, categoryLabel, mtimeMs, page, textContent, extraFiles = [] }) {
  const templateId = process.env.SUBSCRIBE_TEMPLATE_ID || '';
  const webhookUrl = process.env.FALLBACK_WEBHOOK_URL || '';
  const prefsRes = await db.collection('wb_sync_meta').doc('notify_prefs').get().catch(() => ({ data: null }));
  const prefs = prefsRes.data || null;
  const webhookEnabled = prefs ? prefs.webhookEnabled !== false : true;
  const webhookAlways =
    prefs && typeof prefs.webhookAlways === 'boolean'
      ? prefs.webhookAlways
      : process.env.WEBHOOK_ALWAYS === 'true';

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
          page: page || 'pages/index/index',
          data: {
            thing3: { value: String(title || '资料更新').slice(0, 20) },
            thing11: { value: String(categoryLabel || 'Skill 产物').slice(0, 20) },
            time5: { value: formatTimeCN(mtimeMs) },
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
  let webhookDetail = '';
  const webhookProvider = detectWebhookProvider(webhookUrl);
  if (webhookUrl && webhookEnabled && (webhookAlways || sentWeChat === 0)) {
    try {
      const built = buildWebhookPayload(webhookUrl, textContent, extraFiles);
      const res = await httpPostJson(webhookUrl, built.body);
      webhookSent = res.status >= 200 && res.status < 300;
      webhookDetail = res.body.slice(0, 200);
    } catch (err) {
      webhookSent = false;
      webhookDetail = err.message;
    }
  }

  return { sentWeChat, wxErrors, webhookSent, webhookProvider, webhookDetail };
}

async function triggerWorkerWake(reason, jobId) {
  const wakeUrl = process.env.WORKER_WAKE_URL || '';
  const token = process.env.INGEST_TOKEN || '';
  if (!wakeUrl) return { attempted: false, ok: false };
  try {
    const res = await new Promise((resolve, reject) => {
      const parsed = new URL(wakeUrl);
      const lib = parsed.protocol === 'https:' ? https : http;
      const bodyBuf = Buffer.from(JSON.stringify({ reason, jobId, ts: Date.now() }), 'utf8');
      const req = lib.request(
        parsed,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json; charset=utf-8',
            'Content-Length': bodyBuf.length,
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
          },
          timeout: 3000,
        },
        (r) => {
          const chunks = [];
          r.on('data', (c) => chunks.push(c));
          r.on('end', () => resolve({ status: r.statusCode, body: Buffer.concat(chunks).toString('utf8') }));
        }
      );
      req.on('timeout', () => req.destroy(new Error('wake timeout')));
      req.on('error', reject);
      req.write(bodyBuf);
      req.end();
    });
    return { attempted: true, ok: res.status >= 200 && res.status < 300, status: res.status };
  } catch (err) {
    return { attempted: true, ok: false, error: String(err.message || err).slice(0, 120) };
  }
}

async function getJobCounts() {
  const statuses = ['queued', 'running', 'done', 'failed'];
  const counts = {};
  for (const s of statuses) {
    const r = await db.collection('ai_jobs').where({ status: s }).count().catch(() => ({ total: 0 }));
    counts[s] = r.total || 0;
  }
  return counts;
}

async function upsertWorkerHeartbeat({ workerId, host, osName, skills, mode }) {
  const nowMs = Date.now();
  await db.collection('wb_sync_meta').doc('worker_heartbeat').set({
    data: {
      workerId,
      host,
      os: osName,
      skills,
      mode,
      lastSeenMs: nowMs,
      updatedAt: db.serverDate(),
    },
  });
  return nowMs;
}

async function recoverAndClaimJob(workerId, skillFilter) {
  const staleBefore = Date.now() - STALE_CLAIM_MS;
  const staleRes = await db
    .collection('ai_jobs')
    .where({ status: 'running', claimedAtMs: _.lt(staleBefore) })
    .limit(10)
    .get();
  for (const stale of staleRes.data || []) {
    await db.collection('ai_jobs').doc(stale._id).update({
      data: { status: 'queued', workerId: '', claimedAtMs: 0 },
    });
  }

  const query = { status: 'queued' };
  if (skillFilter && skillFilter.length > 0) {
    query.skillName = _.in(skillFilter);
  }

  const res = await db
    .collection('ai_jobs')
    .where(query)
    .orderBy('createdAtMs', 'asc')
    .limit(1)
    .get();

  const job = res.data && res.data[0];
  if (!job) return null;

  const claimedAtMs = Date.now();
  await db.collection('ai_jobs').doc(job._id).update({
    data: {
      status: 'running',
      workerId,
      claimedAtMs,
      claimedAt: db.serverDate(),
    },
  });

  let sourceTempUrl = '';
  if (job.sourceCloudFileId) {
    try {
      const tmp = await cloud.getTempFileURL({ fileList: [job.sourceCloudFileId] });
      sourceTempUrl = (tmp.fileList && tmp.fileList[0] && tmp.fileList[0].tempFileURL) || '';
    } catch (_) {
      sourceTempUrl = '';
    }
  }

  return {
    ...job,
    status: 'running',
    workerId,
    claimedAtMs,
    sourceTempUrl,
  };
}

exports.main = async (event = {}) => {
  const isHttp = typeof event.httpMethod === 'string' || typeof event.headers === 'object';
  const method = String(event.httpMethod || '').toUpperCase();
  const qs = event.queryStringParameters || {};
  const headers = event.headers || {};

  let bodyObj = {};
  if (isHttp) {
    const expected = process.env.INGEST_TOKEN || '';
    const authHeader = headers.authorization || headers.Authorization || '';
    const provided = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : (event.token || '');
    if (!timingSafeMatch(provided, expected)) {
      return makeResponse(true, 401, { ok: false, error: 'Unauthorized' });
    }
    if (method === 'POST' && typeof event.body === 'string' && event.body.trim()) {
      try {
        const raw = event.isBase64Encoded ? Buffer.from(event.body, 'base64').toString('utf8') : event.body;
        bodyObj = JSON.parse(raw);
      } catch (_) {
        return makeResponse(true, 400, { ok: false, error: 'Invalid JSON body' });
      }
    } else if (typeof event.body === 'object' && event.body !== null) {
      bodyObj = event.body;
    }
  } else {
    bodyObj = event;
  }

  const action = qs.action || bodyObj.action || event.action || (isHttp && method === 'GET' ? 'health' : 'listJobs');

  // ---------- HTTP Worker & Health 接口 ----------
  if (action === 'health') {
    const counts = await getJobCounts();
    return makeResponse(isHttp, 200, {
      ok: true,
      service: 'pipelineHub',
      counts,
      now: new Date().toISOString(),
    });
  }

  if (action === 'heartbeat') {
    const workerId = String(bodyObj.workerId || 'cloud-worker');
    const host = String(bodyObj.host || 'unknown');
    const osName = String(bodyObj.os || 'unknown');
    const skills = Array.isArray(bodyObj.skills) ? bodyObj.skills : ['medical-record'];
    const mode = String(bodyObj.mode || 'poll');
    const nowMs = await upsertWorkerHeartbeat({ workerId, host, osName, skills, mode });
    return makeResponse(isHttp, 200, { ok: true, workerId, lastSeenMs: nowMs });
  }

  if (action === 'claimJob') {
    const workerId = String(qs.workerId || bodyObj.workerId || 'cloud-worker');
    const skillsStr = String(qs.skills || bodyObj.skills || '');
    const skillFilter = skillsStr
      ? skillsStr.split(',').map((s) => s.trim()).filter(Boolean)
      : null;

    const job = await recoverAndClaimJob(workerId, skillFilter);
    return makeResponse(isHttp, 200, { ok: true, job });
  }

  if (action === 'cloudCheck') {
    const workerId = String(bodyObj.workerId || 'wb-cloud-cron');
    const host = String(bodyObj.host || 'WorkBuddy-Cloud');
    const osName = String(bodyObj.os || 'Ubuntu24-Cubebox');
    const candidates = Array.isArray(bodyObj.candidates) ? bodyObj.candidates : [];

    await upsertWorkerHeartbeat({
      workerId,
      host,
      osName,
      skills: ['medical-record'],
      mode: 'cloud_stateless',
    });

    const claimedJob = await recoverAndClaimJob(workerId, ['medical-record']);

    const filesRes = await db
      .collection('wb_files')
      .orderBy('mtimeMs', 'desc')
      .limit(200)
      .get();
    const knownSet = new Set();
    for (const doc of filesRes.data || []) {
      if (doc.fileId) knownSet.add(doc.fileId);
    }

    const newFiles = [];
    for (const c of candidates) {
      if (!c) continue;
      const nodeId = String(c.node_id || c.nodeId || c.id || '').trim();
      const name = String(c.name || c.title || '').trim();
      if (!nodeId || !name) continue;
      const extDotIdx = name.lastIndexOf('.');
      const ext = extDotIdx >= 0 ? name.slice(extDotIdx).toLowerCase() : '';
      const isAllowedExt = TEXT_EXTS.has(ext) || (ext !== '' && !/^\.[a-z0-9]{1,6}$/i.test(ext));
      if (!isAllowedExt) continue;
      if (!MEDICAL_SOURCE_RE.test(name) || MEDICAL_EXCLUDE_RE.test(name)) continue;

      const targetFileId = `art_library_${nodeId}`;
      if (knownSet.has(targetFileId) || knownSet.has(`art_${nodeId}`)) continue;

      const template = /(住院|入院)/.test(name) ? 'inpatient' : 'outpatient';
      const stem = extDotIdx > 0 && TEXT_EXTS.has(ext) && ext !== '' ? name.slice(0, extDotIdx) : name;
      const outputName = `${template === 'inpatient' ? '住院病历_' : '门诊病历_'}${stem}.md`;

      newFiles.push({
        node_id: nodeId,
        name,
        skillName: 'medical-record',
        template,
        outputName,
        targetFileId,
        sourceFileId: `library_${nodeId}`,
      });
    }

    const hasWork = newFiles.length > 0 || Boolean(claimedJob);
    if (!hasWork) {
      return makeResponse(isHttp, 200, {
        ok: true,
        has_work: false,
        checked: candidates.length,
        knownCount: knownSet.size,
      });
    }

    return makeResponse(isHttp, 200, {
      ok: true,
      has_work: true,
      checked: candidates.length,
      knownCount: knownSet.size,
      new_files: newFiles,
      job: claimedJob || null,
      skill_specs: {
        'medical-record': SKILL_SPECS['medical-record'],
      },
      submit_guide:
        '对每个 new_files 读取正文并按 skill_specs 生成纯文本病历后 POST 本接口：{"action":"cloudSubmit","node_id":"<node_id>","name":"<outputName>","previewText":"<完整纯文本病历>"}；若有 job 则 POST {"action":"completeJob","jobId":"<jobId>","workerId":"' +
        workerId +
        '","artifact":{"name":"<输出文件名>","category":"medical","categoryLabel":"病历 / 问诊","ext":".md","previewText":"<完整纯文本病历>"}}',
    });
  }

  if (action === 'cloudSubmit') {
    const nodeId = String(bodyObj.node_id || bodyObj.nodeId || '').trim();
    const name = String(bodyObj.name || '').trim();
    const previewText = String(bodyObj.previewText || bodyObj.content || '');
    if (!nodeId || !name || !previewText.trim()) {
      return makeResponse(isHttp, 400, {
        ok: false,
        error: 'Missing node_id, name, or non-empty previewText',
      });
    }

    const fileId = `art_library_${nodeId}`;
    const existedRes = await db.collection('wb_files').where({ fileId }).limit(1).get();
    const existing = existedRes.data && existedRes.data[0];
    if (existing && String(existing.previewText || '').trim()) {
      return makeResponse(isHttp, 200, {
        ok: true,
        skipped: true,
        newCount: 0,
        fileId,
      });
    }

    const ext = String(bodyObj.ext || (name.includes('.') ? '.' + name.split('.').pop() : '.md')).toLowerCase();
    const category = CATEGORY_LABELS[bodyObj.category] ? bodyObj.category : 'medical';
    const categoryLabel = bodyObj.categoryLabel || CATEGORY_LABELS[category];
    const skillName = String(bodyObj.skillName || 'medical-record');
    const session = String(bodyObj.session || 'WorkBuddy/Cloud-Cron');
    const mtimeMs = Date.now();
    const size = Buffer.byteLength(previewText, 'utf8');
    const versionHash = crypto
      .createHash('sha1')
      .update(`${fileId}:${size}:${Math.floor(mtimeMs / 1000)}:${previewText.slice(0, 128)}`)
      .digest('hex')
      .slice(0, 16);
    const snippet = previewText.replace(/\s+/g, ' ').trim().slice(0, 220);

    const docData = {
      fileId,
      versionHash,
      name,
      category,
      categoryLabel,
      ext,
      size,
      mtime: new Date(mtimeMs).toISOString(),
      mtimeMs,
      session,
      isImage: false,
      isArtifact: true,
      skillName,
      artifactOfJobId: '',
      sourceFileId: `library_${nodeId}`,
      snippet,
      previewText: previewText.slice(0, 12000),
      cloudFileId: '',
      isRead: false,
      syncedAt: db.serverDate(),
    };

    if (existing) {
      await db.collection('wb_files').doc(existing._id).update({ data: docData });
    } else {
      docData.createdAt = db.serverDate();
      await db.collection('wb_files').add({ data: docData });
    }

    await db.collection('wb_sync_meta').doc('singleton').set({
      data: {
        mode: 'cloud_push',
        status: 'ok',
        lastSyncAt: db.serverDate(),
        lastSyncMs: mtimeMs,
        newCount: 1,
        updatedCount: existing ? 1 : 0,
        skippedCount: 0,
        enqueuedJobs: 0,
        lastError: '',
      },
    });

    const notify = await sendDualNotification({
      title: name,
      categoryLabel,
      mtimeMs,
      page: `pages/detail/detail?fileId=${fileId}`,
      textContent: `[Skill 产物 · ${skillName}] 云端新增 1 份病历\n文件：${name}\n时间：${formatTimeCN(mtimeMs)}\n摘要：${snippet.slice(0, 90)}`,
      extraFiles: [{ name, category: categoryLabel, mtime: docData.mtime }],
    });

    return makeResponse(isHttp, 200, {
      ok: true,
      newCount: 1,
      fileId,
      notify,
    });
  }

  if (action === 'completeJob') {
    const jobId = String(bodyObj.jobId || '');
    const workerId = String(bodyObj.workerId || 'cloud-worker');
    const artifact = bodyObj.artifact || {};
    if (!jobId || !artifact.name) {
      return makeResponse(isHttp, 400, { ok: false, error: 'Missing jobId or artifact.name' });
    }

    const jobRes = await db.collection('ai_jobs').where({ jobId }).limit(1).get();
    const job = jobRes.data && jobRes.data[0];
    if (!job) {
      return makeResponse(isHttp, 404, { ok: false, error: `Job not found: ${jobId}` });
    }

    const name = String(artifact.name);
    const ext = String(artifact.ext || (name.includes('.') ? '.' + name.split('.').pop() : '.md')).toLowerCase();
    const category = CATEGORY_LABELS[artifact.category] ? artifact.category : 'medical';
    const categoryLabel = artifact.categoryLabel || CATEGORY_LABELS[category];
    const previewText = String(artifact.previewText || '');
    const contentB64 = String(artifact.contentBase64 || '');
    const mtimeMs = Date.now();
    const artifactFileId = crypto
      .createHash('sha256')
      .update(`artifact/${jobId}/${name}`)
      .digest('hex')
      .slice(0, 20);
    const size = contentB64
      ? Buffer.byteLength(contentB64, 'base64')
      : Buffer.byteLength(previewText, 'utf8');
    const versionHash = crypto
      .createHash('sha1')
      .update(`${artifactFileId}:${size}:${mtimeMs}`)
      .digest('hex')
      .slice(0, 16);

    let cloudFileId = '';
    if (contentB64) {
      const buf = Buffer.from(contentB64, 'base64');
      if (buf.length <= MAX_UPLOAD_BYTES) {
        const cloudPath = `wb_vault/artifacts/${job.skillName}/${artifactFileId}_${safeFileName(name)}`;
        const up = await cloud.uploadFile({ cloudPath, fileContent: buf });
        cloudFileId = up.fileID;
      }
    }

    const isImage = ['.png', '.jpg', '.jpeg', '.webp', '.gif'].includes(ext);
    const snippet = String(
      artifact.summary ||
        (previewText ? previewText.replace(/\s+/g, ' ').trim().slice(0, 220) : '')
    );

    const fileDoc = {
      fileId: artifactFileId,
      versionHash,
      name,
      category,
      categoryLabel,
      ext,
      size,
      mtime: new Date(mtimeMs).toISOString(),
      mtimeMs,
      session: `Skill/${job.skillName}`,
      isImage,
      isArtifact: true,
      skillName: job.skillName,
      artifactOfJobId: jobId,
      sourceFileId: job.sourceFileId || '',
      snippet,
      previewText: previewText.slice(0, 12000),
      cloudFileId,
      isRead: false,
      syncedAt: db.serverDate(),
      createdAt: db.serverDate(),
    };

    await db.collection('wb_files').add({ data: fileDoc });

    await db.collection('ai_jobs').doc(job._id).update({
      data: {
        status: 'done',
        workerId,
        artifactFileId,
        artifactName: name,
        finishedAtMs: mtimeMs,
        finishedAt: db.serverDate(),
      },
    });

    const textContent = `[Skill 产物 · ${job.skillName}] 已完成加工并入库\n产物：${name}\n源文件：${job.sourceName}\n时间：${formatTimeCN(mtimeMs)}\n摘要：${snippet.slice(0, 100)}`;
    const notify = await sendDualNotification({
      title: name,
      categoryLabel: `${categoryLabel} · Skill产物`,
      mtimeMs,
      page: `pages/detail/detail?fileId=${artifactFileId}`,
      textContent,
      extraFiles: [{ name, category: categoryLabel, mtime: fileDoc.mtime }],
    });

    return makeResponse(isHttp, 200, {
      ok: true,
      jobId,
      artifactFileId,
      notify,
    });
  }

  if (action === 'failJob') {
    const jobId = String(bodyObj.jobId || '');
    const workerId = String(bodyObj.workerId || 'cloud-worker');
    const errText = String(bodyObj.error || 'Unknown error').slice(0, 500);
    if (!jobId) {
      return makeResponse(isHttp, 400, { ok: false, error: 'Missing jobId' });
    }
    const jobRes = await db.collection('ai_jobs').where({ jobId }).limit(1).get();
    const job = jobRes.data && jobRes.data[0];
    if (!job) {
      return makeResponse(isHttp, 404, { ok: false, error: `Job not found: ${jobId}` });
    }
    await db.collection('ai_jobs').doc(job._id).update({
      data: {
        status: 'failed',
        workerId,
        error: errText,
        finishedAtMs: Date.now(),
        finishedAt: db.serverDate(),
      },
    });
    return makeResponse(isHttp, 200, { ok: true, jobId, status: 'failed' });
  }

  // ---------- 小程序前端调用接口 ----------
  if (action === 'listJobs') {
    const statusFilter = bodyObj.status || 'all';
    const limitNum = Math.min(50, Math.max(1, Number(bodyObj.limit || 25)));
    const q = statusFilter !== 'all' ? { status: statusFilter } : {};
    const [jobsRes, counts, hbRes] = await Promise.all([
      db.collection('ai_jobs').where(q).orderBy('createdAtMs', 'desc').limit(limitNum).get(),
      getJobCounts(),
      db.collection('wb_sync_meta').doc('worker_heartbeat').get().catch(() => ({ data: null })),
    ]);

    const hb = hbRes.data || null;
    const ttlMs =
      hb && String(hb.mode || '').startsWith('cloud_')
        ? CLOUD_WORKER_ONLINE_TTL_MS
        : WORKER_ONLINE_TTL_MS;
    const online = Boolean(hb && hb.lastSeenMs && (Date.now() - Number(hb.lastSeenMs)) < ttlMs);

    return makeResponse(isHttp, 200, {
      ok: true,
      jobs: jobsRes.data || [],
      counts,
      worker: hb ? { ...hb, online } : { online: false, workerId: '', host: '尚未接入云电脑/Worker' },
      routes: BUILTIN_ROUTES,
    });
  }

  if (action === 'createJob') {
    const fileId = String(bodyObj.fileId || '');
    const skillName = String(bodyObj.skillName || 'medical-record');
    const params = bodyObj.params || { template: 'outpatient' };
    const force = Boolean(bodyObj.force);

    if (!fileId) {
      return makeResponse(isHttp, 400, { ok: false, error: '缺少 fileId' });
    }
    const fRes = await db.collection('wb_files').where({ fileId }).limit(1).get();
    const doc = fRes.data && fRes.data[0];
    if (!doc) {
      return makeResponse(isHttp, 404, { ok: false, error: '未找到对应源文件' });
    }

    const baseKey = `${doc.fileId}:${doc.versionHash}:${skillName}:${params.template || 'default'}`;
    const dedupKey = force ? `${baseKey}:${Date.now()}` : baseKey;
    if (!force) {
      const existed = await db.collection('ai_jobs').where({ dedupKey }).limit(1).get();
      if (existed.data && existed.data[0]) {
        return makeResponse(isHttp, 200, {
          ok: true,
          deduped: true,
          jobId: existed.data[0].jobId,
          status: existed.data[0].status,
        });
      }
    }

    const jobId = `job_${crypto.randomBytes(8).toString('hex')}`;
    const tplLabel = params.template === 'inpatient' ? '住院病历' : '门诊病历';
    await db.collection('ai_jobs').add({
      data: {
        jobId,
        dedupKey,
        skillName,
        skillLabel: `病历生成 · ${tplLabel} (${skillName})`,
        status: 'queued',
        trigger: 'manual_miniprogram',
        params,
        sourceFileId: doc.fileId,
        sourceName: doc.name,
        sourceExt: doc.ext,
        sourceCloudFileId: doc.cloudFileId || '',
        sourcePreviewText: (doc.previewText || '').slice(0, 12000),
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

    const wake = await triggerWorkerWake('create_job', jobId);
    return makeResponse(isHttp, 200, { ok: true, jobId, status: 'queued', wake });
  }

  if (action === 'retryJob') {
    const jobId = String(bodyObj.jobId || '');
    if (!jobId) return makeResponse(isHttp, 400, { ok: false, error: '缺少 jobId' });
    const res = await db.collection('ai_jobs').where({ jobId }).limit(1).get();
    const job = res.data && res.data[0];
    if (!job) return makeResponse(isHttp, 404, { ok: false, error: '任务不存在' });

    await db.collection('ai_jobs').doc(job._id).update({
      data: {
        status: 'queued',
        workerId: '',
        error: '',
        claimedAtMs: 0,
        finishedAtMs: 0,
      },
    });
    const wake = await triggerWorkerWake('retry_job', jobId);
    return makeResponse(isHttp, 200, { ok: true, jobId, status: 'queued', wake });
  }

  if (action === 'notifyConfig') {
    const webhookUrl = process.env.FALLBACK_WEBHOOK_URL || '';
    const templateId = process.env.SUBSCRIBE_TEMPLATE_ID || '';
    const prefsRes = await db.collection('wb_sync_meta').doc('notify_prefs').get().catch(() => ({ data: null }));
    const prefs = prefsRes.data || null;
    const hasWebhook = Boolean(webhookUrl);
    const webhookEnabled = prefs ? prefs.webhookEnabled !== false : hasWebhook;
    const webhookAlways =
      prefs && typeof prefs.webhookAlways === 'boolean'
        ? prefs.webhookAlways
        : process.env.WEBHOOK_ALWAYS === 'true';
    return makeResponse(isHttp, 200, {
      ok: true,
      hasWeChatTemplate: Boolean(templateId),
      hasWxSecret: Boolean(process.env.WX_APPSECRET),
      hasWebhook,
      hasWorkerWakeUrl: Boolean(process.env.WORKER_WAKE_URL),
      webhookProvider: detectWebhookProvider(webhookUrl),
      webhookEnabled,
      webhookAlways,
      autoEnqueueSkills: process.env.AUTO_ENQUEUE_SKILLS !== 'false',
    });
  }

  if (action === 'setNotifyPrefs') {
    const prefsRes = await db.collection('wb_sync_meta').doc('notify_prefs').get().catch(() => ({ data: null }));
    const prev = prefsRes.data || {};
    const webhookEnabled =
      typeof bodyObj.webhookEnabled === 'boolean'
        ? bodyObj.webhookEnabled
        : prev.webhookEnabled !== false;
    const webhookAlways =
      typeof bodyObj.webhookAlways === 'boolean'
        ? bodyObj.webhookAlways
        : typeof prev.webhookAlways === 'boolean'
          ? prev.webhookAlways
          : process.env.WEBHOOK_ALWAYS === 'true';
    await db.collection('wb_sync_meta').doc('notify_prefs').set({
      data: {
        webhookEnabled,
        webhookAlways,
        updatedAt: db.serverDate(),
      },
    });
    return makeResponse(isHttp, 200, { ok: true, webhookEnabled, webhookAlways });
  }

  if (action === 'testNotify') {
    const nowMs = Date.now();
    const notify = await sendDualNotification({
      title: '测试：双通道推送已连通',
      categoryLabel: '系统联调测试',
      mtimeMs: nowMs,
      page: 'pages/pipeline/pipeline',
      textContent: `[WorkBuddy AI 中台测试推送]\n恭喜！飞书 / 企微 / 钉钉 Webhook 兜底通道已连通。\n时间：${formatTimeCN(nowMs)}`,
    });
    return makeResponse(isHttp, 200, { ok: true, ...notify });
  }

  if (action === 'listTemplates') {
    try {
      const res = await cloud.openapi.subscribeMessage.getTemplateList({});
      return makeResponse(isHttp, 200, { ok: true, templates: (res && res.data) || [] });
    } catch (err) {
      return makeResponse(isHttp, 500, {
        ok: false,
        errCode: err && (err.errCode || err.code),
        error: err ? err.message : 'getTemplateList failed',
      });
    }
  }

  return makeResponse(isHttp, 400, { ok: false, error: `Unknown action: ${action}` });
};
