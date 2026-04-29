import { Column, Entity, PrimaryColumn } from 'typeorm';

@Entity('employees')
export class Employee {
  @PrimaryColumn()
  id: string;

  @Column()
  name: string;

  @Column({ name: 'location_id' })
  locationId: string;
}
