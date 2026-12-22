const { setTimeout: sleep } = require('node:timers/promises');

async function retryDatabase(connect, config, pause = sleep) {
  const attempts = Math.max(1, config.dbRetryLimit || 1);
  const base = Math.max(1, config.dbRetryDelayMs || 2000);

  for (let attempt = 1; ; attempt++) {
    try {
      const result = await connect();

      if (attempt > 1) console.log('DB 재연결 성공', { attempt });

      return result;
    } catch (error) {
      if (attempt >= attempts || ['28P01', '28000', '3D000', '42501'].includes(error.code)) throw error;
      const delay = Math.min(30000, base * 2 ** (attempt - 1));
      console.warn('DB 연결 재시도', { attempt, delay, code: error.code });
      await pause(delay);
    }
  }
}

// A pg Client is single-use, including after a rejected connect().
function openDatabase(Client, config, pause) {
  return retryDatabase(async () => {
    const client = new Client({ connectionTimeoutMillis: 10000, ...config.db });

    try {
      await client.connect();

      return client;
    } catch (error) {
      await client.end().catch(() => {});
      throw error;
    }
  }, config, pause);
}

module.exports = { openDatabase, retryDatabase };
