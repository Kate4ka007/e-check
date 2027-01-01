import {
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  HttpCode,
  Param,
  Patch,
  Post,
  Req,
  Res,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common'
import { FileInterceptor } from '@nestjs/platform-express'
import {
  ApiError,
  ReceiptListQuerySchema,
  ReceiptPatchSchema,
  type ReceiptConfirmResponse,
  type ReceiptDetail,
  type ReceiptListResponse,
  type ReceiptPatch,
  type ReceiptProcessingResponse,
  type ReceiptReprocessResponse,
  type ReceiptUploadResponse,
} from '@receipt-tracker/contracts'
import type { Request, Response } from 'express'
import { z } from 'zod'
import { AuthGuard } from '../auth/auth.guard'
import { ReceiptsService } from './receipts.service'

const IdempotencyKeySchema = z.uuid()

@Controller('receipts')
@UseGuards(AuthGuard)
export class ReceiptsController {
  constructor(private readonly receipts: ReceiptsService) {}

  @Post('upload')
  @HttpCode(202)
  @UseInterceptors(FileInterceptor('file'))
  async upload(
    @UploadedFile() file: Express.Multer.File | undefined,
    @Headers('idempotency-key') idempotencyKeyHeader: string | undefined,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<ReceiptUploadResponse> {
    const idempotencyKey = IdempotencyKeySchema.safeParse(idempotencyKeyHeader)
    if (!idempotencyKey.success) {
      throw new ApiError('VALIDATION_FAILED', 'Idempotency-Key header is required', 422)
    }

    const entryMode = typeof req.body?.entryMode === 'string' ? req.body.entryMode : undefined

    const result = await this.receipts.upload({
      userId: req.userId!,
      idempotencyKey: idempotencyKey.data,
      file: file?.buffer,
      entryModeRaw: entryMode,
    })

    res.status(result.statusCode)
    return result.body
  }

  @Get()
  async list(@Req() req: Request): Promise<ReceiptListResponse> {
    return this.receipts.list(req.userId!, ReceiptListQuerySchema.parse(req.query))
  }

  @Get(':id/processing')
  async getProcessing(
    @Param('id') receiptId: string,
    @Req() req: Request,
  ): Promise<ReceiptProcessingResponse> {
    return this.receipts.getProcessingStatus(req.userId!, receiptId)
  }

  @Get(':id')
  async getById(@Param('id') receiptId: string, @Req() req: Request): Promise<ReceiptDetail> {
    return this.receipts.getById(req.userId!, receiptId)
  }

  @Patch(':id')
  async patch(
    @Param('id') receiptId: string,
    @Body() body: unknown,
    @Req() req: Request,
  ): Promise<ReceiptDetail> {
    const patch = ReceiptPatchSchema.parse(body) as ReceiptPatch
    return this.receipts.patch(req.userId!, receiptId, patch)
  }

  @Delete(':id')
  @HttpCode(204)
  async remove(@Param('id') receiptId: string, @Req() req: Request): Promise<void> {
    await this.receipts.remove(req.userId!, receiptId)
  }

  @Post(':id/confirm')
  async confirm(
    @Param('id') receiptId: string,
    @Req() req: Request,
  ): Promise<ReceiptConfirmResponse> {
    return this.receipts.confirm(req.userId!, receiptId)
  }

  @Post(':id/reprocess')
  @HttpCode(202)
  async reprocess(
    @Param('id') receiptId: string,
    @Req() req: Request,
  ): Promise<ReceiptReprocessResponse> {
    return this.receipts.reprocess(req.userId!, receiptId)
  }
}
