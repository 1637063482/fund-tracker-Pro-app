// Firestore Rules 模拟器测试启动器：用最小环境调用本地 firebase-tools。
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const require = createRequire(import.meta.url);
const scriptDirectory = path.dirname(fileURLToPath(import.meta.url));
const repositoryRoot = path.resolve(scriptDirectory, '../..');
const firebaseToolsPackagePath = require.resolve('firebase-tools/package.json');
const firebaseToolsPackage = JSON.parse(readFileSync(firebaseToolsPackagePath, 'utf8'));
const firebaseCliPath = path.resolve(
  path.dirname(firebaseToolsPackagePath),
  firebaseToolsPackage.bin.firebase,
);

export const FIRESTORE_RULES_PROJECT_ID = 'demo-fund-tracker-pro';
export const FIRESTORE_RULES_TEST_COMMAND =
  'vitest run src/test/firestoreRules.emulator.test.js --no-file-parallelism --maxWorkers=1';

const inheritedEnvironmentAliases = Object.freeze({
  PATH: ['Path', 'PATH'],
  SystemRoot: ['SystemRoot', 'SYSTEMROOT'],
  ComSpec: ['ComSpec', 'COMSPEC'],
  PATHEXT: ['PATHEXT', 'pathext'],
  TEMP: ['TEMP', 'temp'],
  TMP: ['TMP', 'tmp'],
  TMPDIR: ['TMPDIR', 'tmpdir'],
  USERPROFILE: ['USERPROFILE', 'userprofile'],
  HOME: ['HOME', 'home'],
  APPDATA: ['APPDATA', 'appdata'],
  LOCALAPPDATA: ['LOCALAPPDATA', 'localappdata'],
  PROGRAMDATA: ['PROGRAMDATA', 'programdata'],
  WINDIR: ['WINDIR', 'windir'],
  JAVA_HOME: ['JAVA_HOME', 'java_home'],
  LANG: ['LANG', 'lang'],
  LANGUAGE: ['LANGUAGE', 'language'],
  LC_ALL: ['LC_ALL', 'lc_all'],
  LC_CTYPE: ['LC_CTYPE', 'lc_ctype'],
  TZ: ['TZ', 'tz'],
});

const readInheritedValue = (sourceEnv, aliases) => {
  for (const alias of aliases) {
    if (typeof sourceEnv[alias] === 'string') {
      return sourceEnv[alias];
    }
  }

  const normalizedAliases = new Set(aliases.map((alias) => alias.toLowerCase()));
  const actualKey = Object.keys(sourceEnv).find((key) => normalizedAliases.has(key.toLowerCase()));
  return actualKey ? sourceEnv[actualKey] : undefined;
};

export const buildEmulatorEnv = (sourceEnv = process.env) => {
  const childEnv = {};

  for (const [childKey, aliases] of Object.entries(inheritedEnvironmentAliases)) {
    const value = readInheritedValue(sourceEnv, aliases);
    if (typeof value === 'string' && value.length > 0) {
      childEnv[childKey] = value;
    }
  }

  // firebase-tools must not enable its debug console/file logger from a parent process.
  childEnv.NO_COLOR = '1';
  return childEnv;
};

export const buildFirebaseEmulatorInvocation = (sourceEnv = process.env) => ({
  command: process.execPath,
  args: [
    firebaseCliPath,
    'emulators:exec',
    '--project',
    FIRESTORE_RULES_PROJECT_ID,
    '--only',
    'firestore',
    FIRESTORE_RULES_TEST_COMMAND,
  ],
  cwd: repositoryRoot,
  env: buildEmulatorEnv(sourceEnv),
  shell: false,
  windowsHide: true,
});

const signalNames = ['SIGINT', 'SIGTERM', 'SIGHUP', 'SIGQUIT', 'SIGBREAK'];

export const runFirestoreRulesEmulator = (sourceEnv = process.env) => {
  const invocation = buildFirebaseEmulatorInvocation(sourceEnv);

  return new Promise((resolve, reject) => {
    const child = spawn(invocation.command, invocation.args, {
      cwd: invocation.cwd,
      env: invocation.env,
      shell: invocation.shell,
      windowsHide: invocation.windowsHide,
      stdio: 'inherit',
    });

    const forwardSignal = (signal) => {
      if (child.exitCode === null && !child.killed) {
        child.kill(signal);
      }
    };
    signalNames.forEach((signal) => process.once(signal, forwardSignal));

    const cleanup = () => {
      signalNames.forEach((signal) => process.removeListener(signal, forwardSignal));
    };

    child.once('error', (error) => {
      cleanup();
      reject(error);
    });
    child.once('exit', (code, signal) => {
      cleanup();
      resolve(signal ? 1 : (code ?? 1));
    });
  });
};

const isMainModule = process.argv[1]
  && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url;

if (isMainModule) {
  try {
    process.exitCode = await runFirestoreRulesEmulator();
  } catch {
    console.error('Firestore Rules emulator wrapper failed to start.');
    process.exitCode = 1;
  }
}
