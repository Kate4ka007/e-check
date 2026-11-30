import { Module } from '@nestjs/common'
import { AuthModule } from '../auth/auth.module'
import { AdvancedBudgetsController } from './advanced-budgets.controller'
import { AdvancedBudgetsService } from './advanced-budgets.service'

@Module({
  imports: [AuthModule],
  controllers: [AdvancedBudgetsController],
  providers: [AdvancedBudgetsService],
})
export class BudgetsModule {}
