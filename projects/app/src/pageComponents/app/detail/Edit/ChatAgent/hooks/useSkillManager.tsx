import type {
  SkillOptionItemType,
  SkillItemType
} from '@fastgpt/web/components/common/Textarea/PromptEditor/plugins/SkillPickerPlugin';
import { useMemoEnhance } from '@fastgpt/web/hooks/useMemoEnhance';
import { useRequest } from '@fastgpt/web/hooks/useRequest';
import { useTranslation } from 'next-i18next';
import { useCallback, useMemo, useRef, useState } from 'react';
import {
  checkNeedsUserConfiguration,
  getToolConfigStatus,
  validateToolConfiguration
} from '@fastgpt/global/core/app/formEdit/utils';
import { useToast } from '@fastgpt/web/hooks/useToast';
import { FlowNodeTypeEnum } from '@fastgpt/global/core/workflow/node/constant';
import { FlowNodeTemplateTypeEnum } from '@fastgpt/global/core/workflow/constants';
import type { SkillLabelItemType } from '@fastgpt/web/components/common/Textarea/PromptEditor/plugins/SkillLabelPlugin';
import dynamic from 'next/dynamic';
import type {
  SelectedAgentSkillItemType,
  SelectedToolItemType
} from '@fastgpt/global/core/app/formEdit/type';
import {
  getAppToolTemplates,
  getToolPreviewNode,
  getTeamAppTemplates
} from '@/web/core/app/api/tool';
import { getSkillList } from '@/web/core/skill/api';
import { AgentSkillTypeEnum } from '@fastgpt/global/core/agentSkills/constants';
import type { ListSkillsResponse } from '@fastgpt/global/core/agentSkills/api';
import {
  AppFolderTypeList,
  AppTypeEnum,
  AppTypeList,
  ToolTypeList
} from '@fastgpt/global/core/app/constants';
import { useLatest } from 'ahooks';
import { SubAppIds, systemSubInfo } from '@fastgpt/global/core/workflow/node/agent/constants';
import { parseI18nString } from '@fastgpt/global/common/i18n/utils';
import type { SkillClickResult } from '@fastgpt/web/components/common/Textarea/PromptEditor/plugins/SkillPickerPlugin';

const ConfigToolModal = dynamic(() => import('../../component/ConfigToolModal'));
type AgentSkillListItemType = ListSkillsResponse['list'][number];

const isSubApp = (flowNodeType: FlowNodeTypeEnum) => {
  const subAppTypeMap: Record<string, boolean> = {
    [FlowNodeTypeEnum.toolSet]: true,
    [FlowNodeTypeEnum.tool]: true,
    [FlowNodeTypeEnum.appModule]: true,
    [FlowNodeTypeEnum.pluginModule]: true
  };
  return subAppTypeMap[flowNodeType];
};

const toSkillLabelItem = (
  tool: SelectedToolItemType,
  configStatus: SkillLabelItemType['configStatus']
): SkillLabelItemType => ({
  ...tool,
  id: tool.pluginId!,
  name: tool.name,
  configStatus
});

const toAgentSkillItem = (item: AgentSkillListItemType): SkillItemType => {
  const isFolder = item.type === AgentSkillTypeEnum.folder;

  return {
    id: item._id,
    label: item.name,
    icon: item.avatar || (isFolder ? 'common/folderFill' : 'core/skill/default'),
    description: item.description,
    isFolder,
    canClick: item.type === AgentSkillTypeEnum.skill
  };
};

const toAgentSkillLabelItem = (skill: SelectedAgentSkillItemType): SkillLabelItemType => ({
  id: skill.skillId,
  name: skill.name,
  avatar: skill.avatar || 'core/skill/default',
  intro: skill.description,
  flowNodeType: FlowNodeTypeEnum.tool,
  configStatus: skill.isDeleted ? 'invalid' : 'noConfig'
});

