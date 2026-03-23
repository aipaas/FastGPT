/**
 * @file 服务注册
 */

import type { z } from 'zod';

type zType = z.ZodType<any>;

/* 保留关键字类型 */
type ReservedKeywords = 'defineCapabilitiey' | 'exportCapabilitiey';

/* 能力的完整类型定义 - 使用泛型 ActionReturn 来精确表示返回类型 */
type CapabilityDefinition<
  P extends zType = any,
  R extends zType = any,
  ActionReturn = z.infer<R> | Promise<z.infer<R>>
> = {
  params: P;
  result: R;
  action: (params: z.infer<P>) => ActionReturn;
};

/* 已注册能力的映射类型 - 同时存储参数和返回值 */
type RegisteredCapabilities = Record<string, CapabilityDefinition<any, any, any>>;

/* 服务动作执行函数类型 */
type Action<P extends zType, R extends zType> = (
  params: z.infer<P>
) => z.infer<R> | Promise<z.infer<R>>;

/* 提取 action 的真实返回类型 (同步或异步) */
type ExtractActionReturnType<T> = T extends (...args: any[]) => infer R ? R : T;

/* 能力代理类型 - 用于累积已注册的能力 */
type CapabilityProxy<TCapabilities extends RegisteredCapabilities = {}> = {
  /* 已注册能力的调用方法 - 根据 action 的实际返回类型推导 */
  [K in keyof TCapabilities]: (
    params: z.infer<TCapabilities[K]['params']>
  ) => ExtractActionReturnType<TCapabilities[K]['action']>;
} & {
  /* 定义新能力 - capabilityName 不能是保留关键字 */
  defineCapabilitiey: <
    Name extends string,
    P extends zType,
    R extends zType,
    ActionReturn extends z.infer<R> | Promise<z.infer<R>>
  >(config: {
    /** 能力名称, 不能使用: defineCapabilitiey | exportCapabilitiey */
    capabilityName: Name extends ReservedKeywords ? never : Name;
    description?: string;
    params?: P;
    result?: R;
    action: (params: z.infer<P>) => ActionReturn;
  }) => CapabilityProxy<TCapabilities & Record<Name, CapabilityDefinition<P, R, ActionReturn>>>;
  /* 导出能力对象, 只包含已注册的能力 */
  exportCapabilitiey: () => {
    [K in keyof TCapabilities]: (
      params: z.infer<TCapabilities[K]['params']>
    ) => ExtractActionReturnType<TCapabilities[K]['action']>;
  };
};

/* 服务的能力 */
interface Capability<P extends zType = any, R extends zType = any> {
  name: string;
  description?: string;
  params?: P;
  result?: R;
  action?: Action<P, R>;
}

/* 服务定义 */
interface ServiceDefinition {
  name: string;
  capabilities: Map<string, Capability>;
  description?: string;
}

/* 服务的能力构建 */
class ServiceCapabilityBuilder<P extends zType, R extends zType> {
  private capability: Capability<P, R>;

  constructor(private capabilityName: string) {
    this.capability = { name: capabilityName };
  }

  /* 设置能力描述 */
  description(desc: string): ServiceCapabilityBuilder<P, R> {
    this.capability.description = desc;
    return this;
  }

  /* Action 参数定义 */
  parameters(schema?: P): ServiceCapabilityBuilder<P, R> {
    this.capability.params = schema;
    return this;
  }

  /* Action 返回值定义 */
  result(schema: R): ServiceCapabilityBuilder<P, R> {
    this.capability.result = schema;
    return this;
  }

  /* 设置能力执行动作 */
  action(fn: Action<P, R>): ServiceCapabilityBuilder<P, R> {
    this.capability.action = fn;
    return this;
  }
}

/* 服务实例 */
class ServiceInstance {
  private definition: ServiceDefinition;

  constructor(name: string) {
    this.definition = {
      name,
      capabilities: new Map()
    };
  }

