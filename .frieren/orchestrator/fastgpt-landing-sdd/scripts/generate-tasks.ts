/**
 * @file 将 ../task-list.json 文件解析，生成 N 个 taskN.md 任务文件（task 中 passes 为 false 的任务），并更新 ../deps.jsonc 文件，将 taskN.md 插入到合适位置
 * 进入 scripts 文件夹，直接执行 tsx ./generate-tasks.ts 即可
 */

import * as fs from 'fs';
import * as path from 'path';
import { fileURLToPath } from 'url';
import { dirname } from 'path';

// 在 ES module 中获取 __filename 和 __dirname
const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

// 使用 any 绕过类型检查 - 运行时这些全局对象都存在
const nodeProcess: any = process;

// ==================== 类型定义 ====================

/**
 * 任务依赖文件信息
 */
interface DependenceFile {
  description?: string;
  path: string[];
}

/**
 * 任务结构
 */
interface Task {
  id?: string;
  description: string;
  steps: string[];
  passes: boolean;
  dependence_context?: DependenceFile[];
  ccode?: string;
  dependencies?: string[];
  dependence_id?: string[];
}

/**
 * 任务列表 JSON 结构
 */
interface TaskListJson {
  task?: Task[];
}

// ==================== 常量定义 ====================

// 第一个现有任务的文件名，用于在其之前插入生成的任务
const FIRST_TASK_FILE = '01-i18n.md';
const FIRST_TASK_LINE = '"01-i18n.md": [],';
const SETTINGS_LINE = '"settings": {';

const OTHER_CONTENT = `### Current Development Notes

1. When using component library components during the process, you need to query the {{componentName}} component library documentation to understand the supported configurations and how to use the components.
2. Build with components and use default component styles. Do not override component styles.
3. If style tags are needed in vue files, the lang attribute of the style tag in this project only supports {{styleLang}}. Of course, it also supports not configuring the lang attribute, used as needed.
`;

const TOOL_CONTENT = `### 当前业务代码后续实现与优化

#### 1. 当前任务实现的需求是否需要使用api接口，如果需要，实现如下逻辑 (if needed)

- 在项目中查找是否已有对应的api接口，如果存在直接使用已有的API接口实现交互逻辑
- 根据已有的api中定义的数据类型，对表格数据（当前文件）的展示进行映射处理

#### 2. 提取 hooks (as needed)

- 提取原则：仅当逻辑复杂时才提取
- 在 \`{feature_name}/hooks/\` 目录创建组合式函数
- hooks 函数命名规范: useFunName（\`use\`开头的驼峰写法）

#### 3. 提取工具函数 (as needed)

- 提取原则：仅当可复用或通用时才提取
- 在 \`{feature_name}/utils/\` 目录创建工具函数

#### 4. 代码组织和优化 (required)

- 清除代码中的无用代码，保证代码的可读性
- 清除代码中的日志代码：比如 \`console.xx\` 等
- 清除代码中的无用注释：与业务无关的注释都删除

#### 5. 提交前自检清单

- ✅ API接口逻辑实现完成 (if needed)
- ✅ Hooks 提取完成 (as needed)
- ✅ 工具函数提取完成 (as needed)
- ✅ 代码组织和优化完成 (required)
`;

const VERIFY_CONTENT = `### 当前业务代码验收

- ✅ 组件式搭建页面布局，禁止覆盖组件默认样式
- ✅ 项目中 vue 文件如果存在 style 样式且配置了 \`lang\` 属性，检查 \`lang\` 属性是否为 \`{{styleLang}}\`
- ✅ 清除 style 中的注释，清除没有写样式的 style 标签
- ✅ 所有新增的业务代码文件必须有 \`@file 文件的功能\` 注释，如有缺失请补充：
    - ts/js/tsx/jsx 等文件：注释写在文件顶部
    - Vue 文件：注释写在 \`<script>\` 标签内
- ✅ 尽量不要使用 watch 实现代码逻辑：代码中如果出现了多个 watch 监听，一定要分析 watch 之间的逻辑是否存在死循环的场景
- ✅ er-pro 组件使用规范：项目中无需显示引入 er-pro 组件，在模板中直接添加 \`sf-pro-\` 前缀使用即可，例子：不需要显示引入 \`import { BaseInfo } from '@sxf/er-pro/base-info';\` ，在模板中直接使用 \`<sf-pro-base-info></sf-pro-base-info>\` 即可
- ✅ **MCP 工具检查**：运行 MCP mcp-frieren-check_file_problems → 发现问题，请根据提示修改
    \`\`\`bash
    使用 MCP 工具: mcp-frieren-check_file_problems
    \`\`\`
`;

