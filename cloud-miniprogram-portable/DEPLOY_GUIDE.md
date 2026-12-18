# WorkBuddy 云资料库 AI 病历中台 · 独立移植部署手册（方案 B）

本部署包为**完全脱敏、100% 物理独立**的复刻工程，适合帮朋友在他自己的**微信小程序 + 腾讯云 CloudBase + WorkBuddy 账号**下完整搭建一套一模一样的云端系统。

> **核心特点**：WorkBuddy 云端 **0 部署、无本地依赖**；去重、病历 Skill 规范懒加载、入库与微信通知全部由好友自己的 CloudBase 中台统一管理。

---

## 一、部署前必看：全部关键 ID 与密钥总览（共 9 项）

请对照下表逐一收集并填写，每项均标明了**获取位置、填写位置与保密等级**：

| # | 参数 / 密钥名 | 说明与示例 | 从哪里获取 | 要填到哪里 | 保密等级 |
|---|---|---|---|---|---|
| 1 | **`WX_APPID`** | 小程序 AppID（如 `wx1234567890abcdef`） | 微信公众平台 → 开发管理 → 开发设置 | `project.config.json` + 云函数 `pipelineHub` / `ingestWorkBuddy` 环境变量 | 公开可见 |
| 2 | **`WX_APPSECRET`** | 小程序 AppSecret（32 位密钥） | 微信公众平台 → 开发管理 → 开发设置 → 重置并复制 | **仅填入** CloudBase 云函数 `pipelineHub` 与 `ingestWorkBuddy` 的环境变量（**勿存本地文件 / Git**） | **极高机密** |
| 3 | **`SUBSCRIBE_TEMPLATE_ID`** | 一次性订阅模板 ID（模板 `#2580` 账号更新提醒） | 微信公众平台 → 基础功能 → 订阅消息 → 我的模板 | `miniprogram/utils/config.js` + 云函数 `pipelineHub` / `ingestWorkBuddy` / `manageSubscribe` / `syncWorkBuddy` | 低敏 |
| 4 | **`CLOUD_ENV_ID`** | 腾讯云开发 CloudBase 环境 ID（如 `friend-ai-hub-xxxx`） | CloudBase 控制台 → 环境管理 / 概览 | `miniprogram/utils/config.js` + `cloudbaserc.json` + 微信开发者工具云环境绑定 | 低敏 |
| 5 | **`CLOUD_HTTP_DOMAIN`** | CloudBase 默认 HTTP 访问域名（不含 `https://`，如 `xxxx.ap-shanghai.app.tcloudbase.com`） | CloudBase 控制台 → HTTP 访问服务（云接入）顶部默认域名 | 拼接出 `/pipelineHub` 与 `/ingestWorkBuddy` 接口地址填进 WorkBuddy 定时任务 | 低敏 |
| 6 | **`INGEST_TOKEN`** | 你自定义的 Bearer 鉴权密钥（推荐 48 位随机十六进制，一键脚本会自动生成） | 运行 `scripts/init_for_friend.ps1` 自动随机生成（或自己 `openssl rand -hex 24`） | 云函数 `pipelineHub` / `ingestWorkBuddy` 环境变量 + WorkBuddy 定时任务 Header | **高机密** |
| 7 | **`WORKBUDDY_SPACE_ID`** | 朋友的 WorkBuddy 资料库空间 ID | 在朋友 WorkBuddy 对话框问一句：`列出我资料库所在空间 ID`（或看空间 URL） | WorkBuddy 定时任务提示词 | 中敏 |
| 8 | **`WX_MP_STATE`** | 微信通知卡片跳转的小程序版本：`developer`（开发版）/ `trial`（体验版）/ `formal`（正式版） | **推荐发体验版后设为 `trial`**（未发体验版临时调试用 `developer`） | 云函数 `pipelineHub` / `ingestWorkBuddy` 环境变量 | 公开 |
| 9 | **`FALLBACK_WEBHOOK_URL`**（可选） | 企业微信 / 飞书 / 钉钉群机器人 Webhook 地址 | 对应群聊 → 添加群机器人 → 复制 Webhook 地址 | 可选填入 `pipelineHub` / `ingestWorkBuddy` 环境变量（配合设置页开关实现无限次永久推送） | **高机密** |

---

## 二、7 步完整部署流程（约 15–20 分钟）

