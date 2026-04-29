import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { TimeOffBalance } from '../entities/time-off-balance.entity';
import { BalanceService } from './balance.service';
import { HcmClientModule } from '../hcm-client/hcm-client.module';

@Module({
  imports: [TypeOrmModule.forFeature([TimeOffBalance]), HcmClientModule],
  providers: [BalanceService],
  exports: [BalanceService],
})
export class BalanceModule {}
