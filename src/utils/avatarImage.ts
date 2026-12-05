/**
 * The profile photo as it's stored: a square JPEG small enough for settings
 * (#106). The largest avatar is 96 px, so 192 px stays sharp on 2× screens.
 */
export const AVATAR_PX = 192

/** The picked file couldn't be read as an image. */
export class NotAnImageError extends Error {
  constructor() {
    super('That file isn’t an image.')
    this.name = 'NotAnImageError'
  }
}

/** The centred square of a `width` × `height` image, in its own pixels. */
export function centreSquare(width: number, height: number): { x: number; y: number; side: number } {
  const side = Math.min(width, height)
  return { x: (width - side) / 2, y: (height - side) / 2, side }
}

/**
 * Crop the photo to its centred square, scale it to `AVATAR_PX` and encode it
 * as a JPEG data URL (about 10–30 KB). Transparent areas turn white, as JPEG
 * has no transparency. Rejects with `NotAnImageError` when the browser can't
 * decode the file.
 */
export async function shrinkAvatar(file: Blob): Promise<string> {
  let image: ImageBitmap
  try {
    image = await createImageBitmap(file)
  } catch {
    throw new NotAnImageError()
  }
  try {
    const { x, y, side } = centreSquare(image.width, image.height)
    const canvas = document.createElement('canvas')
    canvas.width = AVATAR_PX
    canvas.height = AVATAR_PX
    const context = canvas.getContext('2d')
    if (!context) throw new NotAnImageError()
    context.fillStyle = '#ffffff'
    context.fillRect(0, 0, AVATAR_PX, AVATAR_PX)
    context.imageSmoothingQuality = 'high'
    context.drawImage(image, x, y, side, side, 0, 0, AVATAR_PX, AVATAR_PX)
    return canvas.toDataURL('image/jpeg', 0.85)
  } finally {
    image.close()
  }
}
