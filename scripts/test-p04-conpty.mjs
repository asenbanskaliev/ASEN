import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const fixture = fileURLToPath(new URL('../tests/fixtures/p04-conpty-supervisor.cpp', import.meta.url));
const receipt = 'P04 token=p04-roundtrip-82 exit=73 close=returned eof=drained job=empty';
const failedProbeReceipt = 'P04 probe=timeout child=terminated:74 close=returned eof=drained job=empty --probe-failure';
const deadlineMs = 10_000;
class WatchdogTimeout extends Error {}
class ProbeFailure extends Error {}

function supervise(exe, mode, cwd, env) {
  return new Promise((resolve, reject) => {
    const child = spawn(exe, [mode], { cwd, env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    const expected = `${mode === '--probe-failure' ? failedProbeReceipt : `${receipt} ${mode}`}\r\n`;
    const deadline = performance.now() + deadlineMs;
    let receiptOnTime = false;
    let stdout = '';
    let stderr = '';
    let overflow = false;
    let failure;
    let timedOut = false;
    let killed = false;
    let reap;
    function collect(buffer, chunk) {
      if (buffer.length + chunk.length <= 4096) return buffer + chunk;
      overflow = true;
      return buffer;
    }
    child.stdout.setEncoding('utf8').on('data', (chunk) => {
      stdout = collect(stdout, chunk);
      if (!timedOut && !overflow && stdout === expected && performance.now() < deadline) receiptOnTime = true;
    });
    child.stderr.setEncoding('utf8').on('data', (chunk) => { stderr = collect(stderr, chunk); });
    child.on('error', (error) => { failure = error; });
    const timer = setTimeout(() => {
      timedOut = true;
      killed = child.kill('SIGKILL'); // On Windows, terminates this exact process handle.
      reap = setTimeout(() => {
        child.unref();
        child.stdout.destroy();
        child.stderr.destroy();
        reject(new Error(`P04 ${mode}: watchdog did not observe supervisor reaping`));
      }, 5_000);
    }, deadlineMs);
    child.once('close', (code, signal) => {
      clearTimeout(timer);
      clearTimeout(reap);
      if (failure) return reject(failure);
      if (timedOut) {
        if (!killed || code !== null || signal !== 'SIGKILL') {
          return reject(new Error(`P04 ${mode}: deadline expired without proven watchdog termination`));
        }
        if (mode !== '--hang' || !receiptOnTime || overflow || stdout !== expected || stderr !== '') {
          return reject(new Error(`P04 ${mode}: timeout without an exact pre-deadline cleanup receipt`));
        }
        return reject(new WatchdogTimeout(`P04 ${mode}: external timeout (${deadlineMs} ms); supervisor terminated and reaped`));
      }
      if (mode === '--probe-failure' && code === 74 && signal === null && receiptOnTime && !overflow && stdout === expected && stderr === '') {
        return reject(new ProbeFailure('P04 probe timeout; child forcibly terminated; Job empty; supervisor exited:74 (not clean)'));
      }
      if (mode !== '--normal' || code !== 0 || signal !== null || !receiptOnTime || overflow || stdout !== expected || stderr !== '') {
        return reject(new Error(`P04 ${mode}: code=${code}, signal=${signal}, stdout=${JSON.stringify(stdout)}, stderr=${JSON.stringify(stderr)}`));
      }
      resolve(receipt);
    });
  });
}

async function main() {
  assert.equal(process.platform, 'win32', 'P04 requires Windows ConPTY');
  const work = mkdtempSync(join(tmpdir(), 'asen-p04-conpty-'));
  try {
    const exe = join(work, 'supervisor.exe');
    const allowed = (keys) => Object.fromEntries(keys.flatMap((key) => {
      const value = process.env[key];
      return value === undefined ? [] : [[key, value]];
    }));
    const supervisorEnv = { ...allowed(['SystemRoot', 'WINDIR', 'SystemDrive']), TEMP: work, TMP: work };
    const compilerEnv = { ...supervisorEnv, ...allowed(['PATH', 'INCLUDE', 'LIB', 'LIBPATH', 'PATHEXT', 'ComSpec']) };
    const build = spawnSync('cl.exe', ['/nologo', '/std:c++17', '/W4', '/WX', '/EHsc',
      '/Fesupervisor.exe', fixture], {
      cwd: work, env: compilerEnv, stdio: 'inherit',
      windowsHide: true, timeout: 60_000, killSignal: 'SIGKILL',
    });
    if (build.error) throw build.error;
    assert.equal(build.status, 0, `P04 MSVC failed (signal=${build.signal})`);
    console.log(`${await supervise(exe, '--normal', work, supervisorEnv)} supervisor=exited:0`);
    await assert.rejects(supervise(exe, '--probe-failure', work, supervisorEnv), (error) => {
      assert.ok(error instanceof ProbeFailure, String(error));
      console.log(`${failedProbeReceipt}; ${error.message}; failure expected`);
      return true;
    }, 'P04 failed probe must prove forced child cleanup and nonzero supervisor exit');
    await assert.rejects(supervise(exe, '--hang', work, supervisorEnv), (error) => {
      assert.ok(error instanceof WatchdogTimeout, String(error));
      console.log(`${receipt} --hang; ${error.message}; failure expected`);
      return true;
    }, 'P04 hang must fail under the external watchdog');
  } finally {
    rmSync(work, { recursive: true });
  }
}

await main();
