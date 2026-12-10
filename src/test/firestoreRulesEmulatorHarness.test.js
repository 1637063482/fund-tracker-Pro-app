// Firestore Rules 模拟器启动器的公开环境与参数边界测试。
/* global process */
import { describe, expect, it } from 'vitest';
import {
  buildEmulatorEnv,
  buildFirebaseEmulatorInvocation,
} from '../../scripts/test/run-firestore-rules-emulator.mjs';

const inheritedSentinelKey = ['FIRESTORE', 'RULES', 'TEST', 'SENTINEL'].join('_');
const inheritedSentinelValue = ['SAFE', 'SENTINEL', 'VALUE'].join('_');

const parentEnvFixture = {
  Path: 'C:\\Windows\\System32',
  SystemRoot: 'C:\\Windows',
  ComSpec: 'C:\\Windows\\System32\\cmd.exe',
  PATHEXT: '.COM;.EXE;.BAT;.CMD',
  TEMP: 'C:\\Temp',
  TMP: 'C:\\Temp',
  USERPROFILE: 'C:\\Users\\rules-test',
  HOME: 'C:\\Users\\rules-test',
  APPDATA: 'C:\\Users\\rules-test\\AppData\\Roaming',
  LOCALAPPDATA: 'C:\\Users\\rules-test\\AppData\\Local',
  PROGRAMDATA: 'C:\\ProgramData',
  WINDIR: 'C:\\Windows',
  JAVA_HOME: 'C:\\Program Files\\Java\\jdk-21',
  LANG: 'zh_CN.UTF-8',
  LC_ALL: 'zh_CN.UTF-8',
  LC_CTYPE: 'zh_CN.UTF-8',
  NO_COLOR: '0',
  DEBUG: 'release',
  [inheritedSentinelKey]: inheritedSentinelValue,
  EXAMPLE_API_KEY: 'UNRELATED_SECRET_LIKE_ENV_VALUE',
  EXAMPLE_AUTH_TOKEN: 'UNRELATED_SECRET_LIKE_ENV_VALUE',
  EXAMPLE_CLIENT_SECRET: 'UNRELATED_SECRET_LIKE_ENV_VALUE',
  EXAMPLE_PASSWORD: 'UNRELATED_SECRET_LIKE_ENV_VALUE',
  HTTPS_PROXY: 'https://proxy.invalid',
  CODEX_SESSION_ID: 'UNRELATED_SECRET_LIKE_ENV_VALUE',
};

describe('Firestore Rules emulator harness boundary', () => {
  it('keeps required runtime values while excluding inherited debug, sentinel, secret-like and proxy keys', () => {
    const childEnv = buildEmulatorEnv(parentEnvFixture);

    expect(childEnv).toMatchObject({
      PATH: parentEnvFixture.Path,
      SystemRoot: parentEnvFixture.SystemRoot,
      ComSpec: parentEnvFixture.ComSpec,
      TEMP: parentEnvFixture.TEMP,
      TMP: parentEnvFixture.TMP,
      USERPROFILE: parentEnvFixture.USERPROFILE,
      HOME: parentEnvFixture.HOME,
      APPDATA: parentEnvFixture.APPDATA,
      LOCALAPPDATA: parentEnvFixture.LOCALAPPDATA,
      JAVA_HOME: parentEnvFixture.JAVA_HOME,
      NO_COLOR: '1',
    });
    expect(childEnv.DEBUG).toBeUndefined();
    expect(childEnv[inheritedSentinelKey]).toBeUndefined();
    expect(childEnv.HTTPS_PROXY).toBeUndefined();
    expect(childEnv.CODEX_SESSION_ID).toBeUndefined();
    expect(Object.keys(childEnv).some((key) => /(?:KEY|TOKEN|SECRET|PASSWORD)$/i.test(key))).toBe(false);
  });

  it('builds a fixed local firebase-tools invocation for the demo-only Rules test', () => {
    const invocation = buildFirebaseEmulatorInvocation(parentEnvFixture);

    expect(invocation.command).toBe(process.execPath);
    expect(invocation.shell).toBe(false);
    expect(invocation.args[0]).toMatch(/[\\/]node_modules[\\/]firebase-tools[\\/]lib[\\/]bin[\\/]firebase\.js$/);
    expect(invocation.args).toEqual([
      invocation.args[0],
      'emulators:exec',
      '--project',
      'demo-fund-tracker-pro',
      '--only',
      'firestore',
      expect.stringContaining('vitest run src/test/firestoreRules.emulator.test.js'),
    ]);
    expect(invocation.args.join(' ')).not.toContain('fund-tracker-66e68');
    expect(invocation.env.DEBUG).toBeUndefined();
    expect(invocation.env[inheritedSentinelKey]).toBeUndefined();
  });
});
