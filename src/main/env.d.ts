/** A file that is built along with the app. This is its path, outside of the archive of the packed app, where other programs can read it. */
declare module '*?asset&asarUnpack' {
  const path: string
  export default path
}
