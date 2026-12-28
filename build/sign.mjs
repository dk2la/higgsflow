import { join } from 'node:path'
import { sign } from '@electron/osx-sign'

/**
 * Signs the app and everything in it, as the Mac's hardened runtime needs it. `certificate` is what `withCertificate` gives. Without
 * one the signature is for this Mac only.
 */
export const signApp = (app, certificate) => sign({
  app,
  platform: 'darwin',
  identity: certificate?.identity ?? '-',
  keychain: certificate?.keychain,
  identityValidation: false,
  // It would look for one in the folders of the user.
  preEmbedProvisioningProfile: false,
  // These are no programs. The signature of what they lie in covers them.
  ignore: /\.(asar|bin|dat|icns|nib|pak)$/,
  // Left out, the app could ask for the camera, the place and more.
  optionsForFile: () => ({
    hardenedRuntime: true, entitlements: join(import.meta.dirname, certificate ? 'entitlements.plist' : 'entitlements.adhoc.plist'),
  }),
})
