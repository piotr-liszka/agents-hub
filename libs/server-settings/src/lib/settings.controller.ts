import { Body, Controller, Get, Patch } from '@nestjs/common';
import { Settings } from '@agents-hub/server-database';
import { SettingsService } from './settings.service';
import { UpdateSettingsDto } from './update-settings.dto';

@Controller('settings')
export class SettingsController {
  constructor(private readonly settings: SettingsService) {}

  @Get()
  get(): Promise<Settings> {
    return this.settings.get();
  }

  @Patch()
  update(@Body() patch: UpdateSettingsDto): Promise<Settings> {
    return this.settings.update(patch);
  }
}
