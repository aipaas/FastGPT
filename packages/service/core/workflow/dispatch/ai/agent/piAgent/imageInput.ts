import { chatValue2RuntimePrompt } from '@fastgpt/global/core/chat/adapt';
import { ChatFileTypeEnum } from '@fastgpt/global/core/chat/constants';
import type { UserChatItemValueItemType } from '@fastgpt/global/core/chat/type';
import { getImageBase64 } from '../../../../../../common/file/image/utils';
import { getS3ChatSource } from '../../../../../../common/s3/sources/chat';
import { getLogger, LogCategories } from '../../../../../../common/logger';
import { parseUrlToFileType } from '../../../../utils/context';

type ImageContent = import('@mariozechner/pi-ai').ImageContent;

export const PI_IMAGE_REF_BLOCK_TYPE = 'image_ref' as const;
export const PI_MAX_HISTORY_IMAGES = 3;
export const PI_MAX_IMAGE_BASE64_CHARS = 20 * 1024 * 1024;
export const PI_OMITTED_IMAGE_TEXT =
  '[Historical image omitted: only the 3 most recent images are kept in context]';
export const PI_UNAVAILABLE_IMAGE_TEXT = '[Image unavailable]';

export type PiImageRef = {
  key?: string;
  url?: string;
  name?: string;
  mimeType?: string;
};

export type PiImageContent = ImageContent & {
  /** Internal-only metadata. pi-ai ignores unknown fields, so this is never sent to the model. */
  __ref?: PiImageRef;
};

export type PiImageRefBlock = {
  type: typeof PI_IMAGE_REF_BLOCK_TYPE;
  ref: PiImageRef;
};

const logger = getLogger(LogCategories.MODULE.AI.AGENT);
const DATA_URI_IMAGE_REGEX = /^data:(image\/[^;,]+)(?:;[^,]*)?;base64,(.*)$/s;

export const resolvePiVisionEnabled = (aiChatVision?: boolean, modelVision?: boolean): boolean => {
  return aiChatVision === true && modelVision === true;
};

export const isPiImageRefBlock = (block: unknown): block is PiImageRefBlock => {
  return (
    !!block &&
    typeof block === 'object' &&
    (block as { type?: unknown }).type === PI_IMAGE_REF_BLOCK_TYPE
  );
};

/** Parse a `data:image/...;base64,...` URL. `getImageBase64` can't fetch data URIs. */
export const parseDataUriImage = (
  url: string
): {
  base64: string;
  mimeType: string;
} | void => {
  if (typeof url !== 'string' || !url.startsWith('data:')) return;

  const matches = url.match(DATA_URI_IMAGE_REGEX);
  if (!matches) return;

  const mimeType = matches[1].toLowerCase();
  const base64 = matches[2].replace(/\s+/g, '');
  if (!base64) return;

  return { base64, mimeType };
};

/**
 * Normalize a file reference. A bare `chat/...` URL is treated as an S3 key; data URIs are never
 * persisted because they embed the full base64 payload.
 */
const normalizeImageRef = (file?: PiImageRef): PiImageRef | undefined => {
  if (!file || typeof file !== 'object') return;

  const rawUrl = typeof file.url === 'string' ? file.url.trim() : undefined;
  const explicitKey = typeof file.key === 'string' ? file.key.trim() : undefined;
  const key = explicitKey || (rawUrl?.startsWith('chat/') ? rawUrl : undefined);
  const url =
    rawUrl && !rawUrl.startsWith('data:') && !rawUrl.startsWith('chat/') ? rawUrl : undefined;

  if (!key && !url) return;

  return {
    ...(key ? { key } : {}),
    ...(url ? { url } : {}),
    ...(file.name ? { name: file.name } : {}),
    ...(file.mimeType ? { mimeType: file.mimeType } : {})
  };
};

const resolveImageUrl = async (ref: PiImageRef): Promise<string | undefined> => {
  if (ref.key) {
    try {
      const { url } = await getS3ChatSource().createGetChatFileURL({
        key: ref.key,
        external: false
      });
      return url;
    } catch (error) {
      logger.warn('[piAgent] Failed to create chat file preview url, fallback to raw url', {
        key: ref.key,
        hasFallbackUrl: !!ref.url
      });
    }
  }

  return ref.url;
};

/**
 * Load one user image into pi-agent-core's ImageContent format. Never throws; returns undefined
 * when the file cannot be loaded or is invalid.
 */
