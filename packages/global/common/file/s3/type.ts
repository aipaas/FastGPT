import z from 'zod';

export const CreatePostPresignedUrlResponseSchema = z.object({
  url: z.string().nonempty(),
  key: z.string().nonempty(),
  headers: z.record(z.string(), z.string()),
  /** Chat uploads may include an immediately usable, short-lived preview link. */
  previewUrl: z.string().nonempty().optional(),
  maxSize: z.number().positive().optional() // bytes
});
export type CreatePostPresignedUrlResponseType = z.infer<
  typeof CreatePostPresignedUrlResponseSchema
>;
export type CreatePostPresignedUrlResult = CreatePostPresignedUrlResponseType;
