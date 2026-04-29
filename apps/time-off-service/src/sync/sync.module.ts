import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { SyncLog } from '../entities/sync-log.entity';
import { SyncService } from './sync.service';
import { BalanceModule } from '../balance/balance.module';
import { HcmClientModule } from '../hcm-client/hcm-client.module';

@Module({
  imports: [TypeOrmModule.forFeature([SyncLog]), BalanceModule, HcmClientModule],
  providers: [SyncService],
  exports: [SyncService],
})
export class SyncModule {}
