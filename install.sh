#!/usr/bin/env bash
set -euo pipefail

HOME_DIR="$HOME"
TEMPLATE="general"
UNINSTALL=0

while [[ $# -gt 0 ]]; do
  case "$1" in
    --home-dir)
      HOME_DIR="$2"
      shift 2
      ;;
    --template)
      TEMPLATE="$2"
      shift 2
      ;;
    --uninstall)
      UNINSTALL=1
      shift
      ;;
    -h|--help)
      echo "用法: bash install.sh [--home-dir <path>] [--template general|inpatient] [--uninstall]"
      exit 0
      ;;
    *)
      echo "未知参数: $1" >&2
      exit 1
      ;;
  esac
done

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SKILL_SRC="$SCRIPT_DIR/skills/medical-record/SKILL.md"
TEMPLATE_SRC="$SCRIPT_DIR/templates/inpatient_admission.md"
SAMPLE_SRC="$SCRIPT_DIR/tests/sample_dialogue.txt"

SKILL_DEST_DIR="$HOME_DIR/.workbuddy/skills/medical-record"
SKILL_DEST="$SKILL_DEST_DIR/SKILL.md"
CLAW_DIR="$HOME_DIR/WorkBuddy/Claw"
TEST_INBOX_DIR="$CLAW_DIR/test_inbox"
TEST_SAMPLES_DIR="$CLAW_DIR/test_samples"

LATEST_FILE="$CLAW_DIR/最新病历.md"
TODAY_FILE="$CLAW_DIR/今日病历合集.md"
PROCESSED_FILE="$CLAW_DIR/processed_ids.txt"
PROMPT_OUT_FILE="$CLAW_DIR/自动化任务提示词_直接复制.txt"
SAMPLE_DEST_FILE="$TEST_SAMPLES_DIR/sample_outpatient_dialogue.txt"

if [[ "$UNINSTALL" -eq 1 ]]; then
  echo "=== 卸载 WorkBuddy 病历助手 Skill ==="
  if [[ -d "$SKILL_DEST_DIR" ]]; then
    rm -rf "$SKILL_DEST_DIR"
    echo "[已删除] 技能目录: $SKILL_DEST_DIR"
  else
    echo "[跳过] 未发现技能目录: $SKILL_DEST_DIR"
  fi
  echo "[已保留] 本地病历缓存目录未删除（防止误删历史记录）: $CLAW_DIR"
  exit 0
fi

if [[ ! -f "$SKILL_SRC" ]]; then
  echo "未找到源文件: $SKILL_SRC" >&2
  exit 1
fi

echo "=========================================================="
echo "  影石 Mic Pro × WorkBuddy 病历助手（路线 1）一键部署"
echo "=========================================================="
echo "目标用户目录: $HOME_DIR"
echo "病历模板类型: $TEMPLATE"
echo ""

mkdir -p "$SKILL_DEST_DIR" "$CLAW_DIR" "$TEST_INBOX_DIR" "$TEST_SAMPLES_DIR"

python3 - "$SKILL_SRC" "$SKILL_DEST" "$CLAW_DIR" "$TEMPLATE" "$TEMPLATE_SRC" <<'PY'
import pathlib, re, sys

skill_src, skill_dest, claw_dir, template, template_src = sys.argv[1:6]
content = pathlib.Path(skill_src).read_text(encoding="utf-8")
note = f"\n> **已部署绝对路径（本机）**：`{claw_dir}`\n"
content = re.sub(r"^(## 本地缓存目录约定\r?\n)", r"\1" + note, content, count=1, flags=re.MULTILINE)

if template == "inpatient":
    t_path = pathlib.Path(template_src)
    if t_path.exists():
        raw = t_path.read_text(encoding="utf-8")
        m = re.search(r"```text\r?\n(.*?)\r?\n```", raw, flags=re.DOTALL)
        if m:
            content += (
                "\n\n## 本机启用模板覆盖（住院入院 / 首次病程记录模板）\n"
                "输出时请优先使用以下住院模板结构替代上方门诊模板：\n\n"
                f"```text\n{m.group(1)}\n```\n"
            )

pathlib.Path(skill_dest).write_text(content, encoding="utf-8")
PY

