# P2T（PDF 解析）Mock 与真实 MinerU 服务对齐改动文档 — 2026-09-05

> 目标：让 mock 的 P2T 接口在**请求处理与返回内容**上尽量与真实 MinerU 服务一致，便于脱离真实服务测试 FastGPT 的 PDF 解析链路。
> 说明：mock 无真实 OCR 引擎，对齐重点是**协议与返回格式**一致；实际使用场景均为**多页 PDF**（单页仅作简单回归）。mock 在本地生成与真实结构/格式一致的内容并返回真实页数，唯一方案见 §5。
> 实测对象：真实 `http://10.74.124.138:30085/v1/pdfparse`（MinerU P2T，鉴权 `damingwangchao`）；mock `http://127.0.0.1:8082/v1/pdfparse`。

---

## 1 实测方法

- 样张：**单页 PDF**，含 ①纯文本 ②图片区（矢量图形）③公式区，ImageMagick 生成，`/tmp/sample.pdf`（约 73KB，base64 约 97KB，生成命令见附录 A）。
- 同一文件分别以 **multipart/form-data、字段名 `file`** 上传到真实服务与 mock。
- 响应产物：`/tmp/real_resp.json`（真实）、`/tmp/mock_resp.json`（mock）。

## 2 真实服务行为（实测）

### 2.1 请求
| 项 | 值 |
|---|---|
| 方法/路径 | `POST /v1/pdfparse`（GET → 405）|
| 鉴权 | 必须 `Authorization: Bearer damingwangchao`；缺失 → `401 {"detail":"Not authenticated"}` |
| 请求体 | **multipart/form-data**，文件字段名 `file`；缺该字段 → `422 … ('body','file') Field required` |
| 耗时 | 约 6s（含 OCR），与文件大小相关 |

### 2.2 返回 JSON（实测 200）
```json
{
  "pages": 1,
  "markdown": "# P2T Interface Test - MinerU\n## vs Mock\n\nThis page contains plain text, an inline figure, and a math formula.\n\n![](data:image/jpeg;base64,<Base64…>)\n\nInline formula: E = mc^2, integral\\_0^1 x^2 dx = 1/3\n\n$$\nx ^ {\\wedge} 2 + y ^ {\\wedge} 2 = r ^ {\\wedge} 2\n$$\n\ncaption block",
  "error": null
}
```
关键点：
- `pages`：**真实页数**（样张 = 1）。
- `markdown` 里的元素组织方式：
  - 标题/正文 → 普通 Markdown 文本（`#`、`##`、段落、`\_` 转义等由 MinerU 输出）；
  - **图片 → 内联 `![](data:image/<格式>;base64,<Base64>)`**（整图以 data URL 直接内嵌）；
  - **公式 → `$$ … $$` 块**（LaTeX 风格，MinerU 会按 OCR 识别结果转写）；
- `error`：成功为 `null`。

### 2.3 多页 PDF 实测（2 页样例，追加验证）

将样张拼成 2 页（`/tmp/two_page.pdf`，145KB）上传真实服务：

```json
{
  "pages": 2,
  "markdown": "<两页内容连续拼排为一份 markdown：第1页标题/正文/图片/公式 → 第2页同结构，共 2 段 data:image、2 个 $$…$$ 块>",
  "error": null
}
```

- `pages` = **真实页数（2）**。
- `markdown` = **整份文档合并为一份**：多页内容按页顺序连续拼排（页与页之间以重复的标题自然分隔，非分页返回、无分页边界结构）。
- 图片/公式按页出现：2 页 → 2 个 `![](data:image/…)`、2 个 `$$…$$`。
- 耗时约 6.5s（真实服务处理成本主要看页数/复杂度；如需用真实服务压测，其文件大小/页数上限与超时需另行确认）。

> 结论：FastGPT 消费形态是「一次请求、返回一份 markdown」，`pages` 只是元信息。mock 支持多页的关键 = **`pages` 给真实页数** + **返回合法整份 markdown（含跨页图/公式段）**，并不需要按页切分返回。

## 3 当前 mock 行为对照（同一份样张）