// ==================== 函数定义 ====================

/**
 * 读取任务列表文件
 * @returns 任务数组
 * @throws 如果无法解析 task-list.json 或找不到 task 数组
 */
function readTaskList(): Task[] {
  const taskListPath = path.join(__dirname, '..', 'task-list.json');
  const taskListContent = fs.readFileSync(taskListPath, 'utf8');

  // 直接解析 JSON 文件，获取 task 数组
  const taskListJson: TaskListJson = JSON.parse(taskListContent) as TaskListJson;
  const allTaskList = taskListJson.task;
  if (!allTaskList || !Array.isArray(allTaskList)) {
    throw new Error('无法在task-list.json中找到task数组');
  }

  // 只取 passes 为 false 的 task
  return allTaskList.filter((task) => !task.passes);
}

/**
 * 生成任务文件内容
 * @param task 任务对象
 * @param index 任务索引
 * @returns 任务文件内容字符串
 */
function generateTaskContent(task: Task, index: number): string {
  // 优先使用 id 字段，否则使用 index + 1
  const taskNumber = task.id ? task.id : (index + 1).toString();
  const taskId = `task${taskNumber}`;
  let content = `# ${taskId} ${task.description}\n`;

  // 根据是否有ccode动态生成任务列表
  let baseTaskList = [
    'Current Development Notes',
    '当前业务需求实现步骤',
    '当前业务代码后续实现与优化',
    '当前业务代码验收'
  ];

  if (task?.dependence_context?.length) {
    baseTaskList.unshift('加载依赖文档');
  }

  if (task?.ccode) {
    baseTaskList.unshift('读取 ccode链接，获取 ccode链接 返回的内容');
  }

  content += `\n## 创建任务列表\n`;
  baseTaskList.forEach((item: string, index: number) => {
    content += `\n${index + 1}. ${item}`;
  });
  content += `\n`;

  // 添加ccode链接（如果有）
  if (task.ccode) {
    content += `\n### 读取 ccode链接，获取 ccode链接 返回的内容\n\n`;
    content += `- ccode链接: [link](${task.ccode})\n`;
    content += `- ccode中的代码可能使用了 defineComponent 去定义组件，需要改为使用 setup 单文件语法定义组件\n`;
  }

  const dependenceFiles = task?.dependence_context ?? [];

  // 定制：添加规范文档
  dependenceFiles.unshift({
    description: 'vue 文件使用 setup 单文件语法糖写法，参考文件',
    path: ['.frieren/rules/vue.md']
  });

  if (dependenceFiles.length) {
    content += `\n### 加载依赖文档\n\n`;
    dependenceFiles.forEach((file: DependenceFile) => {
      if (file.description && file.path && file.path.length > 0) {
        content += `- ${file.description}: \`${file.path.join('`, `')}\`\n`;
      }
    });
  }

  content += `\n${OTHER_CONTENT}\n`;

  if (task.steps && task.steps.length > 0) {
    content += `### 当前业务需求实现步骤\n`;
    content += `\n**步骤实现之前：通过实现步骤中所需组件，查询 组件上下文信息（知识库: {{componentName}}）了解组件相关用法**\n`;
    content += `**所有的中文字符都用 \`$i('')\` 包裹，如：\`$i('中文')\`, \`$i('：')\`**\n\n`;
    task.steps.forEach((step: string, index: number) => {
      if (!step.trim()) {
        content += `\n`;
        return;
      }
      content += `${index + 1}. ${step}\n`;
    });
  }

  content += `\n${TOOL_CONTENT}`;
  content += `\n${VERIFY_CONTENT}`;

  return content;
}

/**
 * 创建任务文件
 * @param taskList 任务数组
 */
function createTaskFiles(taskList: Task[]): void {
  const outputDir = path.join(__dirname, '..');

  taskList.forEach((task: Task, index: number) => {
    // 优先使用 id 字段，否则使用 index + 1
    const taskNumber = task.id ? task.id : (index + 1).toString();
    const fileName = `task${taskNumber}.md`;
    const filePath = path.join(outputDir, fileName);
    const content = generateTaskContent(task, index);

    fs.writeFileSync(filePath, content, 'utf8');
    console.log(`已创建任务文件: ${fileName}`);
  });
}

/**
 * 更新deps.jsonc文件
 * 生成的任务放置在第一位，后续任务等待它们执行完毕
 * @param taskList 任务数组
 */
