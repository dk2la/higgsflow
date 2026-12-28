import { keepErrorNotes, noteError } from '../../shared/errorNotes'

/** Puts the notes of the window into the same file as those of the rest of the app, also about errors nobody expected. */
export function keepErrors(): void {
  // The folder of the app, or the address of the server that serves its code while somebody works on it.
  keepErrorNotes([new URL('../../', location.href).href], window.higgsflow.keepErrorNote)
  window.addEventListener('error', ({ error }) => {
    // Without one it is only a remark of Chromium, such as on the size of something that changed twice.
    if (error) noteError('Something failed in the window', error)
  })
  window.addEventListener('unhandledrejection', ({ reason }) => noteError('Something failed in the window that nobody waited for', reason))
}