| 维度 | 真实服务 | 当前 mock | 结论 |
|---|---|---|---|
| 方法/路径 | `POST /v1/pdfparse` | `/v1/pdfparse` 与 `/parse/file` 兼容 | ✅（mock 兼容旧路径，真实仅 `/v1/pdfparse`）|
| 鉴权 | 必须 Bearer（缺失 401） | 不校验 | ⚠️ mock 更宽松 |
| 请求体 | multipart `file` | multipart `file` | ✅ 一致 |
| 返回顶层 | `{pages, markdown, error}` | 同 | ✅ 结构一致 |
| `pages` | 真实页数（样张=1） | `len(bytes)//3000` 估算（样张误算为 **24**）| ❌ 需修正 |
| `markdown` 内容 | 真实 OCR：正文 + 内联 base64 图 + `$$…$$` 公式 | 占位假内容（`[Mock 内容 …]模拟文档内容占位文字…`），无图片/公式段 | ❌ 需对齐 |
| `markdown` 格式 | 图=data URL；公式=`$$` 块 | 无 | ❌ 需对齐格式 |
| `error` | null | null | ✅ |
| 响应耗时 | ~6s | ~0.004s | 差异属预期，不需对齐 |

## 4 现状差距小结（mock 要改的点）

1. **`pages` 计算不真实（单页与多页都错）**：mock 按文件字节数估算（`len//3000`），1 页样例返回 24、多页同样失真。需改为**真实页数**（扫描 PDF `Pages /Count` 或数 `/Type /Page`）或可配置覆盖。
2. **markdown 缺少真实服务的元素格式**：无 `![](data:image/...)` 内联图片、无 `$$…$$` 公式块。
3. **markdown 未反映多页形态**：真实为"整份一份、多页连续拼排"；mock 需按 §5 唯一方案把样例页按页循环 N 份拼为一个连续 markdown，以对齐真实的多页返回。
4. **markdown 内容为占位**：不含所解析文档的真实文字/图/公式（本地离线时无法 OCR，需按 §5 唯一方案用"真实格式一致的多页样例"补齐格式）。
5. **鉴权不一致（视需要）**：真实强制 Bearer；mock 不校验。
6. **路径**：mock 多一个 `/parse/file` 别名（历史兼容，建议保留，但标注与真实差异）。

## 5 mock 改动方案（唯一方案：本地生成"真实格式一致"的多页样例）

> 实际使用场景均为**多页 PDF**（单页仅作简单回归）。mock 没有真实 OCR 引擎，因此对齐方式唯一确定为：**本地离线生成与真实返回结构/格式一致的 markdown，并返回真实页数；多页按页拼排**，使 FastGPT 的解析/入库/渲染链路与接真实服务一致。

- **`pages`：返回真实页数（单页/多页均准确）**
  - 轻量扫描 PDF：读取根对象 `Pages` 树的 `/Count`，或统计 `/Type /Page` 出现次数（不依赖 PDF 库）；
  - 兜底：运行期 `/mock/config` 增 `pdf_pages` 可手动覆盖。
- **markdown：重组为真实风格，并支持多页拼排**
  - 固定"样例页"内容（正文 + 内联图 + 公式）：
    ```markdown
    # 解析样例文档

    这是正文段落…

    ![](data:image/jpeg;base64,<占位 JPEG Base64>)

    公式示例：

    $$
    E = m c ^ 2
    $$
    ```
  - **多页（默认场景）**：探测到页数 N 后，把上面样例页**按页循环拼 N 份**，返回一个连续 markdown（对齐真实"整份一份、多页连续拼排"，页与页之间以标题自然分隔）；图片/公式随页数出现 N 次。N=1 即单页样例，仅在简单回归时出现。
  - 占位图为 tiny base64 JPEG、公式为固定 LaTeX，输出**确定性**；内容可经 `/mock/config` 覆盖。
- **错误语义与返回对齐真实**：
  - 缺 `file`（空上传）→ `422`（现状不报错，需补校验）；可选启用鉴权开关时，无 Bearer → `401`；
  - 成功 → `{pages, markdown, error: null}`；解析失败 → `error` 非 null（结构待抓取真实失败样例补充）。
- **路径**：保留 `/v1/pdfparse`（与真实一致）；`/parse/file` 作为历史兼容别名保留（文档中注明真实服务仅 `/v1/pdfparse`）。

## 6 对齐前待确认事项

1. 真实服务是否支持额外可选参数（如 `is_ocr` / `language` 等）——本次未探明，建议抓真实 FastGPT 的一次调用确认完整请求体与头。
2. FastGPT「customPdfParse」配置真实服务时实际发送的**鉴权头与字段名**，确认 mock 是否要对等校验/透传。
3. 对齐后需用 FastGPT 端到端回归（上传含图+公式的**多页** PDF，检查解析 Markdown 是否正常入库/渲染）。

