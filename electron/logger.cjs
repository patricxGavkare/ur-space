const fs = require('fs');
const path = require('path');

const DEFAULT_MAX_LOG_DAYS = 14;

function formatLocalDate(date = new Date()) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function createLogger({ getLogsDir, maxDays = DEFAULT_MAX_LOG_DAYS, fsApi = fs }) {
  const getCurrentLogPath = (now = new Date()) =>
    path.join(getLogsDir(), `ur-space-${formatLocalDate(now)}.log`);

  const pruneOldLogs = (now = new Date()) => {
    try {
      const logsDir = getLogsDir();
      if (!fsApi.existsSync(logsDir)) return;
      const cutoff = new Date(
        now.getFullYear(),
        now.getMonth(),
        now.getDate() - Math.max(1, maxDays - 1)
      );
      const cutoffStr = formatLocalDate(cutoff);

      for (const name of fsApi.readdirSync(logsDir)) {
        const match = /^ur-space-(\d{4}-\d{2}-\d{2})\.log$/.exec(name);
        if (!match) continue;
        if (match[1] < cutoffStr) {
          try {
            fsApi.unlinkSync(path.join(logsDir, name));
          } catch {
            // Ignore unlink error
          }
        }
      }
    } catch {
      // Never throw from logger pruning
    }
  };

  const write = (level, message) => {
    try {
      const logsDir = getLogsDir();
      fsApi.mkdirSync(logsDir, { recursive: true });
      const now = new Date();
      const line = `[${now.toISOString()}] [${level}] ${String(message)}\n`;
      fsApi.appendFileSync(getCurrentLogPath(now), line, 'utf8');
    } catch {
      // Never crash caller on logging errors
    }
  };

  pruneOldLogs();

  return {
    info: (msg) => write('INFO', msg),
    warn: (msg) => write('WARN', msg),
    error: (msg) => write('ERROR', msg),
    pruneOldLogs,
    getCurrentLogPath,
  };
}

module.exports = {
  createLogger,
  formatLocalDate,
};
