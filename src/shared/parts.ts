/**
 * What the files of a Result call each other. They are given by where they are in the Project's folder, which several share
 * a folder of their own in: "Robot/textures/wood.png" is "textures/wood.png" to the others.
 */
export const nameAmongParts = (file: string): string => file.slice(file.indexOf('/') + 1)
