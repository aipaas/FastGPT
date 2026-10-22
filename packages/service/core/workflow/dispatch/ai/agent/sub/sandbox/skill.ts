/**
 * Agent Sandbox Tool Dispatch
 *
 * Implements the 5 sandbox tool dispatch functions that map
 * LLM tool calls to ISandbox operations.
 */

import type { AgentSandboxContext } from './types';
import type { z } from 'zod';
import type {
  SandboxReadFileSchema,
  SandboxReadImageSchema,
  SandboxWriteFileSchema,
  SandboxEditFileSchema,
  SandboxExecuteSchema,
  SandboxSearchSchema,
  SandboxFetchUserFileSchema
} from '@fastgpt/global/core/workflow/node/agent/skillTools';
import type { AgentToolResultContent } from '../../type';
import {
  detectSandboxImageMime,
  formatBytes,
  SANDBOX_IMAGE_MAX_FILES,
  toSandboxImageContent
} from './image';
import axios from 'axios';
import https from 'https';
import { serverRequestBaseUrl } from '../../../../../../../common/api/serverRequest';
import { getLogger, LogCategories } from '../../../../../../../common/logger';
import path from 'path';

type DispatchResult = {
  response: string;
  usages: [];
  files?: Array<{ path: string; content: string }>;
  content?: AgentToolResultContent[];
};

const logger = getLogger(LogCategories.MODULE.AI.AGENT);

/**
 * Read text files from sandbox. Images are not decoded as UTF-8; the model is guided to
 * `sandbox_read_image` instead.
 */
export async function dispatchSandboxReadFile(
  ctx: AgentSandboxContext,
  params: z.infer<typeof SandboxReadFileSchema>,
  options: { canViewImages?: boolean } = {}
): Promise<DispatchResult> {
  try {
    const files = await ctx.sandbox.readFiles(params.paths);

    if (!files || files.length === 0) {
      return { response: 'No files found', usages: [] };
    }

    const results: Array<{ path: string; content: string }> = [];

    for (const file of files) {
      const fileError = (file as { error?: Error | null }).error;
      if (fileError) {
        results.push({
          path: file.path,
          content: `[Read failed: ${fileError.message}]`
        });
        continue;
      }

      const buffer =
        file.content instanceof Uint8Array
          ? Buffer.from(file.content)
          : Buffer.from(String(file.content));
      const mimeType = detectSandboxImageMime(buffer, file.path);

      if (mimeType) {
        results.push({
          path: file.path,
          content: options.canViewImages
            ? `[Binary image: ${mimeType}, ${formatBytes(buffer.length)}. This is an image, not text. Use sandbox_read_image to view it.]`
            : `[Binary image: ${mimeType}, ${formatBytes(buffer.length)}. Image viewing is unavailable for this model; do not read images as text.]`
        });
        continue;
      }

      results.push({
        path: file.path,
        content: buffer.toString('utf8')
      });
    }

    const response = results.map((r) => `--- ${r.path} ---\n${r.content}`).join('\n\n');

    return { response, usages: [], files: results };
  } catch (error) {
    return {
      response: `Failed to read files: ${error instanceof Error ? error.message : String(error)}`,
      usages: []
    };
  }
}

/** Resolve a sandbox read path without escaping the workspace. */
const resolveReadPath = (filePath: string, workDirectory: string): string | null => {
  const root = path.resolve(workDirectory);
  const resolved = path.isAbsolute(filePath)
    ? path.resolve(filePath)
    : path.resolve(root, filePath);

  if (resolved !== root && !resolved.startsWith(root + path.sep)) {
    return null;
  }
  return resolved;
};

/**
 * Read images from the sandbox and return them as pi-agent-core ImageContent.
 * Only available when the configured model supports vision.
 */
