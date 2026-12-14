param(
    [string]$HomeDir = $env:USERPROFILE,
    [ValidateSet("general", "inpatient")]
    [string]$Template = "general",
    [switch]$Uninstall
)

$ErrorActionPreference = "Stop"

$RepoRoot = Split-Path -Parent $MyInvocation.MyCommand.Path
$SkillSrc = Join-Path $RepoRoot "skills\medical-record\SKILL.md"
$TemplateSrc = Join-Path $RepoRoot "templates\inpatient_admission.md"
$SampleSrc = Join-Path $RepoRoot "tests\sample_dialogue.txt"

$SkillDestDir = Join-Path $HomeDir ".workbuddy\skills\medical-record"
$SkillDest = Join-Path $SkillDestDir "SKILL.md"
$ClawDir = Join-Path $HomeDir "WorkBuddy\Claw"
$TestInboxDir = Join-Path $ClawDir "test_inbox"
$TestSamplesDir = Join-Path $ClawDir "test_samples"

$LatestFile = Join-Path $ClawDir "最新病历.md"
$TodayFile = Join-Path $ClawDir "今日病历合集.md"
$ProcessedFile = Join-Path $ClawDir "processed_ids.txt"
$PromptOutFile = Join-Path $ClawDir "自动化任务提示词_直接复制.txt"
$SampleDestFile = Join-Path $TestSamplesDir "sample_outpatient_dialogue.txt"

$Utf8NoBom = New-Object System.Text.UTF8Encoding($false)

if ($Uninstall) {
    Write-Host "=== 卸载 WorkBuddy 病历助手 Skill ===" -ForegroundColor Yellow
    if (Test-Path $SkillDestDir) {
        Remove-Item -Path $SkillDestDir -Recurse -Force
        Write-Host "[已删除] 技能目录: $SkillDestDir" -ForegroundColor Green
    } else {
        Write-Host "[跳过] 未发现技能目录: $SkillDestDir" -ForegroundColor Gray
    }
    Write-Host "[已保留] 本地病历缓存目录未删除（防止误删历史记录）: $ClawDir" -ForegroundColor Cyan
    Write-Host "如需彻底清理缓存，请手动删除上述目录。请重启 WorkBuddy 桌面端使卸载生效。" -ForegroundColor White
    exit 0
}

Write-Host "==========================================================" -ForegroundColor Cyan
Write-Host "  影石 Mic Pro × WorkBuddy 病历助手（路线 1）一键部署" -ForegroundColor Cyan
Write-Host "==========================================================" -ForegroundColor Cyan
Write-Host "目标用户目录: $HomeDir"
Write-Host "病历模板类型: $Template"
Write-Host ""

if (-not (Test-Path $SkillSrc)) {
    throw "未找到源文件: $SkillSrc"
}

# 1. 创建目录（含无硬件测试目录）
New-Item -ItemType Directory -Path $SkillDestDir -Force | Out-Null
New-Item -ItemType Directory -Path $ClawDir -Force | Out-Null
New-Item -ItemType Directory -Path $TestInboxDir -Force | Out-Null
New-Item -ItemType Directory -Path $TestSamplesDir -Force | Out-Null

# 2. 组装并写入 SKILL.md（注入当前电脑绝对路径，避免 AI 找错目录）
$bt = [string][char]96
$fence = $bt * 3
$skillContent = [System.IO.File]::ReadAllText($SkillSrc, $Utf8NoBom)
$resolvedPathNote = "`n> **已部署绝对路径（本机）**：$bt$ClawDir$bt`n"
$skillContent = $skillContent -replace "(?m)^(## 本地缓存目录约定\r?\n)", "`$1$resolvedPathNote"

if ($Template -eq "inpatient" -and (Test-Path $TemplateSrc)) {
    $inpatientRaw = [System.IO.File]::ReadAllText($TemplateSrc, $Utf8NoBom)
    if ($inpatientRaw -match "(?s)${fence}text\r?\n(.*?)\r?\n${fence}") {
        $inpatientBody = $Matches[1]
        $skillContent = $skillContent + "`n`n## 本机启用模板覆盖（住院入院 / 首次病程记录模板）`n输出时请优先使用以下住院模板结构替代上方门诊模板：`n`n${fence}text`n$inpatientBody`n${fence}"
    }
}

[System.IO.File]::WriteAllText($SkillDest, $skillContent, $Utf8NoBom)
Write-Host "[1/5] 已安装技能文件: $SkillDest" -ForegroundColor Green

# 3. 拷贝无硬件测试样例
if (Test-Path $SampleSrc) {
    $sampleText = [System.IO.File]::ReadAllText($SampleSrc, $Utf8NoBom)
    [System.IO.File]::WriteAllText($SampleDestFile, $sampleText, $Utf8NoBom)
    Write-Host "[2/5] 已部署无硬件测试样例: $SampleDestFile" -ForegroundColor Green
} else {
    Write-Host "[2/5] 未找到测试样例源文件，已跳过: $SampleSrc" -ForegroundColor Yellow
}

# 4. 初始化缓存文件（不覆盖已有病历记录）
if (-not (Test-Path $ProcessedFile)) {
    [System.IO.File]::WriteAllText($ProcessedFile, "", $Utf8NoBom)
    Write-Host "[3/5] 已初始化防重账本: $ProcessedFile" -ForegroundColor Green
} else {
    Write-Host "[3/5] 已保留现有防重账本: $ProcessedFile" -ForegroundColor Yellow
}

