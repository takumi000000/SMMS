/** `npm run db:init` 用。DBファイルを作成しスキーマを適用する。 */
import { db } from './index.js';
import { createLogger } from '../utils/logger.js';

const log = createLogger('db:init');
db();
log.info('データベースを初期化しました');
process.exit(0);
