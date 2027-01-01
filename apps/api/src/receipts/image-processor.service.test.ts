import { describe, expect, it } from 'vitest'
import sharp from 'sharp'
import { hashBuffer } from './file-signature'
import { ImageProcessorService } from './image-processor.service'

const service = new ImageProcessorService()

function png(width: number, height: number) {
  return sharp({
    create: { width, height, channels: 3, background: { r: 200, g: 200, b: 200 } },
  })
    .png()
    .toBuffer()
}

describe('ImageProcessorService.assertSupported', () => {
  it('returns the detected mime type', async () => {
    expect(service.assertSupported(await png(10, 10))).toBe('image/png')
  })

  it('rejects unsupported files', () => {
    expect(() => service.assertSupported(Buffer.from('%PDF-1.7'))).toThrow(
      expect.objectContaining({ code: 'RECEIPT_FILE_TYPE_UNSUPPORTED', status: 415 }),
    )
  })
})

describe('ImageProcessorService.process', () => {
  it('rejects files smaller than 1 KB', async () => {
    await expect(service.process(await png(300, 300))).rejects.toMatchObject({
      code: 'RECEIPT_IMAGE_INVALID',
      status: 422,
    })
  })

  it('rejects images with a side below 200 px', async () => {
    const small = await sharp({
      create: {
        width: 150,
        height: 150,
        channels: 3,
        background: { r: 0, g: 0, b: 0 },
        noise: { type: 'gaussian', mean: 128, sigma: 60 },
      },
    })
      .png()
      .toBuffer()
    expect(small.byteLength).toBeGreaterThan(1024)
    await expect(service.process(small)).rejects.toMatchObject({ code: 'RECEIPT_IMAGE_INVALID' })
  })

  it('rejects a supported signature with broken image data', async () => {
    const broken = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(2000, 1)])
    await expect(service.process(broken)).rejects.toMatchObject({
      code: 'RECEIPT_IMAGE_INVALID',
      status: 422,
    })
  })

  it('converts to JPEG, limits the size and builds a thumbnail', async () => {
    const source = await png(3000, 1000)
    const result = await service.process(source)

    expect(result.mimeType).toBe('image/jpeg')
    expect(result.width).toBe(2000)
    expect(result.height).toBe(667)
    expect(result.sourceSha256).toBe(hashBuffer(source))
    expect(result.sourceBytes).toBe(source.byteLength)

    const image = await sharp(result.image).metadata()
    const thumbnail = await sharp(result.thumbnail).metadata()
    expect(image.format).toBe('jpeg')
    expect(thumbnail.format).toBe('jpeg')
    expect(thumbnail.width).toBe(400)
  })

  it('does not enlarge small images', async () => {
    const result = await service.process(await png(600, 800))
    expect(result.width).toBe(600)
    expect(result.height).toBe(800)
    expect((await sharp(result.thumbnail).metadata()).height).toBe(400)
  })
})
