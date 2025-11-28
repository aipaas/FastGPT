import mammoth, { images } from 'mammoth';
import { type ReadRawTextByBuffer, type ReadFileResponse, type ImageType } from '../type';
import { html2md } from '../../htmlStr2Md/utils';

/**
 * read docx to markdown
 */
export const readDocsFile = async ({ buffer }: ReadRawTextByBuffer): Promise<ReadFileResponse> => {
  const imageList: ImageType[] = [];
  try {
    const { value: html } = await mammoth.convertToHtml(
      {
        buffer
      },
      {
        ignoreEmptyParagraphs: false,
        // Enhanced style mapping for better Word document support
        styleMap: [
          // Cover titles
          "p[style-name='SF_Cover Title 1'] => h1.sf-cover-title:fresh",
          "p[style-name='SANGFOR-封面标题'] => h1.sf-cover-title-main:fresh",
          "p[style-name='SANGFOR-封面次标题'] => h2.sf-cover-subtitle:fresh",
          "p[style-name='SANGFOR-前言标题'] => h2.sf-preface-title:fresh",

          // English heading system
          "p[style-name='SF_EN_Heading 1'] => h1:fresh",
          "p[style-name='SF_EN_Heading 2'] => h2:fresh",
          "p[style-name='SF_EN_Heading 3'] => h3:fresh",
          "p[style-name='SF_EN_Heading 4'] => h4:fresh",
          "p[style-name='SF_EN_Heading 5'] => h5:fresh",
          "p[style-name='SF_EN_Heading 6'] => h6:fresh",

          // Chinese heading system
          "p[style-name='SANGFOR_1_标题1'] => h1:fresh",
          "p[style-name='SANGFOR_2_标题2'] => h2:fresh",
          "p[style-name='SANGFOR_3_标题3'] => h3:fresh",
          "p[style-name='SANGFOR_4_标题4'] => h4:fresh",

          // Cover bottom
          "p[style-name='SF_Cover Bottom'] => footer.sf-cover-bottom:fresh",
          "p[style-name='SF_EN_Cover Bottom'] => footer.sf-en-cover-bottom:fresh",
          "p[style-name='SANGFOR_底部'] => footer.sf-bottom:fresh",

          // List styles
          "p[style-name='SF_EN_Steps'] => p.sf-en-steps",
          "p[style-name='SF_EN_Lists Bullets'] => p.sf-en-lists-bullets",
          "p[style-name='SF_EN_Lists Numbers'] => p.sf-en-lists-numbers"
        ],
        convertImage: images.imgElement(async (image) => {
          const imageBase64 = await image.readAsBase64String();
          const uuid = crypto.randomUUID();
          const mime = image.contentType;
          imageList.push({
            uuid,
            base64: imageBase64,
            mime
          });
          return {
            src: uuid
          };
        })
      }
    );

    const { rawText } = html2md(html);

    return {
      rawText,
      imageList
    };
  } catch (error) {
    console.log('error doc read:', error);
    return Promise.reject('Can not read doc file, please convert to PDF');
  }
};
