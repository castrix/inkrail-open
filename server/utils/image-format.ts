import { rasterContentType, rasterFormat } from '../../shared/utils/raster-format'

export const imageFormat = rasterFormat

export function imageContentType(binary: Buffer, url: string) {
  const format = url.match(/\.(png|webp|avif|gif)(?:\?|$)/i)?.[1]?.toLowerCase()
  return rasterContentType(binary, format ? 'image/' + format : 'image/jpeg')
}