function updateDepsJsonc(taskList: Task[]): void {
  const depsPath = path.join(__dirname, '..', 'deps.jsonc');
  const depsContent = fs.readFileSync(depsPath, 'utf8');

  // 检查是否所有任务都没有配置 id 和 dependence_id
  const hasNoIdAndDependenceId = taskList.every(
    (task) =>
      (!task.id || task.id === '') && (!task.dependence_id || task.dependence_id.length === 0)
  );

  let taskEntries: string;
  let lastTaskFileNames: string[];

  if (hasNoIdAndDependenceId) {
    // 场景1：没有配置 id 和 dependence_id，使用串行规则
    // 第一个生成的任务无依赖，后续任务依赖前一个
    taskEntries = taskList
      .map((task: Task, index: number) => {
        const taskNumber = task.id ? task.id : (index + 1).toString();
        const fileName = `task${taskNumber}.md`;
        let dependencies: string;

        if (index === 0) {
          // 第一个生成的任务无依赖（因为是第一个任务）
          dependencies = `[]`;
        } else {
          // 其他任务依赖前一个任务
          const prevTaskNumber = taskList[index - 1].id ? taskList[index - 1].id : index.toString();
          const prevFileName = `task${prevTaskNumber}.md`;
          dependencies = `["${prevFileName}"]`;
        }

        return `  "${fileName}": ${dependencies},`;
      })
      .join('\n');

    // 收集所有生成的任务文件名
    lastTaskFileNames = taskList.map((task, index) => {
      const taskNumber = task.id ? task.id : (index + 1).toString();
      return `task${taskNumber}.md`;
    });
  } else {
    // 场景2：配置了 id 或 dependence_id，按照配置的依赖关系生成
    taskEntries = taskList
      .map((task: Task, index: number) => {
        const taskNumber = task.id ? task.id : (index + 1).toString();
        const fileName = `task${taskNumber}.md`;
        let dependencies: string;

        if (task.dependence_id && task.dependence_id.length > 0) {
          // 根据 dependence_id 配置生成依赖
          const deps = task.dependence_id.map((depId) => `task${depId}.md`);
          dependencies = `[${deps.map((d) => `"${d}"`).join(', ')}]`;
        } else {
          // 没有配置 dependence_id，无依赖
          dependencies = `[]`;
        }

        return `  "${fileName}": ${dependencies},`;
      })
      .join('\n');

    // 找出所有叶子节点（没有被其他任务依赖的任务）
    const referencedTaskIds = new Set<string>();
    taskList.forEach((task) => {
      if (task.dependence_id && task.dependence_id.length > 0) {
        task.dependence_id.forEach((depId) => referencedTaskIds.add(depId));
      }
    });

    // 获取所有叶子节点任务文件名
    const leafTasks = taskList
      .filter((task, index) => {
        const taskNumber = task.id ? task.id : (index + 1).toString();
        return !referencedTaskIds.has(taskNumber);
      })
      .map((task) => {
        const index = taskList.indexOf(task);
        const taskNumber = task.id ? task.id : (index + 1).toString();
        return `task${taskNumber}.md`;
      });

    // 收集所有叶子节点任务文件名
    lastTaskFileNames = leafTasks.length > 0 ? leafTasks : [`task${taskList.length}.md`];
  }

  // 构建新的deps.jsonc内容
  const lines = depsContent.split('\n');

  // 找到第一个任务的位置
  let firstTaskLineIndex = -1;
  let settingsLineIndex = -1;

  for (let i = 0; i < lines.length; i++) {
    const trimmedLine = lines[i].trim();

    // 找到第一个现有任务的位置
    if (firstTaskLineIndex === -1 && trimmedLine.startsWith(`"${FIRST_TASK_FILE}":`)) {
      firstTaskLineIndex = i;
    }

    // 找到 settings 的位置（作为备用）
    if (settingsLineIndex === -1 && trimmedLine.startsWith(SETTINGS_LINE)) {
      settingsLineIndex = i;
    }
  }

  if (firstTaskLineIndex === -1) {
    throw new Error(`无法在deps.jsonc中找到"${FIRST_TASK_FILE}"行`);
  }

  // 确定插入位置（在第一个现有任务之前）
  const insertIndex = firstTaskLineIndex;

  // 构建新的内容
  const newLines: string[] = [];

  // 复制插入位置之前的内容（注释行等）
  for (let i = 0; i < insertIndex; i++) {
    newLines.push(lines[i]);
  }

  // 插入生成的任务文件
  newLines.push('  /* === 自动生成的任务文件 === */');
  taskEntries.split('\n').forEach((line: string) => {
    if (line.trim()) {
      newLines.push(line);
    }
  });

  // 复制剩余的内容，更新第一个现有任务的依赖
  for (let i = insertIndex; i < lines.length; i++) {
    const line = lines[i];
    const trimmedLine = line.trim();

    // 更新第一个现有任务的依赖为所有生成的任务
    if (trimmedLine.startsWith(`"${FIRST_TASK_FILE}":`)) {
      const indentation = line.match(/^(\s*)/)?.[1] ?? ''; // 保持原有缩进
      const depsArray = lastTaskFileNames.map((f) => `"${f}"`).join(', ');
      const newLine = `${indentation}"${FIRST_TASK_FILE}": [${depsArray}],`;
      newLines.push(newLine);
    } else {
      newLines.push(line);
    }
  }

  const newContent = newLines.join('\n');
  fs.writeFileSync(depsPath, newContent, 'utf8');

  console.log('已更新 deps.jsonc 文件');
}

