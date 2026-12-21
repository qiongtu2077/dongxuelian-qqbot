'use strict'
// 仅在专用模拟器中检查新版本，不安装传入的测试包。所有签名材料均为本轮临时生成。
const assert = require('node:assert/strict')
const {execFileSync} = require('node:child_process')
const fs = require('node:fs')
const {tmpdir} = require('node:os')
const {join, basename} = require('node:path')
const {ANDROID_HOME, LIAN_TEST_ADB, LIAN_TEST_SERIAL} = process.env
const app = 'app.lian.mobile.debug'
const runner = app + '.test/androidx.test.runner.AndroidJUnitRunner'
const dir = 'files/update-test'

// 只操作明确指定的本地模拟器，限制等待时间。
function adb(args) {
  return execFileSync(LIAN_TEST_ADB, ['-s', LIAN_TEST_SERIAL, ...args],
    {windowsHide:true, timeout:90000, encoding:'utf8'}).trim()
}

// 将调试包与另一证书重签的副本送入测试进程私有目录。
function main(next) {
  assert(ANDROID_HOME && LIAN_TEST_ADB && /^127\.0\.0\.1:\d{1,5}$/.test(LIAN_TEST_SERIAL))
  assert(next && fs.statSync(next).isFile(), '需提供更高版本的调试包')
  const busy = adb(['shell', 'run-as '+app+' sh -c \'if test -e no_backup/lianboard/connection.v1 || test -e '+dir+'; then echo busy; fi\''])
  assert(!busy, '该模拟器已有绑定或测试资料，停止')
  const root = fs.mkdtempSync(join(tmpdir(), 'lian-update-'))
  const key = join(root, 'throwaway.p12')
  const wrong = join(root, 'wrong.apk')
  const options = {windowsHide:true, timeout:30000, stdio:'pipe'}
  let created = false
  try {
    execFileSync('keytool', ['-genkeypair', '-keystore', key, '-storepass', 'android', '-keypass', 'android',
      '-storetype', 'PKCS12', '-alias', 'test', '-keyalg', 'RSA', '-dname', 'CN=Fixture', '-validity', '1'], options)
    execFileSync('java', ['-jar', join(ANDROID_HOME, 'build-tools/36.0.0/lib/apksigner.jar'),
      'sign', '--ks', key, '--ks-pass', 'pass:android', '--out', wrong, next], options)
    adb(['shell', 'run-as', app, 'mkdir', dir])
    created = true
    for (const [name, file] of [['next', next], ['wrong', wrong]]) {
      // 使用 adb 的文件传输协议，避免 Windows 调试桥截断大文件的标准输入。
      const path = '/data/local/tmp/' + basename(root) + '-' + name + '.apk'
      const dest = dir + '/' + name + '.apk'
      try {
        adb(['push', file, path])
        adb(['shell', 'cat '+path+' | run-as '+app+" sh -c 'cat > "+dest+"'"])
        assert.equal(Number(adb(['shell', 'run-as', app, 'stat', '-c', '%s', dest])), fs.statSync(file).size)
      } finally {
        adb(['shell', 'rm', '-f', path])
      }
    }
    const text = adb(['shell', 'am', 'instrument', '-w', '-e', 'class', 'app.lian.mobile.UpdateTest', runner])
    assert.match(text, /OK \(2 tests\)/)
    console.log('PASS Android update packageChecks, cancelAndRetry')
  } finally {
    fs.rmSync(root, {recursive:true, force:true})
    if (created) adb(['shell', 'run-as', app, 'rm', '-rf', dir])
  }
}

main(process.argv[2])
