import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ENTITIES, buildDataSourceOptions } from '@agents-hub/server-database';
import { SeedCommand } from './commands/seed.command';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    TypeOrmModule.forRootAsync({
      useFactory: () => buildDataSourceOptions(process.env),
    }),
    TypeOrmModule.forFeature(ENTITIES),
  ],
  providers: [SeedCommand],
})
export class CliModule {}
