import { imageFileType, documentFileType } from '@fastgpt/global/common/file/constants';
import path from 'path';

export type ClassifiedFiles = {
  imageFiles: Express.Multer.File[];
  documentFiles: Express.Multer.File[];
  unsupportedFiles: Express.Multer.File[];
};

/**
 * Classify uploaded files by extension into image, document, or unsupported categories
 */
export const classifyFilesByType = (files: Express.Multer.File[]): ClassifiedFiles => {
  // Parse file type constants into arrays of extensions
  const imageExts = imageFileType
    .split(', ')
    .map(ext => ext.replace('.', '').toLowerCase());
  const docExts = documentFileType
    .split(', ')
    .map(ext => ext.replace('.', '').toLowerCase());

  const imageFiles: Express.Multer.File[] = [];
  const documentFiles: Express.Multer.File[] = [];
  const unsupportedFiles: Express.Multer.File[] = [];

  files.forEach(file => {
    const ext = path.extname(file.filename).toLowerCase().replace('.', '');

    if (imageExts.includes(ext)) {
      imageFiles.push(file);
    } else if (docExts.includes(ext)) {
      documentFiles.push(file);
    } else {
      unsupportedFiles.push(file);
    }
  });

  return { imageFiles, documentFiles, unsupportedFiles };
};
