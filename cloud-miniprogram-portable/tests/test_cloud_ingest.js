const assert = require('assert');
const Module = require('module');
const path = require('path');

// 内存模拟微信云数据库与云存储
const collections = {
  wb_files: [],
  wb_sync_meta: [],
  ai_jobs: [],
  wb_subscriptions: [
    {
      _id: 'sub_1',
      openid: 'user_openid_001',
      templateId: 'TPL_TEST_123',
      remaining: 3,
    },
  ],
};
const uploadedObjects = [];
const sentMessages = [];

function makeCollectionApi(colName) {
  const rows = collections[colName];

  function filterRows(whereObj) {
    if (!whereObj) return rows.slice();
    return rows.filter((r) =>
      Object.entries(whereObj).every(([k, v]) => {
        if (v && typeof v === 'object' && v.$gt !== undefined) {
          return Number(r[k] || 0) > v.$gt;
        }
        return r[k] === v;
      })
    );
  }

  return {
    where(q) {
      let matched = filterRows(q);
      let limitNum = matched.length;
      return {
        limit(n) {
          limitNum = n;
          return this;
        },
        orderBy(field, dir) {
          matched = matched.slice().sort((a, b) =>
            dir === 'desc' ? (b[field] || 0) - (a[field] || 0) : (a[field] || 0) - (b[field] || 0)
          );
          return this;
        },
        async get() {
          return { data: matched.slice(0, limitNum) };
        },
      };
    },
    orderBy(field, dir) {
      let matched = rows.slice().sort((a, b) =>
        dir === 'desc' ? (b[field] || 0) - (a[field] || 0) : (a[field] || 0) - (b[field] || 0)
      );
      let limitNum = matched.length;
      return {
        limit(n) {
          limitNum = n;
          return this;
        },
        async get() {
          return { data: matched.slice(0, limitNum) };
        },
      };
    },
    doc(id) {
      return {
        async set({ data }) {
          const idx = rows.findIndex((r) => r._id === id);
          if (idx >= 0) rows[idx] = { _id: id, ...data };
          else rows.push({ _id: id, ...data });
        },
        async update({ data }) {
          const target = rows.find((r) => r._id === id);
          if (!target) return;
          for (const [k, v] of Object.entries(data)) {
            if (v && typeof v === 'object' && v.$inc !== undefined) {
              target[k] = Number(target[k] || 0) + v.$inc;
            } else {
              target[k] = v;
            }
          }
        },
      };
    },
    async add({ data }) {
      const id = `${colName}_${rows.length + 1}`;
      rows.push({ _id: id, ...data });
      return { _id: id };
    },
  };
}

const mockSdk = {
  DYNAMIC_CURRENT_ENV: 'mock-env',
  init() {},
  database() {
    return {
      command: {
        gt: (v) => ({ $gt: v }),
        inc: (v) => ({ $inc: v }),
      },
      serverDate: () => new Date().toISOString(),
      collection: (name) => makeCollectionApi(name),
    };
  },
  async uploadFile({ cloudPath, fileContent }) {
    uploadedObjects.push({ cloudPath, bytes: fileContent.length });
    return { fileID: `cloud://mock-env/${cloudPath}` };
  },
  openapi: {
    subscribeMessage: {
      async send(msg) {
        sentMessages.push(msg);
        return { errCode: 0 };
      },
    },
  },
};

const origLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (request === 'wx-server-sdk') return mockSdk;
  return origLoad.call(this, request, parent, isMain);
};

process.env.INGEST_TOKEN = 'CloudSecretToken_9876543210';
process.env.SUBSCRIBE_TEMPLATE_ID = 'TPL_TEST_123';

const ingest = require(path.join(__dirname, '..', 'cloudfunctions', 'ingestWorkBuddy', 'index.js'));

