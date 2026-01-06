import type { DatabaseConfig } from '@fastgpt/global/core/dataset/type';
import { AsyncDB } from './asyncDB';
import { DatabaseErrEnum } from '@fastgpt/global/common/error/code/database';
import { addLog } from '../../../../common/system/log';

export class OracleClient extends AsyncDB {
  override async get_all_table_names(): Promise<Array<string>> {
    if (!this.db.isInitialized) {
      await this.db.initialize();
    }

    const queryRunner = this.db.createQueryRunner();

    try {
      const schema = this.config.schema || this.config.user.toUpperCase();

      const tables: { TABLE_NAME: string }[] = await queryRunner.query(
        `SELECT TABLE_NAME
         FROM ALL_TABLES
         WHERE OWNER = :schema
         ORDER BY TABLE_NAME`,
        [schema]
      );

      return tables.map((t) => t.TABLE_NAME);
    } finally {
      await queryRunner.release();
    }
  }

  static fromConfig(config: DatabaseConfig): OracleClient {
    const db = AsyncDB.from_uri(config);
    return new OracleClient(db, config);
  }

  override async checkConnection(): Promise<boolean> {
    try {
      await super.checkConnection();
      return true;
    } catch (err: any) {
      const code = err?.code;
      const errorNum = err?.errorNum;
      const oracleCode = errorNum || code;

      // Log diagnostic information
      addLog.warn('[Oracle checkConnection]:', {
        code,
        errorNum,
        message: err?.message,
        offset: err?.offset
      });

      switch (oracleCode) {
        // Oracle error codes
        case 1017: // ORA-01017: Invalid username/password
        case 'ORA-01017':
          return Promise.reject(DatabaseErrEnum.authError);
        case 12170: // ORA-12170: TNS Connect timeout
        case 'ORA-12170':
          return Promise.reject(DatabaseErrEnum.connectionTimeout);
        case 12514: // ORA-12514: TNS listener does not know service
        case 'ORA-12514':
          return Promise.reject(DatabaseErrEnum.databaseNameError);
        case 12541: // ORA-12541: TNS no listener
        case 'ORA-12541':
          return Promise.reject(DatabaseErrEnum.econnRefused);
        case 12545: // ORA-12545: Connect failed (host not found)
        case 'ORA-12545':
          return Promise.reject(DatabaseErrEnum.hostError);
        case 12543: // ORA-12543: Destination host unreachable
        case 'ORA-12543':
          return Promise.reject(DatabaseErrEnum.connectionFailed);

        // Standard Node.js errors
        case 'ECONNREFUSED':
          // Connection refused - Oracle not running
          return Promise.reject(DatabaseErrEnum.econnRefused);
        case 'ETIMEDOUT':
        case 'ETIMEOUT':
          // Connection timeout
          return Promise.reject(DatabaseErrEnum.connectionTimeout);
        case 'ENOTFOUND':
          // Host not found - DNS resolution failure
          return Promise.reject(DatabaseErrEnum.connectionFailed);
        case 'EHOSTUNREACH':
          // Host unreachable - network routing issue
          return Promise.reject(DatabaseErrEnum.hostError);
        case 'ERR_SOCKET_BAD_PORT':
          // Invalid port number
          return Promise.reject(DatabaseErrEnum.databasePortError);

        // Catch-all for unknown errors
        default:
          addLog.error('[Oracle checkConnection] Unknown error:', {
            code,
            errorNum,
            message: err?.message,
            stack: err?.stack
          });
          return Promise.reject(DatabaseErrEnum.checkError);
      }
    }
  }
}