export const useSkillManager = ({
  selectedTools,
  selectedAgentSkills = [],
  onUpdateOrAddTool,
  onDeleteTool,
  onAddAgentSkill,
  canUploadFile,
  hasSelectedDataset,
  useAgentSandbox,
  onOpenDatasetSelect
}: {
  selectedTools: SelectedToolItemType[];
  selectedAgentSkills?: SelectedAgentSkillItemType[];
  onDeleteTool: (id: string) => void;
  onUpdateOrAddTool: (tool: SelectedToolItemType) => void;
  onAddAgentSkill?: (skill: SelectedAgentSkillItemType) => boolean;
  canUploadFile: boolean;
  hasSelectedDataset: boolean;
  useAgentSandbox: boolean;
  onOpenDatasetSelect?: () => void;
}) => {
  const { t, i18n } = useTranslation();
  const { toast } = useToast();

  /* ===== System tool ===== */
  const { data: systemTools = [] } = useRequest(
    async () => {
      const data = await getAppToolTemplates({ getAll: true }).catch((err) => {
        return [];
      });
      const apiTools = data
        .map<SkillItemType>((item) => {
          return {
            id: item.id,
            parentId: item.parentId,
            label: item.name,
            icon: item.avatar,
            description: item.intro,
            showArrow: item.isFolder,
            canClick: true,
            tools: data
              .filter((tool) => tool.parentId === item.id)
              .map((tool) => ({
                id: tool.id,
                name: tool.name
              }))
          };
        })
        .filter((item) => !item.parentId);

      // Merge internal tools
      const fileReadInfo = systemSubInfo[SubAppIds.fileRead];
      if (fileReadInfo) {
        apiTools.unshift({
          id: SubAppIds.fileRead,
          label: parseI18nString(fileReadInfo.name, i18n.language),
          icon: fileReadInfo.avatar,
          description: fileReadInfo.toolDescription,
          canClick: true
        });
      }

      const datasetSearchInfo = systemSubInfo[SubAppIds.datasetSearch];
      if (datasetSearchInfo) {
        apiTools.unshift({
          id: SubAppIds.datasetSearch,
          label: parseI18nString(datasetSearchInfo.name, i18n.language),
          icon: datasetSearchInfo.avatar,
          description: datasetSearchInfo.toolDescription,
          canClick: true
        });
      }

      const sandboxToolInfo = systemSubInfo[SubAppIds.sandboxTool];
      if (sandboxToolInfo) {
        apiTools.unshift({
          id: SubAppIds.sandboxTool,
          label: parseI18nString(sandboxToolInfo.name, i18n.language),
          icon: sandboxToolInfo.avatar,
          description: sandboxToolInfo.toolDescription,
          canClick: true
        });
      }

      return apiTools;
    },
    {
      manual: false
    }
  );
  const onLoadSystemTool = useCallback(
    async ({}: { searchKey?: string }) => {
      // 虚拟机工具不支持在 @ 面板中选择，直接过滤
      return systemTools.filter((tool) => tool.id !== SubAppIds.sandboxTool);
    },
    [systemTools]
  );

  /* ===== Team agents/tools ===== */
  const { data: allTeamApps = [] } = useRequest(() => getTeamAppTemplates({ parentId: null }), {
    manual: false
  });
  const myTools = useMemo(
    () =>
      allTeamApps
        .filter((item) => [AppTypeEnum.toolFolder, ...ToolTypeList].includes(item.appType))
        .map((item) => ({
          id: item.id,
          label: item.name,
          icon: item.avatar,
          isFolder: item.isFolder ?? false,
          canClick: !AppFolderTypeList.includes(item.appType)
        })),
    [allTeamApps]
  );
  const myAgents = useMemo(
    () =>
      allTeamApps
        .filter((item) => [AppTypeEnum.folder, ...AppTypeList].includes(item.appType))
        .map((item) => ({
          id: item.id,
          label: item.name,
          icon: item.avatar,
          isFolder: item.isFolder ?? false,
          canClick: !AppFolderTypeList.includes(item.appType)
        })),
    [allTeamApps]
  );

  const onFolderLoadTeamApps = useCallback(async (folderId: string, types: AppTypeEnum[]) => {
    const children = await getTeamAppTemplates({ parentId: folderId, type: types });

    if (!children || children.length === 0) {
      return [];
    }

    return children.map<SkillItemType>((item) => {
      return {
        parentId: folderId,
        id: item.id,
        label: item.name,
        icon: item.avatar,
        isFolder: item.isFolder ?? false,
        canClick: !AppFolderTypeList.includes(item.appType)
      };
    });
  }, []);

  /* ===== Agent skills ===== */
  const agentSkillMapRef = useRef<Map<string, AgentSkillListItemType>>(new Map());
  const cacheAgentSkillList = useCallback((list: AgentSkillListItemType[]) => {
    list.forEach((item) => {
      if (item.type === AgentSkillTypeEnum.skill) {
        agentSkillMapRef.current.set(item._id, item);
      }
    });

    return list.map(toAgentSkillItem);
  }, []);

  const { data: agentSkills = [] } = useRequest(
    async () => {
      if (!onAddAgentSkill) return [];

      const { list } = await getSkillList({ source: 'mine', parentId: '' });
      return cacheAgentSkillList(list);
    },
    {
      manual: false
    }
  );

  const onFolderLoadAgentSkills = useCallback(
    async (folderId: string) => {
      const { list } = await getSkillList({ source: 'mine', parentId: folderId });
      return cacheAgentSkillList(list);
    },
    [cacheAgentSkillList]
  );

  const lastSelectedTools = useLatest(selectedTools);
  const lastSelectedAgentSkills = useLatest(selectedAgentSkills);
  const onAddSkill = useCallback(
    async (skillId: string): Promise<SkillClickResult | undefined> => {
      const existsSkill = lastSelectedAgentSkills.current?.find((item) => item.skillId === skillId);
      if (existsSkill) {
        const skill = toAgentSkillLabelItem(existsSkill);

        return {
          id: skill.id,
          skill
        };
      }

      const targetSkill = agentSkillMapRef.current.get(skillId);

      if (!targetSkill) return;

      const selectedSkill: SelectedAgentSkillItemType = {
        skillId: targetSkill._id,
        name: targetSkill.name,
        description: targetSkill.description,
        avatar: targetSkill.avatar,
        isDeleted: false
      };
      if (!onAddAgentSkill?.(selectedSkill)) return;
      const skill = toAgentSkillLabelItem(selectedSkill);

      return {
        id: skill.id,
        skill
      };
    },
    [lastSelectedAgentSkills, onAddAgentSkill]
  );

  const onAddAppOrTool = useCallback(
    async (toolId: string): Promise<SkillClickResult | undefined> => {
      // Check tool exists, if exists, not update/add tool
      const existsTool = lastSelectedTools.current?.find((tool) => tool.pluginId === toolId);
      if (existsTool) {
        const skill = toSkillLabelItem(
          existsTool,
          getToolConfigStatus({ tool: existsTool }).status
        );

        return {
          id: skill.id,
          skill
        };
      }

      // Check if it's a sub agent tool
      if (toolId in systemSubInfo) {
        const subToolInfo = systemSubInfo[toolId as keyof typeof systemSubInfo];

        if (!subToolInfo) return;

        const configStatus: SkillLabelItemType['configStatus'] = (() => {
          if (toolId === SubAppIds.datasetSearch) {
            // 知识库检索：未配置知识库时仍可正常显示（waitingForConfig），点击可打开知识库选择弹窗
            return hasSelectedDataset ? 'configured' : 'waitingForConfig';
          }

          if (toolId === SubAppIds.fileRead) {
            if (!canUploadFile) {
              toast({
                title: t('common:error.please_enable_file_upload'),
                status: 'warning'
              });
            }
            return canUploadFile ? 'configured' : 'invalid';
          }

          if (toolId === SubAppIds.sandboxTool) {
            return useAgentSandbox ? 'noConfig' : 'invalid';
          }

          return 'noConfig';
        })();

        const skill: SkillLabelItemType = {
          id: toolId,
          pluginId: toolId,
          name: parseI18nString(subToolInfo.name, i18n.language),
          avatar: subToolInfo.avatar,
          intro: subToolInfo.toolDescription,
          flowNodeType: FlowNodeTypeEnum.tool,
          templateType: FlowNodeTemplateTypeEnum.tools,
          inputs: [],
          outputs: [],
          configStatus
        };

        return {
          id: skill.id,
          skill
        };
      }

      const toolTemplate = await getToolPreviewNode({ appId: toolId });

      const toolValid = validateToolConfiguration({
        toolTemplate,
        canUploadFile
      });
      if (!toolValid) {
        toast({
          title: t('app:simple_tool_tips'),
          status: 'warning'
        });
        return;
      }

      const tool = {
        ...toolTemplate,
        id: toolTemplate.pluginId!
      };
      const configStatus = getToolConfigStatus({ tool }).status;
      const skill = toSkillLabelItem(tool, configStatus);

      onUpdateOrAddTool({
        ...tool,
        configStatus
      });

      return {
        id: skill.id,
        skill
      };
    },
    [
      canUploadFile,
      hasSelectedDataset,
      i18n.language,
      lastSelectedTools,
      onUpdateOrAddTool,
      t,
      toast,
      useAgentSandbox
    ]
  );

  /* ===== Skill option ===== */
  const skillOption = useMemo<SkillOptionItemType>(() => {
    return {
      onSelect: async (id: string) => {
        if (id === 'skill') {
          return {
            description: t('app:space_to_expand_folder'),
            list: agentSkills,
            onFolderLoad: onFolderLoadAgentSkills,
            onClick: onAddSkill
          };
        } else if (id === 'systemTool') {
          const data = await onLoadSystemTool({});
          return {
            list: data,
            onClick: onAddAppOrTool
          };
        } else if (id === 'myTools') {
          return {
            description: t('app:space_to_expand_folder'),
            list: myTools,
            onFolderLoad: (folderId: string) => onFolderLoadTeamApps(folderId, ToolTypeList),
            onClick: onAddAppOrTool
          };
        } else if (id === 'agent') {
          return {
            description: t('app:space_to_expand_folder'),
            list: myAgents,
            onFolderLoad: (folderId: string) => onFolderLoadTeamApps(folderId, AppTypeList),
            onClick: onAddAppOrTool
          };
        }
        return undefined;
      },
      list: [
        {
          id: 'skill',
          label: 'Skill',
          icon: 'core/skill/default',
          canClick: false
        },
        {
          id: 'systemTool',
          label: t('app:core.module.template.System Tools'),
          icon: 'core/workflow/template/toolCall',
          canClick: false
        },
        {
          id: 'myTools',
          label: t('common:navbar.Tools'),
          icon: 'core/app/type/pluginFill',
          canClick: false
        },
        {
          id: 'agent',
          label: t('app:my_agents'),
          icon: 'core/workflow/template/runApp',
          canClick: false
        }
      ]
    };
  }, [
    onAddAppOrTool,
    onAddSkill,
    onLoadSystemTool,
    myTools,
    myAgents,
    agentSkills,
    onFolderLoadTeamApps,
    onFolderLoadAgentSkills,
    t
  ]);

  /* ===== Selected skills ===== */
  const selectedSkills = useMemoEnhance<SkillLabelItemType[]>(() => {
    const tools = selectedTools.map((tool) => {
      const configStatus: SkillLabelItemType['configStatus'] = (() => {
        if (tool.pluginData?.error) {
          return 'invalid';
        }
        if (tool.pluginId === SubAppIds.fileRead) {
          return canUploadFile ? 'configured' : 'invalid';
        }
        if (tool.pluginId === SubAppIds.datasetSearch) {
          return hasSelectedDataset ? 'configured' : 'waitingForConfig';
        }
        return tool.configStatus || 'waitingForConfig';
      })();

      return {
        ...tool,
        id: tool.pluginId!,
        name: tool.name,
        configStatus
      };
    });

    // Merge file read tool
    if (canUploadFile) {
      const fileReadInfo = systemSubInfo[SubAppIds.fileRead];

      tools.push({
        id: SubAppIds.fileRead,
        pluginId: SubAppIds.fileRead,
        name: parseI18nString(fileReadInfo.name, i18n.language),
        avatar: fileReadInfo.avatar,
        intro: fileReadInfo.toolDescription,
        flowNodeType: FlowNodeTypeEnum.tool,
        templateType: FlowNodeTemplateTypeEnum.tools,
        inputs: [],
        outputs: [],
        configStatus: 'noConfig'
      });
    }

    const datasetSearchInfo = systemSubInfo[SubAppIds.datasetSearch];
    if (datasetSearchInfo) {
      tools.push({
        id: SubAppIds.datasetSearch,
        pluginId: SubAppIds.datasetSearch,
        name: parseI18nString(datasetSearchInfo.name, i18n.language),
        avatar: datasetSearchInfo.avatar,
        intro: datasetSearchInfo.toolDescription,
        flowNodeType: FlowNodeTypeEnum.tool,
        templateType: FlowNodeTemplateTypeEnum.tools,
        inputs: [],
        outputs: [],
        configStatus: hasSelectedDataset ? 'configured' : 'waitingForConfig'
      });
    }

    // Merge sandbox tool
    const sandboxToolInfo = systemSubInfo[SubAppIds.sandboxTool];
    if (sandboxToolInfo) {
      tools.push({
        id: SubAppIds.sandboxTool,
        pluginId: SubAppIds.sandboxTool,
        name: parseI18nString(sandboxToolInfo.name, i18n.language),
        avatar: sandboxToolInfo.avatar,
        intro: sandboxToolInfo.toolDescription,
        flowNodeType: FlowNodeTypeEnum.tool,
        templateType: FlowNodeTemplateTypeEnum.tools,
        inputs: [],
        outputs: [],
        configStatus: useAgentSandbox ? 'noConfig' : 'invalid'
      });
    }

    return [...tools, ...selectedAgentSkills.map(toAgentSkillLabelItem)];
  }, [
    selectedTools,
    selectedAgentSkills,
    canUploadFile,
    hasSelectedDataset,
    useAgentSandbox,
    i18n.language
  ]);

  const [configTool, setConfigTool] = useState<SelectedToolItemType>();
  const onClickSkill = useCallback(
    (id: string) => {
      // Skill 无配置，直接返回
      if (selectedAgentSkills.some((skill) => skill.skillId === id)) {
        return;
      }

      // 知识库检索工具：直接打开知识库选择弹窗（无论是否已配置知识库）
      if (id === SubAppIds.datasetSearch) {
        onOpenDatasetSelect?.();
        return;
      }

      const tool = selectedTools.find((tool) => tool.pluginId === id);
      if (!tool) return;

      if (isSubApp(tool.flowNodeType)) {
        const hasFormInput = checkNeedsUserConfiguration(tool);
        if (!hasFormInput) {
          return;
        }

        setConfigTool(tool);
      }
    },
    [selectedAgentSkills, selectedTools, onOpenDatasetSelect]
  );
  const onRemoveSkill = useCallback(() => {}, []);

  const SkillModal = useCallback(() => {
    return (
      <>
        {!!configTool && (
          <ConfigToolModal
            configTool={configTool}
            onCloseConfigTool={() => setConfigTool(undefined)}
            onAddTool={(tool) =>
              onUpdateOrAddTool({
                ...tool,
                configStatus: 'configured'
              })
            }
            data-testid="app-detail-edit-chat-agent-hooks-use-skill-manager-configtoo"
          />
        )}
      </>
    );
  }, [configTool, onUpdateOrAddTool]);

  return {
    skillOption,
    selectedSkills,
    onClickSkill,
    onRemoveSkill,
    SkillModal
  };
};
