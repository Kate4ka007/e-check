import { Controller, Get, Query, UseGuards } from '@nestjs/common'
import { AnalyticsQuerySchema, ApiError } from '@receipt-tracker/contracts'
import { AuthGuard } from '../auth/auth.guard'
import { AnalyticsService } from './analytics.service'

@Controller('analytics')
@UseGuards(AuthGuard)
export class AnalyticsController {
  constructor(private readonly analytics: AnalyticsService) {}

  @Get('overview')
  overview(@Query() query: Record<string, unknown>) {
    return this.analytics.overview(this.parseQuery(query))
  }

  @Get('summary')
  summary(@Query() query: Record<string, unknown>) {
    return this.analytics.summary(this.parseQuery(query))
  }

  @Get('by-category')
  byCategory(@Query() query: Record<string, unknown>) {
    return this.analytics.byCategory(this.parseQuery(query))
  }

  @Get('by-merchant')
  byMerchant(@Query() query: Record<string, unknown>) {
    return this.analytics.byMerchant(this.parseQuery(query))
  }

  @Get('timeline')
  timeline(@Query() query: Record<string, unknown>) {
    return this.analytics.timeline(this.parseQuery(query))
  }

  private parseQuery(query: Record<string, unknown>) {
    const parsed = AnalyticsQuerySchema.safeParse(query)
    if (!parsed.success) {
      throw new ApiError('VALIDATION_FAILED', 'Invalid analytics query', 422)
    }
    return parsed.data
  }
}