  /* 执行能力（私有方法）- 智能选择同步或异步 */
  private executeCapability<P = any, R = any>(capabilityName: string, params: P): R | Promise<R> {
    const capability = this.definition.capabilities.get(capabilityName);

    if (!capability) {
      throw new Error(`[SAS ServiceRegistry] 能力不存在: ${capabilityName}`);
    }

    if (!capability.action) {
      throw new Error(`[SAS ServiceRegistry] 能力未实现: ${capabilityName}`);
    }

    // 尝试同步执行
    try {
      // 参数验证（同步）
      let validatedParams = params;
      if (capability.params) {
        validatedParams = capability.params.parse(params);
      }

      // 执行 action
      const result = capability.action(validatedParams);

      // 检查结果是否是 Promise
      if (result instanceof Promise) {
        // 异步处理
        return result.then((r) => {
          if (capability.result) {
            return capability.result!.parseAsync(r);
          }
          return r;
        });
      } else {
        // 同步处理
        if (capability.result) {
          return capability.result.parse(result);
        }
        return result;
      }
    } catch (error) {
      // 如果同步解析失败，尝试异步
      return (async () => {
        // 参数验证（异步）
        let validatedParams = params;
        if (capability.params) {
          validatedParams = await capability.params.parseAsync(params);
        }

        // 执行 action
        const result = await capability.action!(validatedParams);

        // 返回值验证（异步）
        if (capability.result) {
          return await capability.result.parseAsync(result);
        }

        return result;
      })();
    }
  }

  /* 设置服务描述 */
  description(desc: string): ServiceInstance {
    this.definition.description = desc;
    return this;
  }

  /* 定义能力: 链式注册, 返回包含已注册能力和继续注册能力的对象 */
  defineCapabilitiey<
    Name extends string,
    P extends zType,
    R extends zType,
    ActionReturn extends z.infer<R> | Promise<z.infer<R>>
  >(config: {
    capabilityName: Name;
    description: string;
    params?: P;
    result?: R;
    action: (params: z.infer<P>) => ActionReturn;
  }): CapabilityProxy<Record<Name, CapabilityDefinition<P, R, ActionReturn>>> {
    const { capabilityName, description, params, result, action } = config;

    // 检查保留关键字
    const reservedKeywords: ReservedKeywords[] = ['defineCapabilitiey', 'exportCapabilitiey'];

    if (capabilityName in reservedKeywords) {
      throw new Error(
        `[SAS ServiceRegistry] 能力名称 "${capabilityName}" 是保留关键字, 不能使用. 保留关键字:${reservedKeywords.join(', ')}`
      );
    }

    // 注册能力
    const builder = new ServiceCapabilityBuilder(capabilityName);
    builder.description(description).parameters(params).action(action);

    if (result) {
      builder.result(result);
    }

    // 将构建好的 capability 添加到服务定义中
    this.definition.capabilities.set(capabilityName, (builder as any).capability);

    // 返回代理对象, 包含已注册能力和继续注册能力
    const self = this;
    const proxy = new Proxy({} as any, {
      get(_target, prop: string) {
        if (prop === 'defineCapabilitiey') {
          // 返回继续注册的方法
          return (newConfig: any) => self.defineCapabilitiey(newConfig);
        }
        if (prop === 'exportCapabilitiey') {
          // 返回导出方法，只包含已注册能力和 help 方法
          return () => {
            const exportProxy = new Proxy({} as any, {
              get(_target, prop: string) {
                return (params: any) => self.executeCapability(prop, params);
              }
            });
            return exportProxy;
          };
        }

        // 返回已注册能力的调用方法
        return (params: any) => self.executeCapability(prop, params);
      }
    });

    return proxy;
  }
}

/* 服务注册器 */
export class ServiceRegistry {
  private static services = new Map<string, ServiceInstance>();

  /* 创建或获取服务 */
  static create(serviceName: string): ServiceInstance {
    if (!this.services.has(serviceName)) {
      const service = new ServiceInstance(serviceName);
      this.services.set(serviceName, service);
    }
    return this.services.get(serviceName)!;
  }
}
