// esbuild drops `emitDecoratorMetadata`, so every backend (Node) spec needs
// reflect-metadata loaded before any TypeORM/NestJS decorator metadata is read.
import 'reflect-metadata';
