import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { PermissionProfile } from '@agents-hub/server-database';
import { PermissionProfilesController } from './permission-profiles.controller';

@Module({
  imports: [TypeOrmModule.forFeature([PermissionProfile])],
  controllers: [PermissionProfilesController],
})
export class ServerPermissionsModule {}