export const loadPiImageContent = async (
  file?: PiImageRef,
  options?: { maxBase64Chars?: number }
): Promise<PiImageContent | undefined> => {
  const maxBase64Chars = options?.maxBase64Chars ?? PI_MAX_IMAGE_BASE64_CHARS;
  const rawUrl = typeof file?.url === 'string' ? file.url.trim() : undefined;
  const rawName = typeof file?.name === 'string' ? file.name : undefined;

  // Data URIs can't be fetched by getImageBase64 and must not be persisted as refs.
  if (rawUrl?.startsWith('data:')) {
    const parsed = parseDataUriImage(rawUrl);
    if (!parsed) return;
    if (parsed.base64.length > maxBase64Chars) {
      logger.warn('[piAgent] Image is too large, skip', {
        name: rawName,
        base64Length: parsed.base64.length
      });
      return;
    }

    return {
      type: 'image',
      data: parsed.base64,
      mimeType: parsed.mimeType,
      __ref: {
        ...(rawName ? { name: rawName } : {}),
        mimeType: parsed.mimeType
      }
    };
  }

  const ref = normalizeImageRef(file);
  if (!ref) return;

  try {
    const url = await resolveImageUrl(ref);
    if (!url) return;

    const { base64, mime } = await getImageBase64(url);
    if (!base64 || !mime?.startsWith('image/')) {
      logger.warn('[piAgent] Invalid image content, skip', {
        name: ref.name,
        mime
      });
      return;
    }
    if (base64.length > maxBase64Chars) {
      logger.warn('[piAgent] Image is too large, skip', {
        name: ref.name,
        base64Length: base64.length
      });
      return;
    }

    return {
      type: 'image',
      data: base64,
      mimeType: mime,
      __ref: {
        ...ref,
        ...(url ? { url } : {}),
        mimeType: mime
      }
    };
  } catch (error) {
    logger.warn('[piAgent] Failed to load image, skip', {
      key: ref.key,
      name: ref.name,
      status: (error as { response?: { status?: number } })?.response?.status
    });
    return;
  }
};

/**
 * Load images from the current user turn. `query` is the runtime query which has preview URLs and
 * keys populated by `addPreviewUrlToChatItems`; `fileLinks` supplements files injected by variables.
 */
export const loadCurrentTurnPiImages = async ({
  query,
  fileLinks = [],
  useVision,
  maxFiles = 20
}: {
  query?: UserChatItemValueItemType[];
  fileLinks?: string[];
  useVision: boolean;
  maxFiles?: number;
}): Promise<PiImageContent[]> => {
  if (!useVision) return [];

  const { files } = chatValue2RuntimePrompt(Array.isArray(query) ? query : []);
  const candidates: PiImageRef[] = files
    .filter((file) => file.type === ChatFileTypeEnum.image)
    .map((file) => ({
      key: file.key,
      url: file.url,
      name: file.name
    }));

  for (const link of Array.isArray(fileLinks) ? fileLinks : []) {
    if (typeof link !== 'string') continue;
    const parsed = parseUrlToFileType(link);
    if (!parsed || parsed.type !== ChatFileTypeEnum.image) continue;

    candidates.push({
      key: parsed.key,
      url: parsed.url,
      name: parsed.name
    });
  }

  const seen = new Set<string>();
  const uniqueFiles = candidates
    .filter((file) => {
      const ids = [
        file.key ? `key:${file.key}` : '',
        file.url ? `url:${file.url}` : '',
        file.name ? `name:${file.name}` : ''
      ].filter(Boolean);
      if (ids.length === 0 || ids.some((id) => seen.has(id))) return false;
      ids.forEach((id) => seen.add(id));
      return true;
    })
    .slice(0, Math.max(0, maxFiles));

  const results = await Promise.allSettled(uniqueFiles.map((file) => loadPiImageContent(file)));
  const images = results.flatMap((result) =>
    result.status === 'fulfilled' && result.value ? [result.value] : []
  );

  logger.debug('[piAgent] Current turn images loaded', {
    requested: uniqueFiles.length,
    loaded: images.length
  });

  return images;
};

/**
 * Replace persisted `image_ref` blocks with real ImageContent before running the agent.
 */
