import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ScheduleModule } from '@nestjs/schedule';
import { Employee } from './entities/employee.entity';
import { TimeOffBalance } from './entities/time-off-balance.entity';
import { TimeOffRequest } from './entities/time-off-request.entity';
import { SyncLog } from './entities/sync-log.entity';
import { TimeOffModule } from './time-off/time-off.module';
import { BalanceModule } from './balance/balance.module';
import { SyncModule } from './sync/sync.module';
import { HcmClientModule } from './hcm-client/hcm-client.module';

@Module({
  imports: [
    TypeOrmModule.forRoot({
      type: 'sqlite',
      database: process.env.DB_PATH || 'time-off.sqlite',
      entities: [Employee, TimeOffBalance, TimeOffRequest, SyncLog],
      synchronize: true,
      logging: false,
    }),
    ScheduleModule.forRoot(),
    HcmClientModule,
    BalanceModule,
    SyncModule,
    TimeOffModule,
  ],
})
export class AppModule {}
