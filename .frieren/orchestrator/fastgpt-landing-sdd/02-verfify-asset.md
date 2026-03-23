# 静态资源检查与本地化

本文档定义了将 ccode 外链静态资源迁移为项目本地静态资源的流程：扫描当前代码改动，找出所有引用 ccode 外链的图片资源，将其下载保存至项目静态资源目录并更新引用路径。

---

## 步骤一 扫描当前改动内容

### 1.1 获取当前代码改动

执行以下命令，获取工作区中所有已修改或新增的文件内容：

```bash
# 查看工作区改动（含未暂存）
git diff HEAD

# 如果有新增文件（untracked），也需要检查
git status
```

### 1.2 识别 ccode 外链引用

在改动内容中，搜索所有以 `https://ccode.uedc.sangfor.com.cn` 开头的静态资源链接：

| 引用类型 | 示例 | 是否需要处理 |
| --- | --- | --- |
| 模板中的 src 属性外链 | `src="https://ccode.uedc.sangfor.com.cn/task/260313/static1DUSbZi2.png"` | ✅ 需要 |
| JS/TS 中的字符串资源 URL | `url: 'https://ccode.uedc.sangfor.com.cn/...'` | ✅ 需要 |
| 已通过 import 引入的本地资源 | `import icon from '../assets/imgs/icon.png'` | ❌ 已处理，跳过 |
| href 中的页面跳转链接 | `href="https://..."` | ❌ 非资源，跳过 |

> **判断标准**：凡是以 `https://ccode.uedc.sangfor.com.cn/task/{taskId}/{filename}` 格式出现的图片/视频等静态资源 URL，必须下载到本地后替换。

```bash
# 快速搜索是否存在 ccode 外链
grep -r "ccode.uedc.sangfor.com.cn" src/
```

---

## 步骤二 规划本地资源路径

### 2.1 资源存放目录

所有图片资源保存至 `{{assets_url}}/imgs/` 目录。

### 2.2 资源命名规范

根据图片的使用语义命名，格式为 `{section}-{type}-{variant}.{ext}`（遵循 `kebab-case`）。

**例如当前改动中识别到的 ccode 资源清单**：

| ccode 原始文件名 | 使用语义 | 本地保存路径 |
| --- | --- | --- |
| `static1DWwlTf2.png` | 定价卡片·知识库图标（云订阅版） | `{{assets_url}}/imgs/pricing-icon-knowledge-cloud.png` |
| `static1DWwlTf3.png` | 定价卡片·平台能力图标（云订阅版） | `{{assets_url}}/imgs/pricing-icon-platform-cloud.png` |
| `static1DWwlTf4.png` | 定价卡片·安全能力图标（云订阅版） | `{{assets_url}}/imgs/pricing-icon-security-cloud.png` |
| `static1DWwlTf5.png` | 定价卡片·应用搭建图标（云订阅版） | `{{assets_url}}/imgs/pricing-icon-app-build-cloud.png` |
| `static1DWwlTf6.png` | 定价卡片·应用评测图标（云订阅版） | `{{assets_url}}/imgs/pricing-icon-app-eval-cloud.png` |
| `static1DWwlTf8.png` | 定价卡片·知识库图标（私有化部署版） | `{{assets_url}}/imgs/pricing-icon-knowledge-private.png` |
| `static1DWwlTf9.png` | 定价卡片·平台能力图标（私有化部署版） | `{{assets_url}}/imgs/pricing-icon-platform-private.png` |
| `static1DWwlTfa.png` | 定价卡片·应用搭建图标（私有化部署版） | `{{assets_url}}/imgs/pricing-icon-app-build-private.png` |
| `static1DWwlTfb.png` | 定价卡片·应用评测图标（私有化部署版） | `{{assets_url}}/imgs/pricing-icon-app-eval-private.png` |

> **命名原则**：若当前改动中存在其他 ccode 资源，按相同规则根据图片语义拟定本地名称。

---

## 步骤三 下载资源到本地（⚠️ 核心流程）

> 如果步骤一中未发现任何 ccode 外链，直接跳过本步骤。

### 3.1 执行下载命令

依次执行以下命令，将 ccode 资源下载保存到项目静态目录：

```bash
curl -o "{{assets_url}}/imgs/pricing-icon-knowledge-cloud.png" "https://ccode.uedc.sangfor.com.cn/task/260313/static1DWwlTf2.png"
curl -o "{{assets_url}}/imgs/pricing-icon-platform-cloud.png" "https://ccode.uedc.sangfor.com.cn/task/260313/static1DWwlTf3.png"
curl -o "{{assets_url}}/imgs/pricing-icon-security-cloud.png" "https://ccode.uedc.sangfor.com.cn/task/260313/static1DWwlTf4.png"
curl -o "{{assets_url}}/imgs/pricing-icon-app-build-cloud.png" "https://ccode.uedc.sangfor.com.cn/task/260313/static1DWwlTf5.png"
curl -o "{{assets_url}}/imgs/pricing-icon-app-eval-cloud.png" "https://ccode.uedc.sangfor.com.cn/task/260313/static1DWwlTf6.png"
curl -o "{{assets_url}}/imgs/pricing-icon-knowledge-private.png" "https://ccode.uedc.sangfor.com.cn/task/260313/static1DWwlTf8.png"
curl -o "{{assets_url}}/imgs/pricing-icon-platform-private.png" "https://ccode.uedc.sangfor.com.cn/task/260313/static1DWwlTf9.png"
curl -o "{{assets_url}}/imgs/pricing-icon-app-build-private.png" "https://ccode.uedc.sangfor.com.cn/task/260313/static1DWwlTfa.png"
curl -o "{{assets_url}}/imgs/pricing-icon-app-eval-private.png" "https://ccode.uedc.sangfor.com.cn/task/260313/static1DWwlTfb.png"
```

