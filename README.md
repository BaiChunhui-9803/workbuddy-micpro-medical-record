# 影石 Mic Pro × WorkBuddy 云端 × 微信小程序 AI 病历助手（v2.0 纯云端版）

> **一句话介绍**：用 **影石 Insta360 Mic Pro 升级版** 采集临床问诊病史，**电脑完全不用开机**——WorkBuddy 云端每 30 分钟无状态巡检资料库（无新增秒退 `NOOP`），个人 **CloudBase 云中台** 自动按 **门诊 8 小节 / 住院 11 小节** 规范调度生成纯文本病历并去重入库，手机 **微信服务通知** 直达，点开小程序体验版一键复制贴入医院 HIS 系统。

- **直接下载朋友移植包（GitHub Release）**：[前往 Releases 下载 `workbuddy-ai-hub-portable.zip`](https://github.com/BaiChunhui-9803/workbuddy-micpro-medical-record/releases/latest)
- **完整 7 步移植手册（含 9 项 ID/密钥标注）**：[cloud-miniprogram-portable/DEPLOY_GUIDE.md](cloud-miniprogram-portable/DEPLOY_GUIDE.md)
- **Windows 一键初始化与提示词生成脚本**：[cloud-miniprogram-portable/scripts/init_for_friend.ps1](cloud-miniprogram-portable/scripts/init_for_friend.ps1)

---

## 一图流指南（v2.0 纯云端小程序版 · 最新）

| 外行极简版（1 分钟看懂） | 详细操作手册版（完整 SOP） |
| :---: | :---: |
| ![v2.0 外行极简版](docs/cloud-v2-simple.png) | ![v2.0 详细操作手册版](docs/cloud-v2-manual.png) |

---

## 为什么升级到「v2.0 纯云端小程序版」？

相比早期的「v1.0 电脑桌面端 + ClawBot」方案，v2.0 彻底解决了三类痛点：

1. **电脑关机可用 · WorkBuddy 云端 0 部署**：
   - WorkBuddy 定时任务运行在无状态独立云沙箱中，不再依赖本地 `/workspace` 或本地数据库，只需贴 **4 行极简提示词**。
   - **云端规范懒加载**：无新增文件时，CloudBase `cloudCheck` 100ms 内完成心跳登记 + 派单检查 + 增量去重并直接秒回 `NOOP`，不下发任何长规范；仅当检测到新转写时才按需下发 `skill_specs` 并由 `cloudSubmit` 入库通知。
2. **微信小程序首页一目了然**：
   - **双时间清晰区分**：同时展示 **「云端巡检」**（每 30 分钟心跳更新）与 **「最近入库」**（新文件入库更新）。
   - **4 色自动巡检倒计时进度条**：绿（≤5 分钟即将巡检）/ 蓝（正常等待）/ 黄（距下次较久）/ 红（巡检超时），方便医生决定是否立即去触发。
   - **开关式自动无感续期推送**：去掉了首页繁琐的 `+1` 按钮；在「同步与推送」打开微信开关并勾选一次「总是保持以上选择」后，平时在首页刷新或点开病历即可静默自动补回额度；亦支持配企微/飞书/钉钉群机器人 Webhook 无限次永久兜底。
3. **方案 B：100% 物理独立隔离，轻松交付给朋友**：
   - 本仓库提供完全脱敏的独立移植包，帮朋友部署到他自己的个人微信小程序体验版 + 个人 CloudBase 环境，病历数据与密钥完全归属本人，零交叉泄露。

---

## 给朋友独立部署只需 3 步（约 15 分钟）

> 详细图文与避坑速查表请直接看 [cloud-miniprogram-portable/DEPLOY_GUIDE.md](cloud-miniprogram-portable/DEPLOY_GUIDE.md)。

1. **下载移植包**：从 [GitHub Releases](https://github.com/BaiChunhui-9803/workbuddy-micpro-medical-record/releases/latest) 下载 `workbuddy-ai-hub-portable.zip` 并解压（或直接克隆本仓库使用 `cloud-miniprogram-portable/` 目录）。
2. **运行一键初始化脚本**：准备朋友小程序的 `WX_APPID`、`WX_APPSECRET`、订阅模板 ID（公共模板库 `#2580` 账号更新提醒，勾选 `thing3` 更新内容、`thing11` 备注、`time5` 更新时间）、CloudBase 环境 ID / HTTP 域名及 WorkBuddy 空间 ID，在 PowerShell 运行：
   ```powershell
   .\scripts\init_for_friend.ps1
   ```
   脚本会自动回填前端配置、生成 **48 位随机 `INGEST_TOKEN`**，并在 `DEPLOY_GENERATED/` 下输出云函数环境变量清单与朋友专属的 4 行定时任务提示词。
3. **上传云函数 + 绑定路由 + 设体验版**：
   - 在腾讯云开发（上海 `ap-shanghai`）建好 `wb_files`、`wb_sync_meta`、`wb_subscriptions`、`ai_jobs` 4 个集合；
   - 部署 `cloudfunctions/` 下的 5 个云函数（`Nodejs20.19`）并按清单填入环境变量（`WX_APPSECRET` 直接贴进控制台，勿存本地）；
   - 在 CloudBase「HTTP 访问服务」绑定 `/pipelineHub` 与 `/ingestWorkBuddy` 两条路由；
   - 在微信开发者工具点击 **「上传」→ 微信公众平台设为「体验版」**，手机扫码打开启用推送开关，再将生成的 4 行提示词粘贴进朋友的 WorkBuddy 30 分钟云端定时任务即可投入日常使用。

### 9 项关键参数 / 密钥速览

| 参数 / 密钥 | 获取位置 | 填写位置 | 保密级别 |
| :--- | :--- | :--- | :--- |
| `WX_APPID` | 朋友微信公众平台 → 开发设置 | `project.config.json` + 云函数环境变量 | 公开 |
| `WX_APPSECRET` | 朋友微信公众平台 → 开发设置 | **仅填** `pipelineHub / ingestWorkBuddy` 控制台环境变量 | **极高机密** |
| `SUBSCRIBE_TEMPLATE_ID` | 订阅消息模板 `#2580`（`thing3`/`thing11`/`time5`） | `miniprogram/utils/config.js` + 4 个云函数环境变量 | 低敏 |
| `CLOUD_ENV_ID` | 朋友 CloudBase 控制台环境 ID | `config.js` + `cloudbaserc.json` + IDE 云环境 | 低敏 |
| `CLOUD_HTTP_DOMAIN` | CloudBase HTTP 访问服务默认域名 | 拼接 `/pipelineHub` 与 `/ingestWorkBuddy` | 低敏 |
| `INGEST_TOKEN` | `init_for_friend.ps1` 自动随机生成 48 位值 | `pipelineHub / ingestWorkBuddy` 环境变量 + 定时任务 Header | **高机密** |
| `WORKBUDDY_SPACE_ID` | 朋友 WorkBuddy 资料库空间 ID | WorkBuddy 定时任务 4 行提示词 | 中敏 |
| `WX_MP_STATE` | `trial`（体验版）/ `developer` / `formal` | `pipelineHub / ingestWorkBuddy` 环境变量 | 公开 |
| `FALLBACK_WEBHOOK_URL` | 企微/飞书/钉钉群机器人 Webhook（可选） | `pipelineHub / ingestWorkBuddy` 环境变量 | **高机密** |

---

## 仓库目录结构

```text
workbuddy-micpro-medical-record/
├── README.md                                  # 项目主说明（v2.0 纯云端微信小程序版）
├── docs/
│   ├── cloud-v2-simple.png                    # v2.0 一图流：外行极简版（1 分钟看懂）
│   ├── cloud-v2-manual.png                    # v2.0 一图流：详细操作手册版（完整 SOP）
│   ├── micpro-route1-simple.png               # [归档] v1.0 桌面端极简版
│   └── micpro-route1-manual.png               # [归档] v1.0 桌面端详细版
├── cloud-miniprogram-portable/                # v2.0 独立移植包源码（自动打包进 Release Zip）
│   ├── DEPLOY_GUIDE.md                        # 完整 7 步移植手册与排错速查表
│   ├── scripts/init_for_friend.ps1            # Windows 一键回填参数 + 生成清单与提示词
│   ├── miniprogram/                           # 微信小程序源码（首页4色倒计时 + 开关推送 + 流水线）
│   ├── cloudfunctions/                        # 5 个 CloudBase 云函数（pipelineHub/ingestWorkBuddy 等）
│   ├── templates/                             # 联调测试问诊样例与提示词模板
│   └── tests/                                 # 云函数入库单元测试
├── .github/workflows/release.yml              # 打 v* 标签自动打包并发布 GitHub Release
└── (skills / prompts / templates / install.*) # v1.0 本地桌面端 ClawBot 历史工具保留
```

---

## 医疗隐私与合规提醒

1. **隐私脱敏与物理隔离**：问诊录音时建议用床号或就诊序号替代患者全名、身份证号与手机号；方案 B 确保每人拥有完全独立的微信体验版与腾讯云数据库，切勿将含真实密钥的 `DEPLOY_GENERATED/` 或真实病历上传至公开仓库。
2. **医生复核**：AI 产出内容仅为病历初稿，药名、剂量单位（mg/g）及关键阴阳性体征务必由执业医师核对确认后再录入电子病历系统（HIS）。

---

<details>
<summary>历史方案归档：v1.0 电脑桌面端 WorkBuddy + 微信 ClawBot（需电脑常开，点击展开查看）</summary>

### 为什么早期曾采用「v1.0 路线 1（后台预生成 + 微信 1 秒秒取）」？
在未接入微信小程序 + CloudBase 时，WorkBuddy 桌面端定时任务运行在独立会话中，无法直接回传个人微信 ClawBot 对话框。路线 1 通过在常开电脑的后台每 5 分钟写入本地 `最新病历.md`，再在微信发「病历」两字 1 秒读取回传，配合 [ONE_CLICK_PROMPT.md](ONE_CLICK_PROMPT.md)、[`一键部署_Windows.bat`](一键部署_Windows.bat)、`install.ps1` / `install.sh` 完成本地安装。

| v1.0 桌面版 · 外行极简版 | v1.0 桌面版 · 详细操作手册版 |
| :---: | :---: |
| ![v1.0 外行极简版](docs/micpro-route1-simple.png) | ![v1.0 详细操作手册版](docs/micpro-route1-manual.png) |

**日常微信口令**：`病历`（1 秒直读最新病历）、`刷新病历`（现场重写）、`今日病历`、`病历 发文件`（回传 `.docx`）、`测试病历` / `整理病历`（详见 [tests/TEST_GUIDE.md](tests/TEST_GUIDE.md)）。

</details>
