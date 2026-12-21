#!/usr/bin/env bash
# Optional downloader for the local UVR MDX-Net vocal separation model on macOS.
set -euo pipefail

NAME="UVR-MDX-NET-Voc_FT.onnx"
PRIMARY="https://github.com/lululu0515/Phonalyze/releases/download/v1.0.0/${NAME}"
FALLBACK="https://github.com/TRvlvr/model_repo/releases/download/all_public_uvr_models/${NAME}"
EXPECTED="534b2070fcc7df514b13ef660dc8cbb328679c2374d04354a5c42bb14ecce111"

DIR="${HOME}/Library/Application Support/Phonalyze/models"
MODEL="${DIR}/${NAME}"

sha256_of() {
  shasum -a 256 "$1" | awk '{print tolower($1)}'
}

if [[ -f "$MODEL" ]]; then
  if [[ "$(sha256_of "$MODEL")" == "$EXPECTED" ]]; then
    echo "模型已安装，校验通过：$MODEL"
    exit 0
  fi
  echo "已有同名文件，但校验值不符。原文件已保留，请先移走后重试：$MODEL" >&2
  exit 1
fi

mkdir -p "$DIR"
PARTIAL="${DIR}/${NAME}.$$.part"
trap 'rm -f "$PARTIAL"' EXIT

echo "正在从 GitHub 下载可选的人声分离模型 ${NAME} …"
if ! curl --fail --location --proto '=https' --connect-timeout 20 --max-time 900 -o "$PARTIAL" "$PRIMARY"; then
  echo "本项目 Releases 下载失败，尝试从 UVR 原始仓库获取…"
  rm -f "$PARTIAL"
  curl --fail --location --proto '=https' --connect-timeout 20 --max-time 900 -o "$PARTIAL" "$FALLBACK"
fi

if [[ "$(sha256_of "$PARTIAL")" != "$EXPECTED" ]]; then
  echo "下载文件的 SHA-256 校验失败，未安装模型。请检查网络后重试。" >&2
  exit 1
fi

mv -n "$PARTIAL" "$MODEL"
if [[ ! -f "$MODEL" ]] || [[ "$(sha256_of "$MODEL")" != "$EXPECTED" ]]; then
  echo "无法保存模型文件，请检查目标目录权限：$MODEL" >&2
  exit 1
fi
trap - EXIT
echo "模型已安装。请重新启动 Phonalyze：$MODEL"
