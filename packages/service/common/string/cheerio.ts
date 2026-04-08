import { type UrlFetchParams, type UrlFetchResponse } from '@fastgpt/global/common/file/api';
import * as cheerio from 'cheerio';
import { axios } from '../api/axios';
import { htmlToMarkdown } from './utils';
import { isInternalAddress } from '../system/utils';
import { parseByCustomService } from '../file/read/utils';
import { addLog } from '../system/log';

export const cheerioToHtml = ({
  fetchUrl,
  $,
  selector
}: {
  fetchUrl: string;
  $: cheerio.CheerioAPI;
  selector?: string;
}) => {
  // get origin url
  const originUrl = new URL(fetchUrl).origin;
  const protocol = new URL(fetchUrl).protocol; // http: or https:

  const usedSelector = selector || 'body';
  const selectDom = $(usedSelector);

  // remove i element
  selectDom.find('i,script,style').remove();

  // remove empty a element
  selectDom
    .find('a')
    .filter((i, el) => {
      return $(el).text().trim() === '' && $(el).children().length === 0;
    })
    .remove();

  // if link,img startWith /, add origin url
  selectDom.find('a').each((i, el) => {
    const href = $(el).attr('href');
    if (href) {
      if (href.startsWith('//')) {
        $(el).attr('href', protocol + href);
      } else if (href.startsWith('/')) {
        $(el).attr('href', originUrl + href);
      }
    }
  });
  selectDom.find('img, video, source, audio, iframe').each((i, el) => {
    const src = $(el).attr('src');
    if (src) {
      if (src.startsWith('//')) {
        $(el).attr('src', protocol + src);
      } else if (src.startsWith('/')) {
        $(el).attr('src', originUrl + src);
      }
    }
  });

  const html = selectDom
    .map((item, dom) => {
      return $(dom).html();
    })
    .get()
    .join('\n');

  const title = $('head title').text() || $('h1:first').text() || fetchUrl;

  return {
    html,
    title,
    usedSelector
  };
};
export const urlsFetch = async ({
  urlList,
  selector,
  teamId,
  tmbId
}: UrlFetchParams): Promise<UrlFetchResponse> => {
  urlList = urlList.filter((url) => /^(http|https):\/\/[^ "]+$/.test(url));

  const response = await Promise.all(
    urlList.map(async (url) => {
      const isInternal = isInternalAddress(url);
      if (isInternal) {
        return {
          url,
          title: '',
          content: 'Cannot fetch internal url',
          selector: ''
        };
      }

      try {
        const fetchRes = await axios.get(url, {
          timeout: 30000
        });

        const rawHtml: string = fetchRes.data;

        // 当系统配置了自定义服务 URL + key，且有团队上下文时，自动使用自定义服务
        const useCustomService =
          teamId &&
          tmbId &&
          global.systemEnv?.customPdfParse?.url &&
          global.systemEnv?.customPdfParse?.key;
        if (useCustomService) {
          addLog.info('[urlsFetch] Using custom parse service', { url });
          const htmlBuffer = Buffer.from(rawHtml, 'utf-8');
          const parseResult = await parseByCustomService({
            teamId,
            tmbId,
            buffer: htmlBuffer,
            extension: 'html',
            filename: 'file.html'
          });
          addLog.info('[urlsFetch] Custom parse service returned', {
            url,
            mdLength: parseResult.rawText?.length
          });
          // title 仍用 cheerio 从原始 HTML 解析
          const $ = cheerio.load(rawHtml);
          const title = $('head title').text() || $('h1:first').text() || url;
          return {
            url,
            title,
            content: parseResult.rawText,
            selector: ''
          };
        }

        // 降级：cheerio 清理 + turndown
        const $ = cheerio.load(rawHtml);
        const { title, html, usedSelector } = cheerioToHtml({
          fetchUrl: url,
          $,
          selector
        });

        const md = await htmlToMarkdown(html);

        return {
          url,
          title,
          content: md,
          selector: usedSelector
        };
      } catch (error) {
        console.log(error, 'fetch error');

        return {
          url,
          title: '',
          content: '',
          selector: ''
        };
      }
    })
  );

  return response;
};

export const loadContentByCheerio = async (content: string) => cheerio.load(content);
