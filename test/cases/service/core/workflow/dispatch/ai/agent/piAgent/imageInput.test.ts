import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  dehydratePiImageMessages,
  hydratePiImageMessages,
  isPiImageRefBlock,
  loadCurrentTurnPiImages,
  loadPiImageContent,
  parseDataUriImage,
  resolvePiVisionEnabled,
  sanitizePiLlmMessages,
  PI_IMAGE_REF_BLOCK_TYPE,
  PI_OMITTED_IMAGE_TEXT,
  PI_UNAVAILABLE_IMAGE_TEXT
} from '@fastgpt/service/core/workflow/dispatch/ai/agent/piAgent/imageInput';
import { getImageBase64 } from '@fastgpt/service/common/file/image/utils';
import { getS3ChatSource } from '@fastgpt/service/common/s3/sources/chat';
import { ChatFileTypeEnum } from '@fastgpt/global/core/chat/constants';

vi.mock('@fastgpt/service/common/file/image/utils', () => ({
  getImageBase64: vi.fn()
}));

vi.mock('@fastgpt/service/common/s3/sources/chat', () => ({
  getS3ChatSource: vi.fn()
}));

const mockGetImageBase64 = vi.mocked(getImageBase64);
const mockGetS3ChatSource = vi.mocked(getS3ChatSource);

const imageResult = {
  base64: 'aW1hZ2UtZGF0YQ==',
  mime: 'image/png',
  completeBase64: 'data:image/png;base64,aW1hZ2UtZGF0YQ=='
};