export async function dispatchSandboxReadImage(
  ctx: AgentSandboxContext,
  params: z.infer<typeof SandboxReadImageSchema>,
  options: { useVision?: boolean } = {}
): Promise<DispatchResult> {
  if (!options.useVision) {
    return {
      response:
        'Image viewing is unavailable for this model. Use sandbox_read_file for text files or ask the user to describe the image.',
      usages: []
    };
  }

  try {
    const requestedPaths = Array.from(
      new Set(params.paths.filter((item) => typeof item === 'string' && item.trim()))
    );
    const uniquePaths = requestedPaths.slice(0, SANDBOX_IMAGE_MAX_FILES);
    const errors: string[] = [];
    if (requestedPaths.length > uniquePaths.length) {
      errors.push(
        `Skipped ${requestedPaths.length - uniquePaths.length} path(s); at most ${SANDBOX_IMAGE_MAX_FILES} images can be viewed per call.`
      );
    }
    const resolvedPaths: string[] = [];

    for (const filePath of uniquePaths) {
      const resolved = resolveReadPath(filePath, ctx.workDirectory);
      if (!resolved) {
        errors.push(`${filePath}: path is outside the sandbox workspace`);
        continue;
      }
      resolvedPaths.push(resolved);
    }

    if (resolvedPaths.length === 0) {
      return {
        response: ['No readable image paths.', ...errors].join('\n'),
        usages: []
      };
    }

    const files = await ctx.sandbox.readFiles(resolvedPaths);
    const images: AgentToolResultContent[] = [];
    const details: string[] = [];

    for (const file of files) {
      const fileError = (file as { error?: Error | null }).error;
      if (fileError) {
        errors.push(`${file.path}: read failed (${fileError.message})`);
        continue;
      }

      const buffer =
        file.content instanceof Uint8Array
          ? Buffer.from(file.content)
          : Buffer.from(String(file.content));
      const mimeType = detectSandboxImageMime(buffer, file.path);

      if (!mimeType) {
        errors.push(
          `${file.path}: not a supported image (jpg/jpeg/png/gif/bmp/webp/svg). Use sandbox_read_file for text files.`
        );
        continue;
      }

      const image = toSandboxImageContent(buffer, mimeType);
      if (!image) {
        errors.push(`${file.path}: image is too large (${formatBytes(buffer.length)}).`);
        continue;
      }

      images.push(image);
      details.push(`${file.path} (${mimeType}, ${formatBytes(buffer.length)})`);
    }

    const response = [
      images.length > 0 ? `Loaded ${images.length} image(s) as visual input:` : 'No images loaded.',
      ...details,
      ...errors
    ].join('\n');

    return {
      response,
      usages: [],
      ...(images.length > 0 && {
        content: [{ type: 'text' as const, text: response }, ...images]
      })
    };
  } catch (error) {
    return {
      response: `Failed to read images: ${error instanceof Error ? error.message : String(error)}`,
      usages: []
    };
  }
}

/**
 * Write a file to sandbox
 */
export async function dispatchSandboxWriteFile(
  ctx: AgentSandboxContext,
  params: z.infer<typeof SandboxWriteFileSchema>
): Promise<DispatchResult> {
  try {
    await ctx.sandbox.writeFiles([
      {
        path: params.path,
        data: params.content
      }
    ]);

    return { response: `File written successfully: ${params.path}`, usages: [] };
  } catch (error) {
    return {
      response: `Failed to write file: ${error instanceof Error ? error.message : String(error)}`,
      usages: []
    };
  }
}

/**
 * Edit files in sandbox using find-and-replace
 */
export async function dispatchSandboxEditFile(
  ctx: AgentSandboxContext,
  params: z.infer<typeof SandboxEditFileSchema>
): Promise<DispatchResult> {
  try {
    await ctx.sandbox.replaceContent(
      params.entries.map((e) => ({
        path: e.path,
        oldContent: e.oldContent,
        newContent: e.newContent
      }))
    );

    const editedPaths = params.entries.map((e) => e.path).join(', ');
    return { response: `Files edited successfully: ${editedPaths}`, usages: [] };
  } catch (error) {
    return {
      response: `Failed to edit files: ${error instanceof Error ? error.message : String(error)}`,
      usages: []
    };
  }
}

/**
 * Execute a shell command in sandbox
 */
export async function dispatchSandboxExecute(
  ctx: AgentSandboxContext,
  params: z.infer<typeof SandboxExecuteSchema>
): Promise<DispatchResult> {
  try {
    const result = await ctx.sandbox.execute(params.command, {
      workingDirectory: params.workingDirectory,
      timeoutMs: params.timeoutMs
    });

    const parts: string[] = [];
    parts.push(`Exit code: ${result.exitCode}`);
    if (result.stdout) parts.push(`stdout:\n${result.stdout}`);
    if (result.stderr) parts.push(`stderr:\n${result.stderr}`);

    return { response: parts.join('\n'), usages: [] };
  } catch (error) {
    return {
      response: `Failed to execute command: ${error instanceof Error ? error.message : String(error)}`,
      usages: []
    };
  }
}

/**
 * Search files in sandbox
 */
