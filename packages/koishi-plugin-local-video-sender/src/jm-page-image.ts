/**
 * MODULE: 禁漫页面图片还原与转码。
 * 职责: 计算条带分割数，按条带还原被打乱的页面图片，并转成 PDF 可嵌入的 JPEG。
 * 边界: 不访问网络、不读写文件、不生成 PDF。
 */
const crypto = require('crypto') as typeof import('crypto')
const sharp = require('sharp') as typeof import('sharp')

export const JM_MAX_PAGE_EDGE = 3200

const JPEG_QUALITY = 82
const MIDDLE_SCRAMBLE_ID = 268850
const NEW_SCRAMBLE_ID = 421926

export interface JmPageImage {
  data: Buffer
  width: number
  height: number
}

// 条带数由 scramble_id、章节 ID 和不含扩展名的图片名共同决定；早于 scramble_id 的图片不分割。
export function getJmStripCount(scrambleId: number, photoId: number, fileName: string): number {
  if (photoId < scrambleId) return 0
  if (photoId < MIDDLE_SCRAMBLE_ID) return 10
  const modulus = photoId < NEW_SCRAMBLE_ID ? 10 : 8
  const digest = crypto.createHash('md5').update(`${photoId}${fileName.replace(/\.[^.]+$/, '')}`).digest('hex')
  return (digest.charCodeAt(digest.length - 1) % modulus) * 2 + 2
}

// 把按条带逆序存放的像素行恢复到原始位置；行内字节连续，通道数不限。
export function descrambleJmRows(source: Buffer, width: number, height: number, channels: number, strips: number): Buffer {
  const rowBytes = width * channels
  if (strips <= 1 || strips >= height || source.length < rowBytes * height) return source
  const output = Buffer.allocUnsafe(rowBytes * height)
  const move = Math.floor(height / strips)
  const over = height % strips
  for (let index = 0; index < strips; index += 1) {
    const ySrc = height - move * (index + 1) - over
    let yDst = move * index
    const rows = index === 0 ? move + over : move
    if (index !== 0) yDst += over
    source.copy(output, yDst * rowBytes, ySrc * rowBytes, (ySrc + rows) * rowBytes)
  }
  return output
}

// 解码为 RGB 像素后按需还原条带，再编码为 JPEG；超大页面等比缩小以限制内存和体积。
export async function renderJmPage(source: Buffer, strips: number): Promise<JmPageImage> {
  const { data, info } = await sharp(source, { animated: false }).removeAlpha().toColorspace('srgb').raw().toBuffer({ resolveWithObject: true })
  if (info.channels !== 3) throw new Error(`页面像素通道异常：${info.channels}`)
  const restored = descrambleJmRows(data, info.width, info.height, info.channels, strips)
  let pipeline = sharp(restored, { raw: { width: info.width, height: info.height, channels: info.channels } })
  if (info.width > JM_MAX_PAGE_EDGE || info.height > JM_MAX_PAGE_EDGE) {
    pipeline = pipeline.resize({ width: JM_MAX_PAGE_EDGE, height: JM_MAX_PAGE_EDGE, fit: 'inside', withoutEnlargement: true })
  }
  const encoded = await pipeline.jpeg({ quality: JPEG_QUALITY, chromaSubsampling: '4:2:0' }).toBuffer({ resolveWithObject: true })
  return { data: encoded.data, width: encoded.info.width, height: encoded.info.height }
}