## 7 测试用请求/返回样例（回归基线）

### 请求（与真实同形）
```bash
curl -X POST http://<mock或真实>:<port>/v1/pdfparse \
  -H "Authorization: Bearer damingwangchao" \
  -F "file=@sample.pdf;type=application/pdf"
```

> 多页回归基线：把 `file` 换成 `/tmp/two_page.pdf`，期望返回 `pages: 2`、markdown 为两页拼排的一份。

### 期望的「对齐版」返回示例（与真实结构一致）
```json
{
  "pages": 1,
  "markdown": "# P2T Interface Test - MinerU\n\nThis page contains plain text, an inline figure, and a math formula.\n\n![](data:image/jpeg;base64,<Base64 占位图>)\n\n$$\nx ^ 2 + y ^ 2 = r ^ 2\n$$\n\ncaption block",
  "error": null
}
```

## 附录 A：样张生成命令（可复现）

```bash
cd /tmp
# 1) 生成含"文本+图片区+公式"的单页位图（A4 150dpi）
magick -size 1240x1754 xc:white \
  -font DejaVu-Sans -fill black \
  -pointsize 44 -annotate +80+110 "P2T Interface Test - MinerU 真实服务 vs Mock" \
  -pointsize 28 -annotate +80+200 "This page contains plain text, an inline figure, and a math formula." \
  -pointsize 28 -annotate +80+260 "Goal: compare real /v1/pdfparse behavior with our mock, then align request/response." \
  -fill "#dce9f7" -draw "rectangle 80,340 700,760" \
  -fill "#2f6fb2" -draw "rectangle 140,380 300,520" \
  -draw "circle 480,430 480,520" \
  -fill black -pointsize 26 -annotate +80+820 "Figure 1: sample picture block (vector shapes on canvas)." \
  -pointsize 30 -annotate +80+930 "Inline formula: E = mc^2, integral_0^1 x^2 dx = 1/3" \
  -pointsize 28 -annotate +80+1010 "Second paragraph: MinerU extracts markdown from the PDF page." \
  -pointsize 42 -annotate +120+1250 "x^2 + y^2 = r^2" \
  -fill "#f0f0f0" -stroke black -strokewidth 2 -draw "rectangle 100,1320 700,1500" \
  -fill black -stroke none -annotate +120+1460 "caption block" \
  sample.png
# 2) 转单页 PDF
magick sample.png sample.pdf
# 3) 拼 2 页（多页回归用）
magick sample.png sample.png two_page.pdf
# 4) base64（如需）
base64 -w0 sample.pdf | wc -c
```

## 附录 B：本次实测产物

| 文件 | 说明 |
|---|---|
| `/tmp/sample.pdf` | 单页样张（文本+图+公式）|
| `/tmp/two_page.pdf` | 2 页样张（多页回归用）|
| `/tmp/real_resp.json` | 真实服务单页返回（含 35KB 内联 base64 图）|
| `/tmp/real2.json` | 真实服务 2 页返回（`pages=2`，markdown 两页拼排）|
| `/tmp/mock_resp.json` | 当前 mock 单页返回 |

## 8 实施记录（2026-09-05 已落地）

按 §5 唯一方案实现于 `backend/tools/mock_llm_server.py`：

- 新增 `_pdf_page_count()`：轻量统计 PDF 真实页数（`/Type /Page` 数减去 `/Type /Pages`），不依赖 PDF 库。
- 新增 `_pdf_sample_markdown()`：生成真实 MinerU 风格的"样例页"（正文 + `![](data:image/jpeg;base64,…)` 内联图 + `$$…$$` 公式），**多页按 N 循环拼排为一份连续 markdown**。
- `_handle_parse_file()`：缺/空 `file` → `422`（pydantic 语义，与真实一致）；返回 `{pages, markdown, error:null}`；`pages` 支持 `/mock/config` 的 `pdf_pages` 覆盖。
- `_config` 新增 `pdf_pages`（默认 null=自动探测）、`pdf_sample_markdown`（整体覆盖样例，默认 null）。

线上验证（8082 实例已重启为新代码）：
- `/tmp/sample.pdf` → `pages:1`、含 1 图 + 1 公式 ✅
- `/tmp/two_page.pdf` → `pages:2`、含 2 图 + 2 公式 ✅
- 缺 `file` → HTTP 422 ✅
- `/mock/config {"pdf_pages":5}` → 返回 `pages:5`；复位后回 `2` ✅