describe('piAgent imageInput', () => {
  let createGetChatFileURL: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    mockGetImageBase64.mockReset();
    mockGetS3ChatSource.mockReset();

    createGetChatFileURL = vi.fn().mockResolvedValue({
      url: 'http://internal.local/preview.png'
    });
    mockGetS3ChatSource.mockReturnValue({
      createGetChatFileURL
    } as any);
    mockGetImageBase64.mockResolvedValue(imageResult);
  });

  describe('resolvePiVisionEnabled', () => {
    it('requires both the node switch and model vision capability', () => {
      expect(resolvePiVisionEnabled(true, true)).toBe(true);
      expect(resolvePiVisionEnabled(true, false)).toBe(false);
      expect(resolvePiVisionEnabled(false, true)).toBe(false);
      expect(resolvePiVisionEnabled(undefined, true)).toBe(false);
    });
  });

  describe('parseDataUriImage', () => {
    it('parses image data uris and removes whitespace', () => {
      expect(parseDataUriImage('data:image/png;base64,aGVs bG8=')).toEqual({
        base64: 'aGVsbG8=',
        mimeType: 'image/png'
      });
      expect(parseDataUriImage('data:image/svg+xml;charset=utf-8;base64,PHN2Zz4=')).toEqual({
        base64: 'PHN2Zz4=',
        mimeType: 'image/svg+xml'
      });
    });

    it('rejects non-image or malformed data uris', () => {
      expect(parseDataUriImage('data:text/plain;base64,aGVsbG8=')).toBeUndefined();
      expect(parseDataUriImage('data:image/png,aGVsbG8=')).toBeUndefined();
      expect(parseDataUriImage('https://example.com/a.png')).toBeUndefined();
      expect(parseDataUriImage('data:image/png;base64,')).toBeUndefined();
    });
  });

  describe('loadPiImageContent', () => {
    it('prefers the s3 key and returns a recoverable ref', async () => {
      const image = await loadPiImageContent({
        key: 'chat/app/user/chat/a.png',
        url: 'http://expired.local/a.png',
        name: 'a.png'
      });

      expect(createGetChatFileURL).toHaveBeenCalledWith({
        key: 'chat/app/user/chat/a.png',
        external: false
      });
      expect(mockGetImageBase64).toHaveBeenCalledWith('http://internal.local/preview.png');
      expect(image).toMatchObject({
        type: 'image',
        data: imageResult.base64,
        mimeType: 'image/png',
        __ref: {
          key: 'chat/app/user/chat/a.png',
          url: 'http://internal.local/preview.png',
          name: 'a.png',
          mimeType: 'image/png'
        }
      });
    });

    it('falls back to the raw url when creating the preview url fails', async () => {
      createGetChatFileURL.mockRejectedValueOnce(new Error('s3 error'));

      const image = await loadPiImageContent({
        key: 'chat/app/user/chat/a.png',
        url: 'http://fallback.local/a.png'
      });

      expect(mockGetImageBase64).toHaveBeenCalledWith('http://fallback.local/a.png');
      expect(image?.__ref).toMatchObject({
        key: 'chat/app/user/chat/a.png',
        url: 'http://fallback.local/a.png'
      });
    });

    it('parses data uris without calling s3 or axios', async () => {
      const image = await loadPiImageContent({
        url: 'data:image/png;base64,aW1hZ2UtZGF0YQ==',
        name: 'inline.png'
      });

      expect(createGetChatFileURL).not.toHaveBeenCalled();
      expect(mockGetImageBase64).not.toHaveBeenCalled();
      expect(image).toMatchObject({
        type: 'image',
        data: 'aW1hZ2UtZGF0YQ==',
        mimeType: 'image/png',
        __ref: {
          name: 'inline.png',
          mimeType: 'image/png'
        }
      });
      expect(image?.__ref?.url).toBeUndefined();
    });

    it('loads a plain url without a key', async () => {
      const image = await loadPiImageContent({
        url: 'http://public.local/a.png',
        name: 'a.png'
      });

      expect(createGetChatFileURL).not.toHaveBeenCalled();
      expect(mockGetImageBase64).toHaveBeenCalledWith('http://public.local/a.png');
      expect(image?.__ref).toMatchObject({
        url: 'http://public.local/a.png',
        name: 'a.png'
      });
    });

    it('treats a bare chat/ url as an s3 key', async () => {
      await loadPiImageContent({
        url: 'chat/app/user/chat/a.png',
        name: 'a.png'
      });

      expect(createGetChatFileURL).toHaveBeenCalledWith({
        key: 'chat/app/user/chat/a.png',
        external: false
      });
    });

    it('returns undefined on load failure, non-image mime, or size overflow', async () => {
      mockGetImageBase64.mockRejectedValueOnce(new Error('download failed'));
      expect(await loadPiImageContent({ url: 'http://public.local/a.png' })).toBeUndefined();

      mockGetImageBase64.mockResolvedValueOnce({
        base64: 'abc',
        mime: 'text/plain',
        completeBase64: 'data:text/plain;base64,abc'
      });
      expect(await loadPiImageContent({ url: 'http://public.local/a.png' })).toBeUndefined();

      expect(
        await loadPiImageContent({ url: 'http://public.local/a.png' }, { maxBase64Chars: 2 })
      ).toBeUndefined();
    });
  });

  describe('loadCurrentTurnPiImages', () => {
    const query = [
      {
        file: {
          type: ChatFileTypeEnum.image,
          name: 'a.png',
          url: 'http://public.local/a.png',
          key: 'chat/app/user/chat/a.png'
        }
      },
      {
        file: {
          type: ChatFileTypeEnum.file,
          name: 'a.pdf',
          url: 'http://public.local/a.pdf',
          key: 'chat/app/user/chat/a.pdf'
        }
      },
      {
        text: {
          content: '描述图片'
        }
      }
    ] as any;

    it('does not load anything when vision is disabled', async () => {
      expect(
        await loadCurrentTurnPiImages({
          query,
          useVision: false
        })
      ).toEqual([]);
      expect(mockGetImageBase64).not.toHaveBeenCalled();
    });

    it('loads only image files and dedupes candidates', async () => {
      const images = await loadCurrentTurnPiImages({
        query,
        fileLinks: ['http://public.local/a.png'],
        useVision: true
      });

      expect(images).toHaveLength(1);
      expect(mockGetImageBase64).toHaveBeenCalledTimes(1);
      expect(mockGetImageBase64).toHaveBeenCalledWith('http://internal.local/preview.png');
    });

    it('supplements variable file links that are not in the query', async () => {
      const images = await loadCurrentTurnPiImages({
        query: [],
        fileLinks: ['http://public.local/b.png'],
        useVision: true
      });

      expect(images).toHaveLength(1);
      expect(mockGetImageBase64).toHaveBeenCalledWith('http://public.local/b.png');
    });

    it('keeps loading when one image fails', async () => {
      mockGetImageBase64
        .mockRejectedValueOnce(new Error('bad image'))
        .mockResolvedValueOnce(imageResult);

      const images = await loadCurrentTurnPiImages({
        query: [
          {
            file: {
              type: ChatFileTypeEnum.image,
              name: 'bad.png',
              url: 'http://public.local/bad.png'
            }
          },
          {
            file: {
              type: ChatFileTypeEnum.image,
              name: 'good.png',
              url: 'http://public.local/good.png'
            }
          }
        ] as any,
        useVision: true
      });

      expect(images).toHaveLength(1);
      expect(images[0].__ref?.name).toBe('good.png');
    });
  });

  describe('hydratePiImageMessages', () => {
    const ref = { key: 'chat/app/user/chat/a.png', name: 'a.png' };
    const storedMessages = [
      {
        role: 'user',
        content: [
          { type: 'text', text: '描述图片' },
          { type: PI_IMAGE_REF_BLOCK_TYPE, ref }
        ],
        timestamp: 1
      },
      {
        role: 'assistant',
        content: [{ type: 'text', text: '好的' }],
        timestamp: 2
      }
    ];

    it('hydrates refs into image content without mutating the input', async () => {
      const result = await hydratePiImageMessages({
        messages: storedMessages,
        useVision: true
      });

      expect(result[0].content[1]).toMatchObject({
        type: 'image',
        data: imageResult.base64,
        mimeType: 'image/png',
        __ref: ref
      });
      expect(storedMessages[0].content[1]).toEqual({
        type: PI_IMAGE_REF_BLOCK_TYPE,
        ref
      });
      expect(result[1]).toBe(storedMessages[1]);
    });

    it('replaces refs with text when vision is disabled', async () => {
      const result = await hydratePiImageMessages({
        messages: storedMessages,
        useVision: false
      });

      expect(mockGetImageBase64).not.toHaveBeenCalled();
      expect(result[0].content[1]).toEqual({
        type: 'text',
        text: PI_UNAVAILABLE_IMAGE_TEXT
      });
    });

    it('replaces a failed image with text', async () => {
      mockGetImageBase64.mockRejectedValueOnce(new Error('failed'));

      const result = await hydratePiImageMessages({
        messages: storedMessages,
        useVision: true
      });

      expect(result[0].content[1]).toEqual({
        type: 'text',
        text: PI_UNAVAILABLE_IMAGE_TEXT
      });
    });

    it('strips legacy image blocks when vision is disabled', async () => {
      const result = await hydratePiImageMessages({
        messages: [
          {
            role: 'user',
            content: [{ type: 'image', data: 'abc', mimeType: 'image/png' }],
            timestamp: 1
          }
        ],
        useVision: false
      });

      expect(result[0].content[0]).toEqual({
        type: 'text',
        text: PI_UNAVAILABLE_IMAGE_TEXT
      });
    });
  });

  describe('dehydratePiImageMessages', () => {
    const makeImageMessage = (index: number) => ({
      role: 'user',
      content: [
        { type: 'text', text: `q${index}` },
        {
          type: 'image',
          data: `base64-${index}`,
          mimeType: 'image/png',
          __ref: { key: `chat/app/user/chat/${index}.png`, name: `${index}.png` }
        }
      ],
      timestamp: index
    });

    it('converts image blocks to lightweight refs and never keeps base64', () => {
      const messages = [makeImageMessage(1)];
      const result = dehydratePiImageMessages({ messages, keepLatest: 3 });

      expect(result[0].content[1]).toEqual({
        type: PI_IMAGE_REF_BLOCK_TYPE,
        ref: {
          key: 'chat/app/user/chat/1.png',
          name: '1.png'
        }
      });
      expect(JSON.stringify(result)).not.toContain('base64-');
      expect(messages[0].content[1].type).toBe('image');
    });

    it('keeps only the latest 3 images across messages', () => {
      const messages = [1, 2, 3, 4, 5].map(makeImageMessage);
      const result = dehydratePiImageMessages({ messages, keepLatest: 3 });

      const allBlocks = result.flatMap((message: any) => message.content);
      const refs = allBlocks.filter(isPiImageRefBlock);
      const omitted = allBlocks.filter(
        (block: any) => block.type === 'text' && block.text === PI_OMITTED_IMAGE_TEXT
      );

      expect(refs.map((block: any) => block.ref.name)).toEqual(['3.png', '4.png', '5.png']);
      expect(omitted).toHaveLength(2);
    });

    it('replaces images without a recoverable ref with text', () => {
      const result = dehydratePiImageMessages({
        messages: [
          {
            role: 'user',
            content: [{ type: 'image', data: 'abc', mimeType: 'image/png' }],
            timestamp: 1
          }
        ]
      });

      expect(result[0].content[0]).toEqual({
        type: 'text',
        text: PI_UNAVAILABLE_IMAGE_TEXT
      });
    });

    it('does not persist data-uri-only refs', () => {
      const result = dehydratePiImageMessages({
        messages: [
          {
            role: 'user',
            content: [
              {
                type: 'image',
                data: 'abc',
                mimeType: 'image/png',
                __ref: { url: 'data:image/png;base64,abc' }
              }
            ],
            timestamp: 1
          }
        ]
      });

      expect(result[0].content[0]).toEqual({
        type: 'text',
        text: PI_UNAVAILABLE_IMAGE_TEXT
      });
    });

    it('strips tool result images', () => {
      const result = dehydratePiImageMessages({
        messages: [
          {
            role: 'toolResult',
            content: [{ type: 'image', data: 'abc', mimeType: 'image/png' }],
            timestamp: 1
          }
        ]
      });

      expect(result[0].content[0]).toEqual({
        type: 'text',
        text: PI_UNAVAILABLE_IMAGE_TEXT
      });
    });
  });

  describe('sanitizePiLlmMessages', () => {
    it('turns any leftover image_ref into text', () => {
      const messages = [
        {
          role: 'user',
          content: [{ type: PI_IMAGE_REF_BLOCK_TYPE, ref: { key: 'k' } }]
        }
      ];

      expect(sanitizePiLlmMessages(messages)[0].content[0]).toEqual({
        type: 'text',
        text: PI_UNAVAILABLE_IMAGE_TEXT
      });
      expect(sanitizePiLlmMessages(messages)[0]).not.toBe(messages[0]);
    });

    it('returns the original message when there is no ref block', () => {
      const message = { role: 'user', content: [{ type: 'text', text: 'hi' }] };
      expect(sanitizePiLlmMessages([message])[0]).toBe(message);
    });

    it('filters non-LLM custom messages', () => {
      const result = sanitizePiLlmMessages([
        { role: 'custom', content: [{ type: 'text', text: 'ui only' }] },
        { role: 'user', content: [{ type: 'text', text: 'hi' }] }
      ]);

      expect(result).toHaveLength(1);
      expect(result[0].role).toBe('user');
    });
  });
});
