# 影石 Mic Pro × WorkBuddy × 微信（ClawBot / 纯云端小程序）病历助手

> **新增 v2.0 纯云端版（方案 B · 推荐给朋友独立部署）**：**电脑关机也能跑！** WorkBuddy 云端 **0 部署、无本地依赖**，由好友自己的微信小程序 + 腾讯云 CloudBase 承担全部增量去重、Skill 规范懒加载、4 色巡检倒计时与微信通知推送，数据 100% 物理独立隔离。
>
> - **直接下载打包版本（Release）**：[前往 Releases 下载 `workbuddy-ai-hub-portable.zip`](https://github.com/BaiChunhui-9803/workbuddy-micpro-medical-record/releases/latest)
> - **完整部署手册与 9 项 ID/密钥标注**：[cloud-miniprogram-portable/DEPLOY_GUIDE.md](cloud-miniprogram-portable/DEPLOY_GUIDE.md)
> - **Windows 一键参数回填与提示词生成脚本**：[cloud-miniprogram-portable/scripts/init_for_friend.ps1](cloud-miniprogram-portable/scripts/init_for_friend.ps1)

---

## v1.0 路线 1：桌面端 WorkBuddy + 微信 ClawBot（本地预生成 + 1 秒秒取）

> **一句话介绍**：用 **影石 Insta360 Mic Pro 升级版** 采集临床问诊病史，由电脑端 **WorkBuddy 后台定时提前写好病历落盘**，医生在手机 **微信 ClawBot** 发「**病历**」两字 **1 秒秒收** 结构化纯文本病历，直接长按复制进医院 HIS 系统；**同时支持无麦克风硬件时的微信语音 / 文字 / 定时投递全链路自测**。

---

## 为什么采用「路线 1（后台预生成 + 微信 1 秒秒取）」？

经过在真实 WorkBuddy 环境中的实测验证：
1. **定时任务独立会话限制**：WorkBuddy 原生「自动化 / 定时任务」运行在系统独立会话中，不会自动把结果推送回微信 ClawBot 的聊天窗口；
2. **微信主动推送限流**：如果强行通过第三方社区脚本推回 ClawBot，会受限于 `context_token` **24 小时过期**与单次会话约 **10 条连续推送上限**；
3. **路线 1 完美绕开以上所有坑**：
   - **轨道 A（后台独立会话）**：每 5 分钟静默把 Mic Pro 最新转写写好，覆盖存进本地 `最新病历.md`（并追加到 `今日病历合集.md`）；
   - **轨道 B（前台微信 ClawBot）**：永远停留在同一个微信窗口，发 `病历` 直接 **1 秒读取本地文件原路贴回**——**零第三方破解脚本、无 24h 过期、无 10 条上限、升级不坏**！

---

## 一图流指南（可直接发给医生 / 同事查看）

| 外行极简版（1 分钟看懂） | 详细操作手册版（完整 SOP） |
| :---: | :---: |
| ![外行极简版](docs/micpro-route1-simple.png) | ![详细操作手册版](docs/micpro-route1-manual.png) |

---

## 两种一键部署方式（任选其一）

### 方式 A：纯提示词部署（最适合外行 · 免命令行）
1. 打开电脑上的 **WorkBuddy 桌面端（GUI 版）**；
2. 打开本仓库的 [ONE_CLICK_PROMPT.md](ONE_CLICK_PROMPT.md)，复制里面的 **「方式 1：零下载·纯提示词一键部署」**；
3. 粘贴发给 WorkBuddy，AI 会自动完成目录创建、`SKILL.md` 安装、内置测试样例和本地缓存初始化。

### 方式 B：脚本一键部署（最快 · 推荐）

#### Windows 用户
1. 下载或克隆本仓库到本地；
2. 直接 **双击运行 [`一键部署_Windows.bat`](一键部署_Windows.bat)**（默认安装通用门诊模板；如需住院入院模板，可在 PowerShell 中运行 `.\install.ps1 -Template inpatient`）。

#### macOS / Linux 用户
```bash
bash install.sh
# 如需住院入院模板：bash install.sh --template inpatient
```

> 脚本会在你的用户目录下自动创建：
> - 技能文件：`~/.workbuddy/skills/medical-record/SKILL.md`（Windows 为 `%USERPROFILE%\.workbuddy\skills\medical-record\SKILL.md`）
> - 缓存与测试目录：`~/WorkBuddy/Claw/`（含 `最新病历.md`、`今日病历合集.md`、`processed_ids.txt`、`test_inbox/`、`test_samples/sample_outpatient_dialogue.txt` 及已填入真实路径的 **`自动化任务提示词_直接复制.txt`**）

---

## 无麦克风设备如何完成语音 / 文字全链路测试？（部署完就能测）

即使当前电脑和身边**没有影石 Mic Pro 硬件**，也可以直接按 [tests/TEST_GUIDE.md](tests/TEST_GUIDE.md) 跑通全流程：

1. **微信语音直接测**：在手机微信 ClawBot 按住说话口述模拟问诊（或发手机录好的 `.mp3/.wav/.m4a`），并说/发 `整理病历` ➔ 验证语音转写、自动脱敏与写入本地缓存 ➔ 再发 `病历` 测 1 秒秒取、`病历 发文件` 测 `.docx`。
2. **文字 / 内置样例一键测**：直接发 **`测试病历`**（读取内置 `test_samples/sample_outpatient_dialogue.txt`）或发 **`测试病历：<你的模拟问诊>`**，重点检查是否对姓名/电话脱敏、是否严禁编造未问及体征。
3. **无硬件测后台定时闭环**：把 `test_samples/sample_outpatient_dialogue.txt`（或任意音频）复制进 `WorkBuddy/Claw/test_inbox/` ➔ 在 WorkBuddy「自动化」点「立即执行」➔ 验证后台写入 `最新病历.md` 与 `processed_ids.txt` ➔ 微信发 `病历` 1 秒取回，再点一次「立即执行」验证输出 `NOOP` 防重。

---

## 装完后在界面上只需点这 4 步（约 5 分钟）

1. **硬件与手机准备（影石 Mic Pro 升级版）**
   - 在手机 `Insta360 App → 我的 → 固件版本` 升级至 **≥ v2.2.0.4**；
   - 手机装 `WorkBuddy App`（若为腾讯会议套装版则用 `腾讯会议 App`），打开蓝牙配对 Mic Pro 并登录腾讯账号；
   - ⚠️ **避坑**：问诊时只用单发射器长按 2 秒开录，**不要插接收器**（确保走「录音笔模式」自动转写上云）。
2. **WorkBuddy 桌面端绑 2 个入口**（电脑保持开机、联网、开启防休眠，避开屏蔽外网的医院纯内网）
   - 接通录音源：左侧 `专家·技能·连接器` → `连接器` → 找到 `腾讯会议`（或对应资料库连接器）→ 点击 `连接 / 授权`（登录**同一腾讯账号**）；
   - 接通微信口：左侧 `Claw 设置` → `微信 ClawBot 集成` → 点击 `配置` → 用接收病历的个人微信扫码确认。
   - 改完技能文件后，**完全退出并重启 WorkBuddy 桌面端**。
3. **添加「自动化」后台预生成任务**
   - 进入 `自动化` → `添加任务`：
     - 频率：设为出诊时段（如 `08:30–12:00`、`14:00–17:30`）每 **5 分钟**；
     - 关联连接器：`腾讯会议`；关联技能：`medical-record`；
     - 提示词：打开本地生成的 `自动化任务提示词_直接复制.txt`（或 [prompts/automation_prompt.md](prompts/automation_prompt.md)）整段复制进去。
4. **首次联调与永久授权（务必在电脑旁做 1 次）**
   - 点击自动化任务「立即执行」，电脑端弹窗时勾选 **「总是允许」**；
   - 先用手机微信发 **`测试病历`** 或语音实测，有硬件时再用 Mic Pro 录 30 秒验证即可。

---

## 日常微信口令速查

- `病历`：1 秒直读本地预生成的最新病历（建议输入法设快捷短语 `bl` → `病历`）
- `刷新病历`：刚停录不等 5 分钟轮询，立刻现场抓最新录音重写并回传
- `今日病历`：一次性查看当天全部已整理的病历合集
- `病历 发文件`：除纯文本外额外回传 `.docx` Word 附件
- `测试病历` / `整理病历`：无硬件时直接用内置样例、文字或微信语音测试

---

## 仓库目录结构

```text
workbuddy-micpro-medical-record/
├── README.md                              # 项目说明与部署指南
├── ONE_CLICK_PROMPT.md                    # 零脚本 AI 一句话一键部署提示词
├── 一键部署_Windows.bat                    # Windows 双击一键安装入口
├── install.ps1                            # Windows PowerShell 安装/卸载脚本
├── install.sh                             # macOS / Linux 安装/卸载脚本
├── .gitignore                             # 隐私保护：屏蔽真实病历/音频/Token
├── skills/
│   └── medical-record/
│       └── SKILL.md                       # 核心病历 Skill（生产口令 + 无硬件语音/文字自测）
├── prompts/
│   ├── automation_prompt.md               # WorkBuddy 自动化定时任务提示词（支持 test_inbox）
│   └── clawbot_shortcuts.md               # 微信口令与诊室高效习惯指南
├── templates/
│   ├── general_outpatient.md              # 通用门诊病历模板（默认）
│   ├── inpatient_admission.md             # 住院入院 / 首程模板
│   └── specialty_custom_example.md        # 儿科 / 口腔科定制示例
├── tests/
│   ├── TEST_GUIDE.md                      # 无麦克风设备 3 模式语音/文字测试指南
│   └── sample_dialogue.txt                # 内置模拟问诊对话（含脱敏/防编造/待核对陷阱）
└── docs/
    ├── micpro-route1-simple.png           # 一图流：外行极简版
    └── micpro-route1-manual.png           # 一图流：详细操作手册版
```

---

## 医疗隐私与合规提醒

1. **隐私脱敏**：问诊录音时建议用床号或就诊序号替代患者全名、身份证号与手机号；本仓库 `.gitignore` 已默认屏蔽所有病历文件、音频及 WorkBuddy 鉴权配置，**请勿将真实病历上传至公开仓库**。
2. **医生复核**：AI 产出内容仅为病历初稿，药名、剂量单位（mg/g）及关键阴阳性体征务必由执业医师核对确认后再录入电子病历系统（HIS）。
