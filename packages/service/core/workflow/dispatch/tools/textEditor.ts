import { DispatchNodeResponseKeyEnum } from '@fastgpt/global/core/workflow/runtime/constants';
import type { ModuleDispatchProps } from '@fastgpt/global/core/workflow/runtime/type';
import type { NodeInputKeyEnum } from '@fastgpt/global/core/workflow/constants';
import { NodeOutputKeyEnum } from '@fastgpt/global/core/workflow/constants';
import { type DispatchNodeResultType } from '@fastgpt/global/core/workflow/runtime/type';
import { replaceVariable } from '@fastgpt/global/common/string/tools';

type Props = ModuleDispatchProps<{
  [NodeInputKeyEnum.textareaInput]: string;
  [NodeInputKeyEnum.addInputParam]: Record<string, any>;
}>;
type Response = DispatchNodeResultType<{
  [NodeOutputKeyEnum.text]: string;
}>;

export const dispatchTextEditor = (props: Record<string, any>): Response => {
  const {
    variables,
    params: { system_textareaInput: text = '', system_addInputParam: customVariables = {} }
  } = props as Props;

  // 非字符串或模板不含占位符时直接返回，避免对大变量表做无意义的序列化与替换
  if (typeof text !== 'string' || !text.includes('{{')) {
    return {
      data: {
        [NodeOutputKeyEnum.text]: text
      },
      [DispatchNodeResponseKeyEnum.nodeResponse]: {
        textOutput: text
      }
    };
  }

  // 变量按需取值：只对模板实际引用的变量做格式化/序列化，
  // 避免把会话历史、检索结果等大对象整体 JSON.stringify。
  const lazyVariables = new Proxy((variables ?? {}) as Record<string, any>, {
    has(target, key) {
      if (typeof key !== 'string') return key in target;

      return (
        Object.prototype.hasOwnProperty.call(target, key) ||
        Object.prototype.hasOwnProperty.call(customVariables, key)
      );
    },
    get(target, key) {
      if (typeof key !== 'string') return Reflect.get(target, key);
      if (Object.prototype.hasOwnProperty.call(target, key)) return target[key];
      if (!Object.prototype.hasOwnProperty.call(customVariables, key)) return undefined;

      const val = customVariables[key];
      if (typeof val === 'object') return JSON.stringify(val, null, 2);
      if (typeof val === 'number') return String(val);
      if (typeof val === 'boolean') return val ? 'true' : 'false';
      return val;
    }
  }) as Record<string, any>;

  const textResult = replaceVariable(text, lazyVariables);

  return {
    data: {
      [NodeOutputKeyEnum.text]: textResult
    },
    [DispatchNodeResponseKeyEnum.nodeResponse]: {
      textOutput: textResult
    }
  };
};
