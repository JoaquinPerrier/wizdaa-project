import { Column, CreateDateColumn, Entity, PrimaryGeneratedColumn } from 'typeorm';

export enum SyncType {
  REALTIME = 'REALTIME',
  BATCH = 'BATCH',
  WEBHOOK = 'WEBHOOK',
}

export enum SyncStatus {
  SUCCESS = 'SUCCESS',
  FAILURE = 'FAILURE',
  PARTIAL = 'PARTIAL',
}

@Entity('sync_logs')
export class SyncLog {
  @PrimaryGeneratedColumn()
  id: number;

  @Column()
  type: SyncType;

  @CreateDateColumn({ name: 'triggered_at' })
  triggeredAt: Date;

  @Column()
  status: SyncStatus;

  @Column({ type: 'text', nullable: true })
  details: string;
}
