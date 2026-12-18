# WorkBuddy AI 资料库中台 · 独立移植包（方案 B · v2.0）

这是一份可直接发给朋友、**100% 物理独立、已完全脱敏**的部署包。包含小程序前端、5 个 CloudBase 云函数、一键参数初始化脚本、v2.0 一图流指引以及完整 7 步部署手册。

## 一图流概览

- 外行极简版（1 分钟看懂）：[docs/cloud-v2-simple.png](./docs/cloud-v2-simple.png)
- 详细操作手册版（完整 SOP）：[docs/cloud-v2-manual.png](./docs/cloud-v2-manual.png)

## 目录结构

- `miniprogram/`：微信小程序源码（首页 4 色巡检倒计时 + 双时间显示 + `Skill 产物` 病历详情 + 开关式自动续期推送配置 + AI 流水线看板）
- `cloudfunctions/`：5 个核心云函数（`pipelineHub`、`ingestWorkBuddy`、`listFiles`、`manageSubscribe`、`syncWorkBuddy`）
- `scripts/init_for_friend.ps1`：Windows 一键初始化脚本（自动回填参数 + 生成随机 `INGEST_TOKEN` + 生成环境变量与 WorkBuddy 定时任务提示词）
- `templates/`：首次联调测试问诊样例 & 定时任务提示词模板
- `docs/`：v2.0 外行极简版 & 详细 SOP 一图流图片
- `tests/test_cloud_ingest.js`：入库云函数本地单元测试
- `DEPLOY_GUIDE.md`：**完整 7 步保姆级部署手册与 9 项密钥/ID 总表**

## 快速开始

1. 先完整阅读 [DEPLOY_GUIDE.md](./DEPLOY_GUIDE.md) 第一部分，收集小程序 `AppID` / `AppSecret`、订阅模板 ID 与 CloudBase `EnvID`。
2. 在 PowerShell 运行 `.\scripts\init_for_friend.ps1` 一键完成配置生成。
3. 上传云函数、绑定 HTTP 路由、上传小程序体验版并粘贴极简定时任务提示词即可投入日常使用。
