import { join } from 'node:path'
import { packager } from '@electron/packager'
import { signApp } from './sign.mjs'

/** Packs what `electron-vite build` made into `dist/HiggsFlow-darwin-arm64/HiggsFlow.app`, an app for Macs with Apple silicon. */

/** What the Mac calls a Project file. Declared here, because no other app does. */
const PROJECT_FILE = 'io.github.dk2la.higgsflow.project'

const [folder] = await packager({
  dir: join(import.meta.dirname, '..'),
  out: join(import.meta.dirname, '../dist'),
  overwrite: true,
  platform: 'darwin',
  arch: 'arm64',
  // The Mac knows the app by this, also after an update. It never changes.
  appBundleId: 'io.github.dk2la.higgsflow',
  appCategoryType: 'public.app-category.graphics-design',
  icon: join(import.meta.dirname, 'icon.icns'),
  // One archive, which Electron reads like a folder. The database opens from in it. Only the script for Blender lies beside it, in
  // `app.asar.unpacked`, because another program has to read that.
  asar: { unpack: '*.py' },
  // Only what was built, and what it needs at run time: the `dependencies`. PGlite brings extensions we do not use.
  ignore: [/^\/(?!(out|node_modules|package\.json)(\/|$))/, /^\/node_modules\/\.vite/, /\.(map|d\.c?ts)$/, /\/pglite\/dist\/.*\.tar\.gz$/],
  extendInfo: {
    // Electron's updater then refuses an older version, which might not open the data any more.
    ElectronSquirrelPreventDowngrades: true,
    CFBundleDocumentTypes: [{
      CFBundleTypeName: 'HiggsFlow Project',
      CFBundleTypeRole: 'Editor',
      LSHandlerRank: 'Owner',
      LSItemContentTypes: [PROJECT_FILE],
    }],
    UTExportedTypeDeclarations: [{
      UTTypeIdentifier: PROJECT_FILE,
      UTTypeDescription: 'HiggsFlow Project',
      UTTypeConformsTo: ['public.data'],
      UTTypeTagSpecification: { 'public.filename-extension': ['higgsflow'] },
    }],
  },
})
// Without a certificate: only `build/downloads.mjs` signs with one, when a release is made.
await signApp(join(folder, 'HiggsFlow.app'))