async function run() {
  // 1. 鉴权失败返回 401
  const rNoAuth = await ingest.main({ httpMethod: 'GET', headers: {}, queryStringParameters: { action: 'health' } });
  assert.strictEqual(rNoAuth.statusCode, 401);

  const rBadAuth = await ingest.main({
    httpMethod: 'GET',
    headers: { Authorization: 'Bearer wrong' },
    queryStringParameters: { action: 'health' },
  });
  assert.strictEqual(rBadAuth.statusCode, 401);

  // 2. GET health 返回 200
  const rHealth = await ingest.main({
    httpMethod: 'GET',
    headers: { Authorization: `Bearer ${process.env.INGEST_TOKEN}` },
    queryStringParameters: { action: 'health' },
  });
  assert.strictEqual(rHealth.statusCode, 200);
  assert.strictEqual(JSON.parse(rHealth.body).mode, 'cloud_push');

  // 3. POST 批量传入 2 份新文件（1份 Markdown + 1份 Base64 PNG）
  const batchPayload = {
    files: [
      {
        fileId: 'f_med_01',
        versionHash: 'v1_med',
        name: '15号患者_病历.md',
        category: 'medical',
        ext: '.md',
        mtimeMs: 1734330000000,
        session: 'WorkBuddy/CloudSandbox',
        previewText: '【主诉】反复上腹隐痛3天',
      },
      {
        fileId: 'f_img_02',
        versionHash: 'v1_img',
        name: 'yys_爬塔一图流.png',
        category: 'infographic',
        ext: '.png',
        mtimeMs: 1734330600000,
        session: 'WorkBuddy/CloudSandbox',
        contentBase64: Buffer.from('\x89PNG\r\n\x1a\nMOCK_PNG_DATA').toString('base64'),
      },
    ],
  };

  const rPost1 = await ingest.main({
    httpMethod: 'POST',
    headers: { Authorization: `Bearer ${process.env.INGEST_TOKEN}` },
    body: JSON.stringify(batchPayload),
  });
  assert.strictEqual(rPost1.statusCode, 200);
  const b1 = JSON.parse(rPost1.body);
  assert.strictEqual(b1.ok, true);
  assert.strictEqual(b1.newCount, 2);
  assert.strictEqual(b1.skippedCount, 0);
  assert.strictEqual(collections.wb_files.length, 2);
  assert.strictEqual(uploadedObjects.length, 1);
  assert.strictEqual(sentMessages.length, 1);
  assert.ok(sentMessages[0].data.thing3 && sentMessages[0].data.thing11 && sentMessages[0].data.time5);
  assert.strictEqual(collections.wb_subscriptions[0].remaining, 2);

  // 4. 模拟下一次无状态云端会话再次 POST 相同文件 -> 必须全部跳过，0 重复推送
  const rPost2 = await ingest.main({
    httpMethod: 'POST',
    headers: { Authorization: `Bearer ${process.env.INGEST_TOKEN}` },
    body: JSON.stringify(batchPayload),
  });
  const b2 = JSON.parse(rPost2.body);
  assert.strictEqual(b2.newCount, 0);
  assert.strictEqual(b2.skippedCount, 2);
  assert.strictEqual(sentMessages.length, 1);

  // 5. GET knownIds 返回已入库指纹供 WorkBuddy 沙箱去重
  const rKnown = await ingest.main({
    httpMethod: 'GET',
    headers: { Authorization: `Bearer ${process.env.INGEST_TOKEN}` },
    queryStringParameters: { action: 'knownIds' },
  });
  const bk = JSON.parse(rKnown.body);
  assert.strictEqual(bk.count, 2);
  assert.strictEqual(bk.known.f_med_01, 'v1_med');
  assert.strictEqual(bk.known.f_img_02, 'v1_img');

  // 6. Webhook 适配测试（飞书 vs 企微/钉钉）
  const feishuPayload = ingest._test.buildWebhookPayload(
    'https://open.feishu.cn/open-apis/bot/v2/hook/abc',
    '测试文本'
  );
  assert.strictEqual(feishuPayload.provider, 'feishu');
  assert.strictEqual(JSON.parse(feishuPayload.body).msg_type, 'text');
  assert.strictEqual(JSON.parse(feishuPayload.body).content.text, '测试文本');

  const wecomPayload = ingest._test.buildWebhookPayload(
    'https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=xyz',
    '企微测试'
  );
  assert.strictEqual(wecomPayload.provider, 'wecom');
  assert.strictEqual(JSON.parse(wecomPayload.body).msgtype, 'text');
  assert.strictEqual(JSON.parse(wecomPayload.body).text.content, '企微测试');

  // 7. 自动入队 + 防死循环护栏测试
  const rAuto = await ingest.main({
    httpMethod: 'POST',
    headers: { Authorization: `Bearer ${process.env.INGEST_TOKEN}` },
    body: JSON.stringify({
      files: [
        {
          fileId: 'f_audio_03',
          versionHash: 'v1_audio',
          name: 'MicPro_18号患者_问诊录音转写.md',
          category: 'medical',
          ext: '.md',
          previewText: '患者主诉咽痛2天伴低热。',
        },
        {
          fileId: 'f_tpl_04',
          versionHash: 'v1_tpl',
          name: '病历模板1_通用门诊病历.md',
          category: 'medical',
          ext: '.md',
          previewText: '模板正文',
        },
        {
          fileId: 'f_art_05',
          versionHash: 'v1_art',
          name: '门诊病历_18号患者_问诊录音.md',
          category: 'medical',
          ext: '.md',
          isArtifact: true,
          artifactOfJobId: 'job_prev_1',
          previewText: '【主诉】咽痛2天',
        },
      ],
    }),
  });
  const ba = JSON.parse(rAuto.body);
  assert.strictEqual(ba.ok, true);
  assert.strictEqual(ba.enqueuedJobs, 1);
  assert.strictEqual(collections.ai_jobs.length, 1);
  assert.strictEqual(collections.ai_jobs[0].sourceFileId, 'f_audio_03');
  assert.strictEqual(collections.ai_jobs[0].skillName, 'medical-record');

  console.log('CLOUD_INGEST_TESTS_PASSED');
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
