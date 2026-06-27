import { Controller, Get } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { PermissionProfile } from '@agents-hub/server-database';

/** Read-only listing of the selectable permission presets. */
@Controller('permission-profiles')
export class PermissionProfilesController {
  constructor(
    @InjectRepository(PermissionProfile)
    private readonly profiles: Repository<PermissionProfile>,
  ) {}

  @Get()
  list(): Promise<PermissionProfile[]> {
    return this.profiles.find({ order: { name: 'ASC' } });
  }
}
