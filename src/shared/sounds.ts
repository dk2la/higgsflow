/**
 * What a sound looks like. The window works it out from the file once, and the app keeps it as JSON beside the still pictures of
 * videos, not in the Project.
 */
export interface SoundShape {
  /** In seconds. */
  length: number
  /** How loud each part of it gets, from 0 to 1 for the loudest. All parts last equally long. Empty for a sound too long to look at. */
  peaks: number[]
}
