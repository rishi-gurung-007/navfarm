import { registerAs } from '@nestjs/config';
import { masterDatabaseName, systemDatabaseName } from '../core/database/database-names';

export default registerAs('database', () => {
  // The API does not open the system database by name, but a wrong value must
  // still stop startup before anything connects.
  systemDatabaseName();
  return {
    host: process.env.DATABASE_HOST || 'localhost',
    port: parseInt(process.env.DATABASE_PORT || '3306', 10),
    username: process.env.DATABASE_USERNAME || 'root',
    password: process.env.DATABASE_PASSWORD || '',
    database: masterDatabaseName(),
    // TiDB Cloud (and most managed MySQL-compatible hosts) require TLS; local
    // MySQL in dev does not, so this defaults off.
    ssl: process.env.DATABASE_SSL === 'true',
  };
});
