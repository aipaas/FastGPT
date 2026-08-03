import { useContextSelector } from 'use-context-selector';
import { DatasetImportContext } from '../Context';
import React from 'react';
import dynamic from 'next/dynamic';

const ConnectDatabaseForm = dynamic(() => import('../components/ConnectDatabaseForm'));
const DataBaseConfig = dynamic(() => import('../components/DataBaseConfig'));

const ConnectDatabaseConfig = () => {
  const activeStep = useContextSelector(DatasetImportContext, (v) =>
    v.isEditMode ? v.tab : v.activeStep
  );

  return (
    <>
      {activeStep === 0 && (
        <ConnectDatabaseForm data-testid="dataset-detail-import-diff-source-connect-database-config-co" />
      )}
      {activeStep === 1 && (
        <DataBaseConfig data-testid="dataset-detail-import-diff-source-connect-database-config-da" />
      )}
    </>
  );
};

export default React.memo(ConnectDatabaseConfig);