export const hydratePiImageMessages = async ({
  messages,
  useVision
}: {
  messages: any[];
  useVision: boolean;
}): Promise<any[]> => {
  if (!Array.isArray(messages)) return [];

  return Promise.all(
    messages.map(async (message) => {
      if (!message || !Array.isArray(message.content)) return message;

      let changed = false;
      const content = await Promise.all(
        message.content.map(async (block: any) => {
          if (isPiImageRefBlock(block)) {
            changed = true;
            if (!useVision) {
              return { type: 'text', text: PI_UNAVAILABLE_IMAGE_TEXT };
            }

            const image = await loadPiImageContent(block.ref);
            return image ?? { type: 'text', text: PI_UNAVAILABLE_IMAGE_TEXT };
          }

          if (block?.type === 'image' && !useVision) {
            changed = true;
            return { type: 'text', text: PI_UNAVAILABLE_IMAGE_TEXT };
          }

          return block;
        })
      );

      return changed ? { ...message, content } : message;
    })
  );
};

/**
 * Convert live ImageContent blocks into lightweight refs before persisting `piMessages`.
 *
 * Only refs are stored; base64 data never reaches MongoDB. The latest `keepLatest` user images are
 * kept, older images become a text placeholder. The input messages are not mutated.
 */
export const dehydratePiImageMessages = ({
  messages,
  keepLatest = PI_MAX_HISTORY_IMAGES
}: {
  messages: any[];
  keepLatest?: number;
}): any[] => {
  if (!Array.isArray(messages)) return [];

  const decisions = new Map<string, 'ref' | 'omit' | 'unavailable'>();
  let kept = 0;
  const maxImages = Math.max(0, keepLatest);

  for (let messageIndex = messages.length - 1; messageIndex >= 0; messageIndex--) {
    const message = messages[messageIndex];
    if (!message || !Array.isArray(message.content)) continue;

    for (let blockIndex = message.content.length - 1; blockIndex >= 0; blockIndex--) {
      const block = message.content[blockIndex];
      const isImage = block?.type === 'image';
      const isImageRef = isPiImageRefBlock(block);
      if (!isImage && !isImageRef) continue;

      const ref = normalizeImageRef(isImageRef ? block.ref : block?.__ref);
      const canKeep = message.role === 'user' && !!ref && kept < maxImages;

      if (canKeep) {
        kept++;
        decisions.set(`${messageIndex}:${blockIndex}`, 'ref');
      } else if (message.role === 'user') {
        decisions.set(`${messageIndex}:${blockIndex}`, ref ? 'omit' : 'unavailable');
      } else {
        decisions.set(`${messageIndex}:${blockIndex}`, 'unavailable');
      }
    }
  }

  return messages.map((message, messageIndex) => {
    if (!message || !Array.isArray(message.content)) return message;

    return {
      ...message,
      content: message.content.map((block: any, blockIndex: number) => {
        const decision = decisions.get(`${messageIndex}:${blockIndex}`);
        if (!decision) return block;

        if (decision === 'ref') {
          const ref = normalizeImageRef(
            isPiImageRefBlock(block) ? block.ref : (block as { __ref?: PiImageRef }).__ref
          );
          return ref
            ? { type: PI_IMAGE_REF_BLOCK_TYPE, ref }
            : { type: 'text', text: PI_UNAVAILABLE_IMAGE_TEXT };
        }

        return {
          type: 'text',
          text: decision === 'omit' ? PI_OMITTED_IMAGE_TEXT : PI_UNAVAILABLE_IMAGE_TEXT
        };
      })
    };
  });
};

/**
 * Safety net for pi-agent-core's convertToLlm: any image_ref that accidentally reaches the LLM
 * message constructor becomes text instead of an invalid `data:undefined` image_url. Also mirrors
 * pi-agent-core's default converter by dropping non-LLM custom messages.
 */
export const sanitizePiLlmMessages = (messages: any[]): any[] => {
  if (!Array.isArray(messages)) return [];

  return messages
    .filter(
      (message) =>
        message?.role === 'user' || message?.role === 'assistant' || message?.role === 'toolResult'
    )
    .map((message) => {
      if (!message || !Array.isArray(message.content)) return message;

      let changed = false;
      const content = message.content.map((block: any) => {
        if (isPiImageRefBlock(block)) {
          changed = true;
          return { type: 'text', text: PI_UNAVAILABLE_IMAGE_TEXT };
        }
        return block;
      });

      return changed ? { ...message, content } : message;
    });
};
