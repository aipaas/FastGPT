import React from 'react';
import { VStack, Box, Grid, GridItem } from '@chakra-ui/react';
import type { FileItem } from './useFileUpload';
import FileItemComponent from './FileItem';

interface FileListProps {
  files: FileItem[];
  onRemoveFile?: (id: string) => void;
  onRetryFailed?: () => void;
  disabled?: boolean;
}

const FileList: React.FC<FileListProps> = ({ files, onRemoveFile, disabled = false }) => {
  if (files.length === 0) {
    return null;
  }

  return (
    <VStack
      spacing={2}
      align="stretch"
      data-testid="dataset-detail-components-file-upload-modal-file-list-vstack"
    >
      {/* 文件网格列表 */}
      <Box
        maxH="400px"
        overflowY="auto"
        data-testid="dataset-detail-components-file-upload-modal-file-list-box-1"
      >
        <Grid
          templateColumns="repeat(auto-fill, minmax(280px, 1fr))"
          gap={2}
          data-testid="dataset-detail-components-file-upload-modal-file-list-grid-1"
        >
          {files.map((fileItem) => (
            <GridItem
              key={fileItem.id}
              data-testid="dataset-detail-components-file-upload-modal-file-list-grid-i"
            >
              <FileItemComponent
                fileItem={fileItem}
                onRemove={() => onRemoveFile?.(fileItem.id)}
                disabled={disabled}
                data-testid="dataset-detail-components-file-upload-modal-file-list-fileit"
              />
            </GridItem>
          ))}
        </Grid>
      </Box>
    </VStack>
  );
};

export default React.memo(FileList);
