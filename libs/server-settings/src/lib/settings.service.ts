import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { GUEST_SETTINGS_ID, Settings } from '@agents-hub/server-database';
import { UpdateSettingsDto } from './update-settings.dto';

@Injectable()
export class SettingsService {
  constructor(
    @InjectRepository(Settings)
    private readonly repo: Repository<Settings>,
  ) {}

  async get(): Promise<Settings> {
    const settings = await this.repo.findOne({
      where: { id: GUEST_SETTINGS_ID },
    });
    if (!settings) {
      throw new NotFoundException('Settings not seeded — run `pnpm db:seed`.');
    }
    return settings;
  }

  async update(patch: UpdateSettingsDto): Promise<Settings> {
    const settings = await this.get();
    Object.assign(settings, patch);
    return this.repo.save(settings);
  }
}
