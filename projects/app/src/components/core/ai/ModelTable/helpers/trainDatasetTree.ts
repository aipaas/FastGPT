import type {
  DatasetListItemType,
  DatasetListItemWithChildrenType
} from '@fastgpt/global/core/dataset/type';
import { DatasetTypeEnum } from '@fastgpt/global/core/dataset/constants';
import type { SelectedDatasetType } from '@fastgpt/global/core/workflow/type/io';
import DOMPurify from 'dompurify';

export type TreeSelectionState = {
  checked: boolean;
  indeterminate: boolean;
};

export type FilterTreeResult = {
  tree: DatasetListItemWithChildrenType[];
  expandedIds: Set<string>;
};

export type VisibleTreeSelectionMeta = {
  leafIds: string[];
  emptyFolderIds: string[];
};

export const buildSelectedDataset = (item: DatasetListItemType): SelectedDatasetType => ({
  datasetId: item._id,
  avatar: item.avatar,
  name: item.name,
  vectorModel: item.vectorModel,
  datasetType: item.type,
  dataCount: item.dataCount
});

export const normalizeSearchText = (value: string) => value.trim().toLowerCase();

export const buildTreeMeta = (treeData: DatasetListItemWithChildrenType[]) => {
  const folderLeafIdsMap = new Map<string, string[]>();
  const allLeafIds: string[] = [];
  const allLeafDatasetMap = new Map<string, SelectedDatasetType>();
  const emptyFolderIds: string[] = [];

  const walk = (nodes: DatasetListItemWithChildrenType[]): string[] => {
    return nodes.flatMap((node) => {
      const nodeId = String(node._id);

      if (node.type !== DatasetTypeEnum.folder) {
        allLeafIds.push(nodeId);
        allLeafDatasetMap.set(nodeId, buildSelectedDataset(node));
        return [nodeId];
      }

      const childLeafIds = walk(node.children ?? []);
      folderLeafIdsMap.set(nodeId, childLeafIds);
      if (childLeafIds.length === 0) {
        emptyFolderIds.push(nodeId);
      }
      return childLeafIds;
    });
  };

  walk(treeData);

  return {
    folderLeafIdsMap,
    allLeafIds,
    allLeafDatasetMap,
    emptyFolderIds
  };
};

export const computeSelectionStateMap = (
  treeData: DatasetListItemWithChildrenType[],
  selectedLeafIds: Set<string>,
  selectedEmptyFolderIds: Set<string>
) => {
  const stateMap = new Map<string, TreeSelectionState>();

  const walk = (node: DatasetListItemWithChildrenType): { total: number; selected: number } => {
    const nodeId = String(node._id);

    if (node.type !== DatasetTypeEnum.folder) {
      const selected = selectedLeafIds.has(nodeId) ? 1 : 0;
      return { total: 1, selected };
    }

    const result = (node.children ?? []).reduce(
      (acc, child) => {
        const childCount = walk(child);
        acc.total += childCount.total;
        acc.selected += childCount.selected;
        return acc;
      },
      { total: 0, selected: 0 }
    );

    stateMap.set(nodeId, {
      checked:
        result.total === 0
          ? selectedEmptyFolderIds.has(nodeId)
          : result.total === result.selected,
      indeterminate: result.total > 0 && result.selected > 0 && result.selected < result.total
    });

    return result;
  };

  treeData.forEach(walk);

  return stateMap;
};

export const filterTree = (
  treeData: DatasetListItemWithChildrenType[],
  keyword: string
): FilterTreeResult => {
  const text = normalizeSearchText(keyword);

  if (!text) {
    return {
      tree: treeData,
      expandedIds: new Set()
    };
  }

  const expandedIds = new Set<string>();

  const walk = (nodes: DatasetListItemWithChildrenType[]): DatasetListItemWithChildrenType[] => {
    return nodes.flatMap((node) => {
      const nodeId = String(node._id);
      const selfMatched = `${DOMPurify.sanitize(node.name)} ${DOMPurify.sanitize(node.intro ?? '')}`.toLowerCase().includes(text);

      if (selfMatched) {
        if (node.type === DatasetTypeEnum.folder && (node.children?.length ?? 0) > 0) {
          expandedIds.add(nodeId);
        }
        return [node];
      }

      if (node.type !== DatasetTypeEnum.folder || !node.children?.length) {
        return [];
      }

      const children = walk(node.children);
      if (children.length === 0) {
        return [];
      }

      expandedIds.add(nodeId);
      return [{ ...node, children }];
    });
  };

  return {
    tree: walk(treeData),
    expandedIds
  };
};

export const collectVisibleTreeSelectionMeta = (
  treeData: DatasetListItemWithChildrenType[]
): VisibleTreeSelectionMeta => {
  const leafIds: string[] = [];
  const emptyFolderIds: string[] = [];

  const walk = (nodes: DatasetListItemWithChildrenType[]) => {
    nodes.forEach((node) => {
      if (node.type === DatasetTypeEnum.folder) {
        if ((node.children?.length ?? 0) === 0) {
          emptyFolderIds.push(String(node._id));
          return;
        }
        walk(node.children ?? []);
        return;
      }
      leafIds.push(String(node._id));
    });
  };

  walk(treeData);

  return {
    leafIds,
    emptyFolderIds
  };
};

export const flattenDatasetTree = (treeData: DatasetListItemWithChildrenType[]) => {
  const result: DatasetListItemWithChildrenType[] = [];
  const stack = [...treeData];

  while (stack.length > 0) {
    const current = stack.pop();
    if (!current) continue;

    result.push(current);
    if (current.children?.length) {
      stack.push(...current.children);
    }
  }

  return result;
};