export async function dispatchSandboxSearch(
  ctx: AgentSandboxContext,
  params: z.infer<typeof SandboxSearchSchema>
): Promise<DispatchResult> {
  try {
    const results = await ctx.sandbox.search(params.pattern, params.path);

    if (!results || results.length === 0) {
      return { response: 'No matching files found', usages: [] };
    }

    const paths = results
      .map((r: string | { path: string }) => (typeof r === 'string' ? r : r.path))
      .join('\n');
    return { response: `Matching files:\n${paths}`, usages: [] };
  } catch (error) {
    return {
      response: `Failed to search files: ${error instanceof Error ? error.message : String(error)}`,
      usages: []
    };
  }
}

/**
 * Fetch a user-uploaded file (from conversation) and write it into the sandbox filesystem
 */

/**
 * Resolve target_path to an absolute path within workDirectory.
 * Strips leading slash if present, then resolves and validates no traversal.
 * Returns null if the resolved path escapes workDirectory.
 */
function resolveTargetPath(targetPath: string, workDirectory: string): string | null {
  // Strip leading slash if provided (LLM might still send absolute path)
  const relative = targetPath.startsWith('/') ? targetPath.slice(1) : targetPath;

  // Resolve to absolute, then verify it's within workDirectory
  const resolved = path.resolve(workDirectory, relative);
  if (!resolved.startsWith(workDirectory + '/') && resolved !== workDirectory) {
    return null; // Path traversal detected
  }
  return resolved;
}

type FetchUserFileOptions = {
  useVision?: boolean;
  /** Injectable for tests; defaults to axios download. */
  fetchFile?: (url: string) => Promise<Buffer>;
};

export async function dispatchSandboxFetchUserFile(
  ctx: AgentSandboxContext,
  params: z.infer<typeof SandboxFetchUserFileSchema>,
  allFilesMap: Record<string, { url: string; name: string; type: string }>,
  options: FetchUserFileOptions = {}
): Promise<DispatchResult> {
  const fileEntry = allFilesMap[params.file_index];
  if (!fileEntry) {
    return {
      response: `Failed: file index "${params.file_index}" not found in available_files`,
      usages: []
    };
  }
  if (!fileEntry.url) {
    return {
      response: `Failed: file index "${params.file_index}" has no readable URL`,
      usages: []
    };
  }

  const resolvedPath = resolveTargetPath(params.target_path, ctx.workDirectory);
  if (!resolvedPath) {
    return {
      response: `Failed: target_path "${params.target_path}" is invalid or attempts to escape workspace.`,
      usages: []
    };
  }

  try {
    logger.debug('[Agent Sandbox] Fetch user file request', {
      file_index: params.file_index,
      name: fileEntry.name,
      type: fileEntry.type,
      url: fileEntry.url,
      baseURL: serverRequestBaseUrl,
      resolvedPath
    });

    const fetchFile =
      options.fetchFile ??
      (async (url: string) => {
        const response = await axios.get(url, {
          baseURL: serverRequestBaseUrl,
          responseType: 'arraybuffer',
          timeout: 30000,
          httpsAgent: new https.Agent({ rejectUnauthorized: false })
        });
        return Buffer.from(response.data);
      });
    const buffer = await fetchFile(fileEntry.url);

    await ctx.sandbox.writeFiles([{ path: resolvedPath, data: buffer }]);

    let responseText = `File written to sandbox: ${resolvedPath} (name: ${fileEntry.name}, size: ${buffer.byteLength} bytes)`;
    let content: AgentToolResultContent[] | undefined;

    if (options.useVision) {
      const mimeType = detectSandboxImageMime(buffer, resolvedPath);
      if (mimeType) {
        const image = toSandboxImageContent(buffer, mimeType);
        if (image) {
          responseText += `\nImage attached for viewing (${mimeType}, ${formatBytes(buffer.length)}).`;
          content = [{ type: 'text' as const, text: responseText }, image];
        } else {
          responseText += `\nImage is too large to attach (${formatBytes(buffer.length)}); use sandbox_read_image after resizing it.`;
        }
      }
    }

    return {
      response: responseText,
      usages: [],
      ...(content && { content })
    };
  } catch (error) {
    const axiosError = error as {
      response?: { status?: number; statusText?: string; data?: any };
      request?: any;
      cause?: any;
    };
    logger.error('[Agent Sandbox] Failed to fetch user file', {
      file_index: params.file_index,
      name: fileEntry.name,
      type: fileEntry.type,
      url: fileEntry.url,
      resolvedPath,
      status: axiosError?.response?.status,
      statusText: axiosError?.response?.statusText,
      responseBody: axiosError?.response?.data,
      cause: axiosError?.cause?.message,
      error
    });

    return {
      response: `Failed to fetch user file: ${error instanceof Error ? error.message : String(error)}`,
      usages: []
    };
  }
}