### 3.2 验证下载结果

```bash
# 确认文件已存在
ls {{assets_url}}/imgs/ | grep "pricing-icon"
```

---

## 步骤四 更新组件中的资源引用（⚠️ 核心流程）

### 4.1 在 `<script setup>` 中添加 import 语句

在组件 `<script setup>` 顶部，将 ccode 外链替换为本地 import 引用：

```ts
// 定价卡片图标（云订阅版）
import knowledgeIconCloud from '../assets/imgs/pricing-icon-knowledge-cloud.png'
import platformIconCloud from '../assets/imgs/pricing-icon-platform-cloud.png'
import securityIconCloud from '../assets/imgs/pricing-icon-security-cloud.png'
import appBuildIconCloud from '../assets/imgs/pricing-icon-app-build-cloud.png'
import appEvalIconCloud from '../assets/imgs/pricing-icon-app-eval-cloud.png'

// 定价卡片图标（私有化部署版）
import knowledgeIconPrivate from '../assets/imgs/pricing-icon-knowledge-private.png'
import platformIconPrivate from '../assets/imgs/pricing-icon-platform-private.png'
import appBuildIconPrivate from '../assets/imgs/pricing-icon-app-build-private.png'
import appEvalIconPrivate from '../assets/imgs/pricing-icon-app-eval-private.png'
```

### 4.2 替换模板中的 ccode 外链

将 `src="https://ccode.uedc.sangfor.com.cn/..."` 替换为 `:src="变量名"` 动态绑定形式：

```vue
<!-- 修改前 -->
<img class="section-icon" src="https://ccode.uedc.sangfor.com.cn/task/260313/static1DWwlTf2.png" alt="icon" />

<!-- 修改后 -->
<img class="section-icon" :src="knowledgeIconCloud" alt="icon" />
```

**完整替换映射表**（`src/components/PricingSection.vue`）：

| 原 ccode URL（文件名部分） | 替换为 |
| --- | --- |
| `static1DWwlTf2.png` | `:src="knowledgeIconCloud"` |
| `static1DWwlTf3.png` | `:src="platformIconCloud"` |
| `static1DWwlTf4.png` | `:src="securityIconCloud"` |
| `static1DWwlTf5.png` | `:src="appBuildIconCloud"` |
| `static1DWwlTf6.png` | `:src="appEvalIconCloud"` |
| `static1DWwlTf8.png` | `:src="knowledgeIconPrivate"` |
| `static1DWwlTf9.png` | `:src="platformIconPrivate"` |
| `static1DWwlTfa.png` | `:src="appBuildIconPrivate"` |
| `static1DWwlTfb.png` | `:src="appEvalIconPrivate"` |

---

## 步骤五 验证资源引用

### 5.1 静态验证（必做）

| 检查项 | 验证方法 |
| --- | --- |
| 无残留 ccode 外链 | 搜索源码中是否还有 `ccode.uedc.sangfor.com.cn` 字符串 |
| 本地文件存在 | 确认 `{{assets_url}}/imgs/` 下已有对应图片文件 |
| import 路径正确 | 确认 import 语句中的路径与实际文件位置匹配 |
| 模板绑定语法正确 | 使用 `:src="变量名"` 而非 `src="变量名"` |

```bash
# 确认无残留 ccode 外链
grep -r "ccode.uedc.sangfor.com.cn" src/
```

### 5.2 浏览器验证（推荐）

1. 确认开发服务器已启动
2. 打开定价区块，检查所有分类图标是否正常显示
3. 打开浏览器开发者工具 → Network 面板，筛选 `Img` 类型
4. 确认不存在向 `ccode.uedc.sangfor.com.cn` 发起的图片请求
5. 检查控制台无 404 图片加载错误

---

## 注意事项

1. **命名必须使用 kebab-case**：本地文件命名遵循项目文件命名规范，使用 `kebab-case` 格式（如 `pricing-icon-knowledge-cloud.png`）。
2. **使用 import 引入图片**：Vite 项目推荐使用 ES 模块 `import` 语句引入图片资源，确保构建时路径正确处理与 hash 指纹生成。
3. **模板需改为动态绑定**：将 `src="..."` 改为 `:src="变量名"`（v-bind 语法），否则引号内容会被当作字符串字面量处理，图片无法显示。
4. **不依赖外部 CDN**：项目所有静态资源必须内置于项目中，不得依赖 ccode 等外部服务在生产环境提供图片资源。