### 第 1 步：准备朋友的微信小程序与订阅模板
1. 用朋友微信注册一个**个人微信小程序**（无需企业资质、无需微信认证费）：[https://mp.weixin.qq.com](https://mp.weixin.qq.com)。
2. 登录微信公众平台 → **开发管理 → 开发设置**，记下：
   - **`WX_APPID`**
   - **`WX_APPSECRET`**（生成后先妥善暂存，第 4 步直接粘贴进腾讯云控制台）
3. 左侧菜单 **基础功能 → 订阅消息 → 公共模板库**，搜索 **`账号更新提醒`**（模板编号 **`2580`**），点击「选用」，勾选以下 **3 个固定字段**（字段 key 必须一致，否则发送会报字段错误）：
   - **`更新内容`** → `{{thing3.DATA}}`
   - **`备注`** → `{{thing11.DATA}}`
   - **`更新时间`** → `{{time5.DATA}}`
4. 提交保存后，在「我的模板」复制得到 **`SUBSCRIBE_TEMPLATE_ID`**。

---

### 第 2 步：开通 CloudBase 环境并创建 4 个文档集合
1. 用微信开发者工具打开本目录，或在 [腾讯云开发控制台（国内站，上海地域 ap-shanghai）](https://tcb.cloud.tencent.com/) 新建一个**个人体验版 / 按量付费环境**（建议选择包含 PostgreSQL / 文档型数据库 `pgdoc` 的标准环境）。
2. 记下环境 ID（**`CLOUD_ENV_ID`**）。
3. 进入控制台左侧 **「文档型数据库」**，新建以下 **4 个集合**（权限均保留默认或仅服务端可写即可，客户端全部经云函数读写）：
   - `wb_files`
   - `wb_sync_meta`
   - `wb_subscriptions`
   - `ai_jobs`

---

### 第 3 步：运行一键初始化脚本（自动回填代码并生成个人清单）
在 Windows PowerShell 中进入本目录并运行：

```powershell
cd C:\你的路径\workbuddy-ai-hub-portable
.\scripts\init_for_friend.ps1
```

按提示依次填入第 1~5 项（**Token 留空回车会自动生成 48 位安全随机密钥**）。脚本会自动完成：
- 更新 `miniprogram/utils/config.js`、`project.config.json`、`cloudbaserc.json`；
- 生成 `DEPLOY_GENERATED/1_CloudBase_环境变量清单.txt`（对照粘贴到云函数控制台）；
- 生成 `DEPLOY_GENERATED/2_WorkBuddy_极简定时任务提示词.txt`（可直接发给朋友贴进 WorkBuddy 定时任务）。

> **安全提醒**：`DEPLOY_GENERATED/` 已加入 `.gitignore`，部署完毕后建议不要随手发进公开仓库。

---

### 第 4 步：部署 5 个云函数并配置环境变量
在微信开发者工具或 CloudBase 控制台（推荐运行时：**Node.js 20.19**）部署 `cloudfunctions/` 下的全部 5 个云函数（**记得勾选“云端安装依赖”**，每个函数都只需安装 `wx-server-sdk`）：

1. `listFiles`
2. `manageSubscribe`
3. `ingestWorkBuddy`
4. `pipelineHub`
5. `syncWorkBuddy`

全部处于 `Active` 状态后，对照 `DEPLOY_GENERATED/1_CloudBase_环境变量清单.txt` 逐一到 CloudBase 控制台配置环境变量：

| 云函数名 | 必填环境变量 | 可选环境变量 |
|---|---|---|
| **`pipelineHub`** | `INGEST_TOKEN`、`SUBSCRIBE_TEMPLATE_ID`、`WX_APPID`、`WX_APPSECRET`、`WX_MP_STATE`（推荐 `trial`） | `FALLBACK_WEBHOOK_URL`、`WEBHOOK_ALWAYS`（`false`） |
| **`ingestWorkBuddy`** | `INGEST_TOKEN`、`SUBSCRIBE_TEMPLATE_ID`、`WX_APPID`、`WX_APPSECRET`、`WX_MP_STATE`（推荐 `trial`） | `FALLBACK_WEBHOOK_URL`、`WEBHOOK_ALWAYS`（`false`） |
| **`manageSubscribe`** | `SUBSCRIBE_TEMPLATE_ID` | — |
| **`listFiles`** | 无 | — |
| **`syncWorkBuddy`** | `SUBSCRIBE_TEMPLATE_ID` | `BRIDGE_BASE_URL`、`BRIDGE_TOKEN` |

---

### 第 5 步：绑定 2 条 HTTP 访问服务路由（核心步骤）
1. 进入 CloudBase 控制台左侧 **「HTTP 访问服务」（或“云接入”）**，顶部确认并记下默认域名 **`CLOUD_HTTP_DOMAIN`**（若初始化时还没拿到域名，现在拿到后重跑一次 `init_for_friend.ps1` 即可）。
2. 新建以下 **2 条路由**：
   - 路由路径 `/pipelineHub` → 关联资源：**云函数 `pipelineHub`** → **关闭**平台自带身份校验（函数内部已用 `INGEST_TOKEN` 做 `timingSafeEqual` 校验）
   - 路由路径 `/ingestWorkBuddy` → 关联资源：**云函数 `ingestWorkBuddy`** → **关闭**平台自带身份校验
3. 浏览器打开验证健康检查（无 Token 应返回 `401 Unauthorized` 即为正常安全防护生效）：
   `https://<CLOUD_HTTP_DOMAIN>/pipelineHub?action=health`

---

### 第 6 步：上传小程序并发为「体验版」（长期使用、手机电脑同步）
1. 用**微信开发者工具**导入本目录（AppID 会自动识别为朋友的小程序）。
2. 右上角 **「详情 → 云开发」** 确认绑定的是朋友的 `CLOUD_ENV_ID`。
3. 点击顶部 **「编译」**，确认模拟器无报错。
4. 点击顶部 **「上传」**（版本号填 `1.0.0`）。
5. 打开 [微信公众平台](https://mp.weixin.qq.com) → **版本管理 → 开发版本** → 点击下拉菜单 **「选为体验版」**。
6. 用朋友的微信扫体验版二维码打开小程序（也可在“体验成员”中添加更多测试微信号）：
   - 切换到底部 **「同步与推送」** Tab；
   - 打开 **「1. 微信服务通知」** 开关，在弹窗里**务必勾选「总是保持以上选择，不再询问」** 后点允许（以后在首页刷新或看病历就会自动无感续期，不必手动点 `+1`）；
   - 点击 **「发送测试推送」**，确认手机微信立刻收到服务通知卡片。

---

### 第 7 步：配置朋友的 WorkBuddy 30 分钟云端定时任务
1. 打开朋友的 WorkBuddy → **自动化 / 定时任务 → 新建定时任务**。
2. 频率选择：**每 30 分钟**（间隔型），权限允许访问资料库与联网。
3. 将 `DEPLOY_GENERATED/2_WorkBuddy_极简定时任务提示词.txt` 中的内容完整粘贴进去并保存。
4. 上传 `templates/样例_MicPro_01号患者_问诊录音转写_联调测试.md` 到朋友的 WorkBuddy 资料库，点击一次「立即执行」测试：
   - 若成功：`wb_files` 新增 1 条纯文本病历，首页显示 `门诊病历_样例_MicPro_01号患者_...md`（带 `Skill 产物` 标签），手机收到微信服务通知，且首页顶部 4 色巡检倒计时条开始工作；
   - 再次点击「立即执行」：云端直接返回 `NOOP`，不重复生成、不扣推送额度。

---

## 三、常见问题排查速查表

| 现象 | 常见原因 | 解决方法 |
|---|---|---|
| 接口返回 `401 Unauthorized` | `INGEST_TOKEN` 两侧不一致或漏写 `Bearer ` 前缀 | 核对 CloudBase `pipelineHub`/`ingestWorkBuddy` 中的 `INGEST_TOKEN` 与定时任务 Header 完全一致 |
| `testNotify` 报 `-501001` 或 `412` | 未填 `WX_APPID`/`WX_APPSECRET` 或密钥写错 | 在 `pipelineHub` 与 `ingestWorkBuddy` 环境变量重新粘贴正确的 `WX_APPID` 与 `WX_APPSECRET` |
| 微信订阅报 `43101` / 收不到 | 额度为 0 或未勾选允许推送 | 在小程序「同步与推送」打开开关并允许一次 |
| 微信模板字段报 `47003` | 模板字段不是 `thing3` / `thing11` / `time5` | 必须选用编号 `#2580`（账号更新提醒）并严格勾选「更新内容」「备注」「更新时间」3 项 |
| 资料库新上传文件没被抓到 | 文件名缺少触发关键词或含排除前缀 | 原文件名需含 `录音/转写/问诊/口述/病史/micpro` 之一，且不要以 `门诊病历_/住院病历_/模板` 开头 |
| 点微信通知卡片提示“开发版已过期” | `WX_MP_STATE` 仍是 `developer` | 发布体验版后，将云函数环境变量 `WX_MP_STATE` 改为 `trial` |
