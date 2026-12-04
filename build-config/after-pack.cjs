// Electron fuses (Phase 10 security review): the packaged app can't be turned into a generic Node runtime, ignores
// NODE_OPTIONS and --inspect, and only loads its own, integrity-checked app.asar.
const path = require('node:path')
const { flipFuses, FuseVersion, FuseV1Options } = require('@electron/fuses')

exports.default = async function afterPack(ctx) {
  const app = path.join(ctx.appOutDir, `${ctx.packager.appInfo.productFilename}.app`)
  await flipFuses(app, {
    version: FuseVersion.V1,
    resetAdHocDarwinSignature: true,
    [FuseV1Options.RunAsNode]: false,
    [FuseV1Options.EnableNodeOptionsEnvironmentVariable]: false,
    [FuseV1Options.EnableNodeCliInspectArguments]: false,
    [FuseV1Options.EnableCookieEncryption]: true,
    [FuseV1Options.EnableEmbeddedAsarIntegrityValidation]: true,
    [FuseV1Options.OnlyLoadAppFromAsar]: true,
  })
}