echo "[1/5] 已安装技能文件: $SKILL_DEST"

if [[ -f "$SAMPLE_SRC" ]]; then
  cp "$SAMPLE_SRC" "$SAMPLE_DEST_FILE"
  echo "[2/5] 已部署无硬件测试样例: $SAMPLE_DEST_FILE"
else
  echo "[2/5] 未找到测试样例源文件，已跳过: $SAMPLE_SRC"
fi

if [[ ! -f "$PROCESSED_FILE" ]]; then
  : > "$PROCESSED_FILE"
  echo "[3/5] 已初始化防重账本: $PROCESSED_FILE"
else
  echo "[3/5] 已保留现有防重账本: $PROCESSED_FILE"
fi

if [[ ! -f "$LATEST_FILE" ]]; then
  cat > "$LATEST_FILE" <<'EOF'
尚无已预生成的病历。请用影石 Mic Pro 录完并停止同步，等待后台任务生成；无设备测试时可在微信 ClawBot 发送「测试病历」或直接发送语音+「整理病历」。
EOF
  echo "[4/5] 已初始化最新病历缓存: $LATEST_FILE"
else
  echo "[4/5] 已保留现有最新病历缓存: $LATEST_FILE"
fi

TODAY_STR="$(date +%Y-%m-%d)"
if [[ ! -f "$TODAY_FILE" ]]; then
  printf "## %s 今日病历合集\n\n（暂无记录）\n" "$TODAY_STR" > "$TODAY_FILE"
  echo "      已初始化今日病历合集: $TODAY_FILE"
else
  echo "      已保留现有今日病历合集: $TODAY_FILE"
fi

cat > "$PROMPT_OUT_FILE" <<EOF
请静默检查并处理影石 Mic Pro 同步的最新问诊录音（以及无硬件测试目录 test_inbox 中的模拟文件），仅写入本地缓存文件，不要尝试向微信推送消息或创建通知：

1. 本地缓存目录为：$CLAW_DIR
   如目录、$TEST_INBOX_DIR 或 $PROCESSED_FILE 不存在，先自动创建。
2. 读取 $PROCESSED_FILE 中已处理过的记录 ID 列表。
3. 依次检查两个输入源，选出最新一条尚未处理的有效记录：
   - 【正式数据源】通过已连接的「腾讯会议」连接器或 WorkBuddy 资料库，获取最近 4 小时内最新一条已完成语音转写（非“正在转写/上传中”）的录音记录，其 ID 为该录音唯一 ID；
   - 【无硬件测试源】检查 $TEST_INBOX_DIR 目录下最新的未处理文件（支持 .txt / .md 文本，或 .mp3 / .wav / .m4a / .ogg 音频；若为音频请先调用语音转写转为文字），其防重 ID 记为 test_inbox:<文件名>。
4. 若两个数据源都没有未在 $PROCESSED_FILE 中的有效记录，直接输出 "NOOP（无新的已完成转写录音）" 并立刻结束任务，不要修改 $LATEST_FILE，也不要编造任何内容。
5. 若存在新的有效记录，请严格调用 medical-record Skill 的临床规范（纯文本结构、严禁编造未提及体征、自动脱敏姓名与手机号），生成结构化病历草稿：
   - 将本次生成的单份病历覆盖写入：$LATEST_FILE
   - 检查 $TODAY_FILE 是否包含今天日期的标题（如 ## YYYY-MM-DD）；若不是今天的日期则重置为今天的日期标题，再将本次病历连同时间戳分隔线追加写入 $TODAY_FILE 末尾。
   - 将本次记录的唯一 ID（或 test_inbox:<文件名>）追加写入 $PROCESSED_FILE。
6. 完成后仅在当前任务输出 "OK：已预生成病历并更新本地缓存" 即可。
EOF

echo "[5/5] 已生成自动化提示词（含本机真实路径）: $PROMPT_OUT_FILE"
echo ""
echo "部署完成！请重启 WorkBuddy 桌面端，并按 README.md 完成连接器与微信 ClawBot 扫码绑定。"
echo "无麦克风自测：微信发「测试病历」，或发语音+「整理病历」，或把 $SAMPLE_DEST_FILE 复制到 $TEST_INBOX_DIR 后在「自动化」点「立即执行」。"
