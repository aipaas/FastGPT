#!/usr/bin/env bash
# 155 前端构建：后端 21555 直接 serve frontend/dist，改完前端必须重build 才生效
set -u
export PATH=/home/ubuntu/npm-global/bin:$PATH
cd /home/ubuntu/AI_Builder_ENV/frontend || exit 1
echo "node=$(node -v) npm=$(npm -v)"
npm run build 2>&1 | tail -25
echo "--- dist:"
ls -l dist/assets | tail -5
