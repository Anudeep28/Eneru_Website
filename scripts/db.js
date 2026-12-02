/**
 * Local PostgreSQL helper for the CRM.
 *
 *   npm run db:start    start the project-local cluster (port 5434)
 *   npm run db:stop     stop it
 *   npm run db:status   is it accepting connections?
 *
 * The project keeps its own PostgreSQL data directory in `.pgdata`, so the
 * CRM never touches any other database on this laptop. When you move the app
 * to a server, simply point DATABASE_URL at that server instead.
 */
import net from 'node:net';
import fs from 'node:fs';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import config from '../server/config.js';

const { pgBin, dataDir, port } = config.localDb;
const postgresExe = path.join(pgBin, 'postgres.exe');
const pgCtlExe = path.join(pgBin, 'pg_ctl.exe');
const logFile = path.join(config.root, 'pg-server.log');
const pidFile = path.join(dataDir, 'postmaster.pid');

function isPortOpen(timeout = 700) {
  return new Promise((resolve) => {
    const socket = new net.Socket();
    let settled = false;
    const finish = (value) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve(value);
    };
    socket.setTimeout(timeout);
    socket.once('connect', () => finish(true));
    socket.once('timeout', () => finish(false));
    socket.once('error', () => finish(false));
    socket.connect(port, '127.0.0.1');
  });
}

async function waitForServer(seconds = 30) {
  const deadline = Date.now() + seconds * 1000;
  while (Date.now() < deadline) {
    if (await isPortOpen()) return true;
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  return false;
}

function ensureClusterExists() {
  if (fs.existsSync(path.join(dataDir, 'PG_VERSION'))) return true;
  console.error('');
  console.error('  No local PostgreSQL cluster found at:');
  console.error(`  ${dataDir}`);
  console.error('');
  console.error('  Create the database on this laptop with:');
  console.error('    1. Install PostgreSQL 17 (https://www.postgresql.org/download/windows/)');
  console.error('    2. Create a database and put its connection string in .env as DATABASE_URL');
  console.error('    3. Run: npm run setup');
  console.error('');
  console.error('  (This project already ships with a local cluster on the original laptop.)');
  return false;
}

async function start() {
  if (await isPortOpen()) {
    console.log(`✓ PostgreSQL already running on 127.0.0.1:${port}.`);
    return;
  }
  if (!ensureClusterExists()) process.exit(1);
  if (!fs.existsSync(postgresExe)) {
    console.error(`PostgreSQL binaries not found at: ${pgBin}`);
    console.error('Set PG_BIN in .env to your PostgreSQL bin folder.');
    process.exit(1);
  }

  const logFd = fs.openSync(logFile, 'a');
  const child = spawn(postgresExe, ['-D', dataDir, '-p', String(port), '-c', 'listen_addresses=127.0.0.1'], {
    detached: true,
    stdio: ['ignore', logFd, logFd],
    windowsHide: true
  });
  child.unref();

  const ready = await waitForServer(30);
  fs.closeSync(logFd);
  if (ready) {
    console.log(`✓ PostgreSQL started on 127.0.0.1:${port} (data: .pgdata).`);
  } else {
    console.error(`✗ PostgreSQL did not start in time. See ${logFile}`);
    process.exit(1);
  }
}

async function stop() {
  if (!(await isPortOpen())) {
    console.log('PostgreSQL is not running.');
    return;
  }
  if (fs.existsSync(pgCtlExe) && fs.existsSync(dataDir)) {
    const result = spawnSync(pgCtlExe, ['-D', dataDir, '-m', 'fast', 'stop'], { encoding: 'utf8' });
    if (result.status === 0) {
      console.log('✓ PostgreSQL stopped.');
      return;
    }
  }
  // Fallback: terminate using the pid file, then verify the port closed.
  try {
    const pid = Number(fs.readFileSync(pidFile, 'utf8').split('\n')[0]);
    if (Number.isFinite(pid)) process.kill(pid);
  } catch {
    try {
      const pid = Number(fs.readFileSync(pidFile, 'utf8').split('\n')[0]);
      if (Number.isFinite(pid)) spawnSync('taskkill', ['/PID', String(pid), '/F'], { windowsHide: true });
    } catch {
      /* handled below */
    }
  }
  await new Promise((resolve) => setTimeout(resolve, 1500));
  if (!(await isPortOpen())) {
    console.log('✓ PostgreSQL stopped.');
    return;
  }
  console.error('Could not stop PostgreSQL automatically from this terminal.');
  console.error('Run this in a normal PowerShell window (or as Administrator):');
  console.error(`  "${pgCtlExe}" -D "${dataDir}" -m fast stop`);
  process.exit(1);
}

async function status() {
  const running = await isPortOpen();
  console.log(running ? `✓ PostgreSQL is running on 127.0.0.1:${port}.` : `✗ PostgreSQL is not running on 127.0.0.1:${port}.`);
  process.exitCode = running ? 0 : 1;
}

const command = process.argv[2] || 'status';
if (command === 'start') await start();
else if (command === 'stop') await stop();
else if (command === 'status') await status();
else {
  console.error('Usage: node scripts/db.js <start|stop|status>');
  process.exitCode = 1;
}