if (-not (Test-Path $LatestFile)) {
    $initLatest = "尚无已预生成的病历。请用影石 Mic Pro 录完并停止同步，等待后台任务生成；无设备测试时可在微信 ClawBot 发送「测试病历」或直接发送语音+「整理病历」。"
    [System.IO.File]::WriteAllText($LatestFile, $initLatest, $Utf8NoBom)
    Write-Host "[4/5] 已初始化最新病历缓存: $LatestFile" -ForegroundColor Green
} else {
    Write-Host "[4/5] 已保留现有最新病历缓存: $LatestFile" -ForegroundColor Yellow
}

$todayStr = Get-Date -Format "yyyy-MM-dd"
if (-not (Test-Path $TodayFile)) {
    $initToday = "## $todayStr 今日病历合集`n`n（暂无记录）`n"
    [System.IO.File]::WriteAllText($TodayFile, $initToday, $Utf8NoBom)
    Write-Host "      已初始化今日病历合集: $TodayFile" -ForegroundColor Green
} else {
    Write-Host "      已保留现有今日病历合集: $TodayFile" -ForegroundColor Yellow
}

# 5. 生成可直接复制进 WorkBuddy「自动化」的提示词文件（支持正式连接器 + test_inbox 无硬件测试源）
$automationText = @"
请静默检查并处理影石 Mic Pro 同步的最新问诊录音（以及无硬件测试目录 test_inbox 中的模拟文件），仅写入本地缓存文件，不要尝试向微信推送消息或创建通知：

1. 本地缓存目录为：$ClawDir
   如目录、$TestInboxDir 或 $ProcessedFile 不存在，先自动创建。
2. 读取 $ProcessedFile 中已处理过的记录 ID 列表。
3. 依次检查两个输入源，选出最新一条尚未处理的有效记录：
   - 【正式数据源】通过已连接的「腾讯会议」连接器或 WorkBuddy 资料库，获取最近 4 小时内最新一条已完成语音转写（非“正在转写/上传中”）的录音记录，其 ID 为该录音唯一 ID；
   - 【无硬件测试源】检查 $TestInboxDir 目录下最新的未处理文件（支持 .txt / .md 文本，或 .mp3 / .wav / .m4a / .ogg 音频；若为音频请先调用语音转写转为文字），其防重 ID 记为 test_inbox:<文件名>。
4. 若两个数据源都没有未在 $ProcessedFile 中的有效记录，直接输出 "NOOP（无新的已完成转写录音）" 并立刻结束任务，不要修改 $LatestFile，也不要编造任何内容。
5. 若存在新的有效记录，请严格调用 medical-record Skill 的临床规范（纯文本结构、严禁编造未提及体征、自动脱敏姓名与手机号），生成结构化病历草稿：
   - 将本次生成的单份病历覆盖写入：$LatestFile
   - 检查 $TodayFile 是否包含今天日期的标题（如 ## YYYY-MM-DD）；若不是今天的日期则重置为今天的日期标题，再将本次病历连同时间戳分隔线追加写入 $TodayFile 末尾。
   - 将本次记录的唯一 ID（或 test_inbox:<文件名>）追加写入 $ProcessedFile。
6. 完成后仅在当前任务输出 "OK：已预生成病历并更新本地缓存" 即可。
"@

[System.IO.File]::WriteAllText($PromptOutFile, $automationText, $Utf8NoBom)
Write-Host "[5/5] 已生成自动化提示词（含本机真实路径）: $PromptOutFile" -ForegroundColor Green

Write-Host ""
Write-Host "==========================================================" -ForegroundColor Cyan
Write-Host "  本地文件部署完成！接下来只需在界面上完成 4 步：" -ForegroundColor Cyan
Write-Host "==========================================================" -ForegroundColor Cyan
Write-Host "1. 重启 WorkBuddy 桌面端（必须完全退出再打开，加载新技能）"
Write-Host "2. 在 WorkBuddy 桌面端配置 2 个入口："
Write-Host "   - 左侧「专家·技能·连接器 -> 连接器 -> 腾讯会议」点连接授权（与手机同一腾讯账号）"
Write-Host "   - 左侧「Claw 设置 -> 微信 ClawBot 集成 -> 配置」用接收病历的微信扫码绑定"
Write-Host "   - 设置中开启「防休眠模式」，电脑保持开机联网"
Write-Host "3. 在 WorkBuddy「自动化 -> 添加任务」中新建定时任务："
Write-Host "   - 频率：出诊时段（如 08:30-12:00 / 14:00-17:30）每 5 分钟"
Write-Host "   - 关联连接器「腾讯会议」和技能「medical-record」"
Write-Host "   - 提示词：直接打开并复制这个文件里的全部内容："
Write-Host "     $PromptOutFile" -ForegroundColor Yellow
Write-Host "4. 无麦克风也可立刻全链路自测（详见 tests\TEST_GUIDE.md）：" -ForegroundColor Green
Write-Host "   - 微信发「测试病历」：自动用内置模拟问诊生成病历并写缓存"
Write-Host "   - 微信按住说话口述问诊（或发音频）+「整理病历」：测真实语音转写"
Write-Host "   - 把 $SampleDestFile 复制一份放进 $TestInboxDir，"
Write-Host "     在「自动化」点「立即执行」-> 弹窗勾选「总是允许」-> 微信发「病历」1 秒取回！"
Write-Host ""
