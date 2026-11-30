import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Post,
  Put,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common'
import {
  AdvancedBudgetInputSchema,
  AdvancedBudgetRangeQuerySchema,
  ApiError,
  BudgetAlertDismissSchema,
  BudgetSettingsSchema,
  type AdvancedBudget,
  type AdvancedBudgetInput,
  type AdvancedBudgetList,
  type BudgetAlertList,
  type BudgetSettings,
  type KnownStoreList,
} from '@receipt-tracker/contracts'
import type { Request } from 'express'
import { z } from 'zod'
import { AuthGuard } from '../auth/auth.guard'
import { AdvancedBudgetsService } from './advanced-budgets.service'

const IdSchema = z.uuid()

@Controller('budgets/advanced')
@UseGuards(AuthGuard)
export class AdvancedBudgetsController {
  constructor(private readonly budgets: AdvancedBudgetsService) {}

  @Get()
  list(@Query() query: Record<string, unknown>, @Req() req: Request): Promise<AdvancedBudgetList> {
    if (query.from === undefined && query.to === undefined) {
      return this.budgets.list(req.userId!)
    }
    const parsed = AdvancedBudgetRangeQuerySchema.safeParse(query)
    if (!parsed.success) {
      throw new ApiError('VALIDATION_FAILED', 'Invalid budget range', 422)
    }
    return this.budgets.list(req.userId!, parsed.data)
  }

  @Get('alerts')
  alerts(@Req() req: Request): Promise<BudgetAlertList> {
    return this.budgets.alerts(req.userId!)
  }

  @Post('alerts/dismiss')
  @HttpCode(204)
  async dismissAlert(@Body() body: unknown, @Req() req: Request): Promise<void> {
    const parsed = BudgetAlertDismissSchema.safeParse(body)
    if (!parsed.success) {
      throw new ApiError('VALIDATION_FAILED', 'Invalid alert', 422)
    }
    await this.budgets.dismissAlert(req.userId!, parsed.data)
  }

  @Get('settings')
  settings(@Req() req: Request): Promise<BudgetSettings> {
    return this.budgets.settings(req.userId!)
  }

  @Put('settings')
  saveSettings(@Body() body: unknown, @Req() req: Request): Promise<BudgetSettings> {
    const parsed = BudgetSettingsSchema.safeParse(body)
    if (!parsed.success) {
      throw new ApiError('VALIDATION_FAILED', 'Invalid budget settings', 422)
    }
    return this.budgets.saveSettings(req.userId!, parsed.data)
  }

  @Get('stores')
  stores(@Req() req: Request): Promise<KnownStoreList> {
    return this.budgets.stores(req.userId!)
  }

  @Post()
  create(@Body() body: unknown, @Req() req: Request): Promise<AdvancedBudget> {
    return this.budgets.create(req.userId!, this.parseInput(body))
  }

  @Put(':id')
  update(
    @Param('id') id: string,
    @Body() body: unknown,
    @Req() req: Request,
  ): Promise<AdvancedBudget> {
    return this.budgets.update(req.userId!, this.parseId(id), this.parseInput(body))
  }

  @Delete(':id')
  @HttpCode(204)
  async remove(@Param('id') id: string, @Req() req: Request): Promise<void> {
    await this.budgets.remove(req.userId!, this.parseId(id))
  }

  private parseId(id: string): string {
    const parsed = IdSchema.safeParse(id)
    if (!parsed.success) {
      throw new ApiError('NOT_FOUND', 'Budget not found', 404)
    }
    return parsed.data
  }

  private parseInput(body: unknown): AdvancedBudgetInput {
    const parsed = AdvancedBudgetInputSchema.safeParse(body)
    if (!parsed.success) {
      const details: Record<string, string[]> = {}
      for (const issue of parsed.error.issues) {
        const path = issue.path.join('.') || '_root'
        details[path] ??= []
        details[path].push(issue.message)
      }
      throw new ApiError('VALIDATION_FAILED', 'Invalid budget', 422, details)
    }
    return parsed.data
  }
}