/**
 * 清理现有的 taskN 文件
 */
function cleanupExistingTaskFiles(): void {
  const outputDir = path.join(__dirname, '..');

  // 读取目录中的所有文件
  const files = fs.readdirSync(outputDir);

  // 删除所有 task*.md 文件
  files.forEach((file: string) => {
    if (file.match(/^task\d+\.md$/)) {
      const filePath = path.join(outputDir, file);
      try {
        fs.unlinkSync(filePath);
      } catch (error) {
        console.warn(`删除文件失败 ${file}:`, (error as Error).message);
      }
    }
  });
}

/**
 * 从 deps.jsonc 中清理现有的 taskN 条目
 * 并还原第一个现有任务的依赖
 */
function cleanupDepsJsonc(): void {
  const depsPath = path.join(__dirname, '..', 'deps.jsonc');
  const depsContent = fs.readFileSync(depsPath, 'utf8');

  // 按行处理，移除 task*.md 相关的行
  const lines = depsContent.split('\n');
  const cleanedLines: string[] = [];
  let inAutoGeneratedSection = false;
  let hasProcessedFirstTask = false;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const trimmedLine = line.trim();

    // 检测到自动生成注释的开始
    if (trimmedLine === '/* === 自动生成的任务文件 === */') {
      inAutoGeneratedSection = true;
      continue; // 跳过自动生成注释行
    }

    // 检测到自动生成部分的结束（遇到第一个现有任务）
    if (inAutoGeneratedSection && trimmedLine.startsWith(`"${FIRST_TASK_FILE}":`)) {
      inAutoGeneratedSection = false;
      // 还原第一个现有任务的依赖为空（或其原始依赖）
      const indentation = line.match(/^(\s*)/)?.[1] ?? ''; // 保持原有缩进
      const restoredLine = `${indentation}"${FIRST_TASK_FILE}": [],`;
      cleanedLines.push(restoredLine);
      hasProcessedFirstTask = true;
      continue;
    }

    // 如果在自动生成部分，跳过 task*.md 行和空行
    if (inAutoGeneratedSection) {
      if (trimmedLine.match(/^"task\d+\.md":/) || trimmedLine === '') {
        continue; // 跳过 task*.md 行和空行
      }
    }

    // 如果不在自动生成部分，保留该行
    if (!inAutoGeneratedSection) {
      cleanedLines.push(line);
    }
  }

  // 清理多余的空行，但保留必要的空行分隔
  let finalContent = cleanedLines.join('\n');
  finalContent = finalContent.replace(/\n\s*\n\s*\n/g, '\n\n');

  fs.writeFileSync(depsPath, finalContent, 'utf8');
}

/**
 * 主函数
 */
function main(): void {
  try {
    // 先清理现有的 taskN 文件
    cleanupExistingTaskFiles();
    cleanupDepsJsonc();

    // 读取任务列表
    const taskList = readTaskList();
    console.log(`读取到 ${taskList.length} 个任务`);

    if (taskList.length === 0) {
      console.log('没有需要生成的任务（所有任务 passes 均为 true）');

      // 提前结束
      nodeProcess.exit(1);
      return;
    }

    // 创建任务文件
    createTaskFiles(taskList);

    // 更新deps.jsonc
    updateDepsJsonc(taskList);

    console.log('任务生成完成！');
  } catch (error) {
    console.error('生成任务时出错:', (error as Error).message);
    nodeProcess.exit(1);
  }
}

// 如果直接运行此脚本
if (nodeProcess.argv[1] === __filename) {
  main();
}

// 导出函数供测试使用
export {
  readTaskList,
  generateTaskContent,
  createTaskFiles,
  updateDepsJsonc,
  cleanupExistingTaskFiles,
  cleanupDepsJsonc,
  main
};
